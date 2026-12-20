import { randomUUID } from 'node:crypto';
import { getConfig } from '../config/env.js';
import { signAccessJwt } from '../middleware/auth.js';
import { BlanketRunRepository } from '../repositories/blanketRunRepository.js';
import { TransactionCanceledError } from '../repositories/dynamoAdapter.js';
import {
  AppError,
  ApprovalStatus,
  AuthenticatedUser,
  PublicRegistrationRole,
  SessionEntity,
  UserEntity,
} from '../types/domain.js';
import {
  generateRefreshToken,
  hashPassword,
  hashRefreshToken,
  verifyPassword,
} from '../utils/crypto.js';
import { NotificationService } from './notificationService.js';

function sanitizeUser(user: UserEntity): Omit<UserEntity, 'passwordHash'> {
  const { passwordHash: _, ...rest } = user;
  return rest;
}

export class AuthService {
  private readonly notifications: NotificationService;
  constructor(
    private readonly repo: BlanketRunRepository,
    notifications?: NotificationService,
  ) {
    this.notifications = notifications ?? new NotificationService(repo);
  }

  private async issueSessionTokens(user: UserEntity): Promise<{
    accessToken: string;
    refreshToken: string;
    user: Omit<UserEntity, 'passwordHash'>;
  }> {
    const cfg = getConfig();
    const sessionId = `ses_${randomUUID().slice(0, 14)}`;
    const rawSecret = generateRefreshToken();
    const now = new Date().toISOString();

    const session: SessionEntity = {
      sessionId,
      userId: user.userId,
      refreshTokenHash: hashRefreshToken(rawSecret),
      revoked: false,
      expiresAtEpoch: Math.floor(Date.now() / 1000) + cfg.REFRESH_TOKEN_TTL_SECONDS,
      createdAt: now,
      updatedAt: now,
    };
    await this.repo.putSession(session);

    const accessToken = await signAccessJwt(
      {
        userId: user.userId,
        email: user.email,
        name: user.name,
        role: user.role,
        approvalStatus: user.approvalStatus,
      },
      sessionId,
    );

    return {
      accessToken,
      refreshToken: `${sessionId}.${rawSecret}`,
      user: sanitizeUser(user),
    };
  }

