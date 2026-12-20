import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getConfig } from '../config/env.js';

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  return bcrypt.compare(password, storedHash);
}

export function generateNumericOtp(digits = 6): string {
  const min = 10 ** (digits - 1);
  const max = 10 ** digits;
  return String(randomInt(min, max));
}

export function hashOtp(taskId: string, purpose: string, otp: string): string {
  const secret = getConfig().OTP_SECRET;
  return createHmac('sha256', secret).update(`${taskId}:${purpose}:${otp}`).digest('hex');
}

export function verifyOtpHash(taskId: string, purpose: string, otp: string, expectedHash: string): boolean {
  const actual = hashOtp(taskId, purpose, otp);
  const a = Buffer.from(actual, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

function getOtpAesKey(): Buffer {
  return createHash('sha256').update(`otp-cipher:${getConfig().OTP_SECRET}`).digest();
}

export function encryptOtpHint(otp: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getOtpAesKey(), iv);
  const enc = Buffer.concat([cipher.update(otp, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptOtpHint(ciphertext: string): string | null {
  try {
    const [ivB64, tagB64, encB64] = ciphertext.split('.');
    if (!ivB64 || !tagB64 || !encB64) return null;
    const decipher = createDecipheriv(
      'aes-256-gcm',
      getOtpAesKey(),
      Buffer.from(ivB64, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(encB64, 'base64url')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
}

export function generateRefreshToken(): string {
  return randomBytes(48).toString('base64url');
}

export function hashRefreshToken(rawToken: string): string {
  return createHmac('sha256', getConfig().REFRESH_TOKEN_SECRET).update(rawToken).digest('hex');
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}
