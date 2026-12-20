import { randomUUID } from 'node:crypto';
import { BlanketRunRepository } from '../repositories/blanketRunRepository.js';
import {
  AppError,
  ApprovalStatus,
  AuthenticatedUser,
  PaginatedResult,
  UserEntity,
  UserRole,
} from '../types/domain.js';
import { hashPassword } from '../utils/crypto.js';
import { NotificationService } from './notificationService.js';

function sanitizeUser(user: UserEntity): Omit<UserEntity, 'passwordHash'> {
  const { passwordHash: _, ...rest } = user;
  return rest;
}

export class UserService {
  constructor(
    private readonly repo: BlanketRunRepository,
    private readonly notifications: NotificationService,
  ) {}

  async getMe(userId: string): Promise<Omit<UserEntity, 'passwordHash'>> {
    const user = await this.repo.getUserById(userId);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
    return sanitizeUser(user);
  }

  async updateMe(
    actor: AuthenticatedUser,
    patch: {
      name?: string;
      phone?: string;
      volunteerProfile?: UserEntity['volunteerProfile'];
    },
    requestId: string,
  ): Promise<Omit<UserEntity, 'passwordHash'>> {
    const user = await this.repo.getUserById(actor.userId);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');

    const before = sanitizeUser(user);
    if (patch.name !== undefined) user.name = patch.name;
    if (patch.phone !== undefined) user.phone = patch.phone;
    if (patch.volunteerProfile !== undefined) {
      if (user.role !== 'VOLUNTEER') {
        throw new AppError(403, 'FORBIDDEN', 'Only volunteers can configure vehicle and availability profiles');
      }
      user.volunteerProfile = patch.volunteerProfile;
    }
    user.updatedAt = new Date().toISOString();
    user.version += 1;

    await this.repo.updateUser(user);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${user.updatedAt}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'USER_PROFILE_UPDATED',
      entityType: 'USER',
      entityId: user.userId,
      before,
      after: sanitizeUser(user),
      requestId,
      createdAt: user.updatedAt,
    });

    return sanitizeUser(user);
  }

  async listUsers(
    limit: number,
    cursor?: string,
    role?: UserRole,
  ): Promise<PaginatedResult<Omit<UserEntity, 'passwordHash'>>> {
    const res = await this.repo.listUsers(limit, cursor, role);
    return {
      items: res.items.map(sanitizeUser),
      nextCursor: res.nextCursor,
    };
  }

  async updateUserStatus(
    actor: AuthenticatedUser,
    targetUserId: string,
    approvalStatus: ApprovalStatus,
    reason: string | undefined,
    requestId: string,
  ): Promise<Omit<UserEntity, 'passwordHash'>> {
    const user = await this.repo.getUserById(targetUserId);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'Target user not found');

    if (targetUserId === actor.userId && approvalStatus === 'SUSPENDED') {
      throw new AppError(400, 'CANNOT_SUSPEND_SELF', 'Administrators cannot suspend their own account');
    }

    const beforeStatus = user.approvalStatus;
    user.approvalStatus = approvalStatus;
    user.updatedAt = new Date().toISOString();
    user.version += 1;

    await this.repo.updateUser(user);
    if (approvalStatus === 'SUSPENDED' || approvalStatus === 'REJECTED') {
      await this.repo.revokeAllUserSessions(user.userId);
    }

    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${user.updatedAt}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'USER_STATUS_CHANGED',
      entityType: 'USER',
      entityId: user.userId,
      before: { approvalStatus: beforeStatus },
      after: { approvalStatus },
      reason,
      requestId,
      createdAt: user.updatedAt,
    });

    await this.notifications.notifyUser({
      userId: user.userId,
      eventId: `user_status_${user.userId}_${user.version}`,
      type: 'ACCOUNT_STATUS',
      title: `Account status updated: ${approvalStatus}`,
      message: reason
        ? `Your Meritly account status is now ${approvalStatus}. Note: ${reason}`
        : `Your Meritly account status is now ${approvalStatus}.`,
    });

    return sanitizeUser(user);
  }

  async adminResetPassword(
    actor: AuthenticatedUser,
    targetUserId: string,
    newPassword: string,
    reason: string | undefined,
    requestId: string,
  ): Promise<Omit<UserEntity, 'passwordHash'>> {
    const user = await this.repo.getUserById(targetUserId);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'Target user not found');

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
      action: 'ADMIN_PASSWORD_RESET',
      entityType: 'USER',
      entityId: user.userId,
      reason: reason ?? 'Administrator-assisted account recovery',
      requestId,
      createdAt: now,
    });

    await this.notifications.notifyUser({
      userId: user.userId,
      eventId: `admin_pw_reset_${user.userId}_${user.version}`,
      type: 'ACCOUNT_RECOVERY',
      title: 'Password reset by administrator',
      message: 'Your Meritly password was reset by an administrator. Please log in and change your password.',
    });

    return sanitizeUser(user);
  }
}