  async register(input: {
    email: string;
    password: string;
    name: string;
    phone?: string;
    role: PublicRegistrationRole;
  }): Promise<{
    accessToken: string;
    refreshToken: string;
    user: Omit<UserEntity, 'passwordHash'>;
  }> {
    const email = input.email.toLowerCase();
    const now = new Date().toISOString();

    // Collection centre managers and shelter managers require administrator approval.
    // Public registration never grants ADMIN.
    const approvalStatus: ApprovalStatus =
      input.role === 'COLLECTION_MANAGER' || input.role === 'SHELTER_MANAGER'
        ? 'PENDING'
        : 'APPROVED';

    const user: UserEntity = {
      userId: `usr_${randomUUID().slice(0, 12)}`,
      email,
      name: input.name,
      phone: input.phone,
      role: input.role,
      approvalStatus,
      passwordHash: await hashPassword(input.password),
      ...(input.role === 'VOLUNTEER'
        ? {
            volunteerProfile: {
              available: true,
              vehicleType: 'CAR',
              carryingCapacity: 250,
              maxTravelDistanceKm: 30,
            },
          }
        : {}),
      createdAt: now,
      updatedAt: now,
      version: 1,
    };

    try {
      await this.repo.createUserWithUniqueEmail(user);
    } catch (err) {
      if (err instanceof TransactionCanceledError || (err instanceof Error && err.name === 'TransactionCanceledException')) {
        throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
      }
      throw err;
    }

    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: user.userId,
      actorRole: user.role,
      action: 'USER_REGISTERED',
      entityType: 'USER',
      entityId: user.userId,
      after: { email: user.email, role: user.role, approvalStatus: user.approvalStatus },
      requestId: randomUUID(),
      createdAt: now,
    });

    await this.notifications.notifyAdmins({
      eventId: `user_registered_${user.userId}`,
      type: 'USER_REGISTERED',
      title:
        user.approvalStatus === 'PENDING'
          ? `New ${user.role.replaceAll('_', ' ')} awaiting approval`
          : `New ${user.role.replaceAll('_', ' ')} registered`,
      message: `${user.name} (${user.email}) registered as ${user.role}.`,
      metadata: { userId: user.userId, role: user.role, approvalStatus: user.approvalStatus },
    });

    return this.issueSessionTokens(user);
  }

  async login(emailInput: string, password: string) {
    const email = emailInput.toLowerCase();
    const user = await this.repo.getUserByEmail(email);
    if (!user) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const passwordMatches = await verifyPassword(password, user.passwordHash);
    if (!passwordMatches) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (user.approvalStatus === 'SUSPENDED') {
      throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Account has been suspended');
    }
    if (user.approvalStatus === 'REJECTED') {
      throw new AppError(403, 'ACCOUNT_REJECTED', 'Account registration was rejected');
    }

    return this.issueSessionTokens(user);
  }

  async refresh(refreshTokenRaw: string) {
    const dotIdx = refreshTokenRaw.indexOf('.');
    if (dotIdx <= 0) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Malformed refresh token');
    }
    const sessionId = refreshTokenRaw.slice(0, dotIdx);
    const rawSecret = refreshTokenRaw.slice(dotIdx + 1);

    const session = await this.repo.getSession(sessionId);
    if (!session || session.expiresAtEpoch <= Math.floor(Date.now() / 1000)) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh session expired or invalid');
    }
    if (session.revoked) {
      // Token reuse / stolen token protection: revoke all user sessions
      await this.repo.revokeAllUserSessions(session.userId);
      throw new AppError(401, 'TOKEN_REUSE_DETECTED', 'Refresh token was already rotated or revoked');
    }

    const incomingHash = hashRefreshToken(rawSecret);
    if (incomingHash !== session.refreshTokenHash) {
      await this.repo.revokeAllUserSessions(session.userId);
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token mismatch');
    }

    const user = await this.repo.getUserById(session.userId);
    if (!user || user.approvalStatus === 'SUSPENDED' || user.approvalStatus === 'REJECTED') {
      throw new AppError(403, 'ACCOUNT_BLOCKED', 'Account is not active');
    }

    // Rotate refresh token: revoke old session and issue a new one
    await this.repo.putSession({ ...session, revoked: true, updatedAt: new Date().toISOString() });
    return this.issueSessionTokens(user);
  }

  async logout(actor: AuthenticatedUser & { sessionId?: string }, refreshTokenRaw?: string): Promise<{ loggedOut: boolean }> {
    const sid =
      actor.sessionId ??
      (refreshTokenRaw && refreshTokenRaw.includes('.') ? refreshTokenRaw.split('.')[0] : undefined);
    if (sid) {
      const session = await this.repo.getSession(sid);
      if (session && session.userId === actor.userId) {
        await this.repo.putSession({ ...session, revoked: true, updatedAt: new Date().toISOString() });
      }
    }
    return { loggedOut: true };
  }

  async changePassword(
    actor: AuthenticatedUser,
    currentPassword: string,
    newPassword: string,
    requestId: string,
  ) {
    const user = await this.repo.getUserById(actor.userId);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');

    const ok = await verifyPassword(currentPassword, user.passwordHash);
    if (!ok) {
      throw new AppError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect');
    }

    const now = new Date().toISOString();
    user.passwordHash = await hashPassword(newPassword);
    user.updatedAt = now;
    user.version += 1;
    await this.repo.updateUser(user);
    await this.repo.revokeAllUserSessions(user.userId);

    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'PASSWORD_CHANGED',
      entityType: 'USER',
      entityId: user.userId,
      requestId,
      createdAt: now,
    });

    return this.issueSessionTokens(user);
  }
}
