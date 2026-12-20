import { jwtVerify, SignJWT } from 'jose';
import { getConfig } from '../config/env.js';
import { BlanketRunRepository } from '../repositories/blanketRunRepository.js';
import { AppError, AuthenticatedUser, UserRole } from '../types/domain.js';

export async function signAccessJwt(user: AuthenticatedUser, sessionId: string): Promise<string> {
  const cfg = getConfig();
  const secret = new TextEncoder().encode(cfg.JWT_SECRET);
  return new SignJWT({
    sub: user.userId,
    sid: sessionId,
    email: user.email,
    name: user.name,
    role: user.role,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setIssuer('blanket-run')
    .setAudience('blanket-run-web')
    .setExpirationTime(`${cfg.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(secret);
}

export async function authenticateRequest(
  authHeader: string | undefined,
  repo: BlanketRunRepository,
): Promise<AuthenticatedUser & { sessionId?: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing or invalid Authorization header');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new AppError(401, 'UNAUTHORIZED', 'Empty bearer token');
  }

  const cfg = getConfig();
  let userId: string | undefined;
  let sessionId: string | undefined;

  try {
    const secret = new TextEncoder().encode(cfg.JWT_SECRET);
    const { payload } = await jwtVerify(token, secret, {
      issuer: 'blanket-run',
      audience: 'blanket-run-web',
    });
    userId = typeof payload.sub === 'string' ? payload.sub : undefined;
    sessionId = typeof payload.sid === 'string' ? payload.sid : undefined;
  } catch {
    throw new AppError(401, 'INVALID_TOKEN', 'Access token is invalid or expired');
  }

  if (!userId) {
    throw new AppError(401, 'INVALID_TOKEN', 'Token missing subject claim');
  }

  if (sessionId) {
    const session = await repo.getSession(sessionId);
    if (!session || session.revoked) {
      throw new AppError(401, 'SESSION_REVOKED', 'Session has been revoked; please log in again');
    }
  }

  const user = await repo.getUserById(userId);
  if (!user) {
    throw new AppError(401, 'USER_NOT_FOUND', 'Authenticated user profile does not exist');
  }
  if (user.approvalStatus === 'SUSPENDED') {
    throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Account has been suspended by an administrator');
  }
  if (user.approvalStatus === 'REJECTED') {
    throw new AppError(403, 'ACCOUNT_REJECTED', 'Account registration was rejected');
  }

  return {
    userId: user.userId,
    email: user.email,
    name: user.name,
    role: user.role,
    approvalStatus: user.approvalStatus,
    sessionId,
  };
}

export function assertRoles(user: AuthenticatedUser, allowedRoles: UserRole[], requireApproved = true): void {
  if (!allowedRoles.includes(user.role)) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action');
  }
  if (requireApproved && user.approvalStatus !== 'APPROVED') {
    throw new AppError(
      403,
      'APPROVAL_REQUIRED',
      `Your account status is ${user.approvalStatus}. Administrator approval is required.`,
    );
  }
}
