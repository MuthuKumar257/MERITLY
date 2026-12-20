import { z } from 'zod';

const DEV_JWT_FALLBACK = 'meritly-dev-jwt-secret-key-min-32-chars!!';
const DEV_REFRESH_FALLBACK = 'meritly-dev-refresh-secret-key-32-chars!!';
const DEV_OTP_FALLBACK = 'meritly-dev-otp-secret-key-min-32-chars!!';

function parseDurationSeconds(raw: string | undefined, fallbackSeconds: number): number {
  if (!raw) return fallbackSeconds;
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const m = trimmed.match(/^(\d+)(s|m|h|d)$/i);
  if (!m) return fallbackSeconds;
  const num = Number(m[1]);
  switch (m[2]!.toLowerCase()) {
    case 's':
      return num;
    case 'm':
      return num * 60;
    case 'h':
      return num * 3600;
    case 'd':
      return num * 86400;
    default:
      return fallbackSeconds;
  }
}

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  STORAGE_MODE: z.enum(['local', 'aws']).optional(),
  LOCAL_STATE_FILE: z.string().optional(),
  AWS_REGION: z.string().default('ap-south-1'),
  TABLE_PREFIX: z.string().optional(),
  DYNAMODB_TABLE_PREFIX: z.string().optional(),
  DYNAMODB_ENDPOINT: z.string().optional(),
  JWT_SECRET: z.string().optional(),
  REFRESH_TOKEN_SECRET: z.string().optional(),
  JWT_REFRESH_SECRET: z.string().optional(),
  OTP_SECRET: z.string().optional(),
  ACCESS_TOKEN_EXPIRY: z.string().optional(),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().optional(),
  REFRESH_TOKEN_EXPIRY_DAYS: z.coerce.number().int().positive().optional(),
  REFRESH_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().optional(),
  OTP_EXPIRY_MINUTES: z.coerce.number().positive().default(10),
  FRONTEND_URL: z.string().optional(),
  ALLOWED_ORIGINS: z.string().optional(),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(200),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  AUTH_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(10),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(300_000),
  RESERVATION_EXPIRY_HOURS: z.coerce.number().positive().default(24),
});

export interface AppConfig {
  NODE_ENV: 'development' | 'test' | 'production';
  PORT: number;
  STORAGE_MODE: 'local' | 'aws';
  LOCAL_STATE_FILE?: string;
  AWS_REGION: string;
  DYNAMODB_TABLE_PREFIX: string;
  DYNAMODB_ENDPOINT?: string;
  JWT_SECRET: string;
  REFRESH_TOKEN_SECRET: string;
  OTP_SECRET: string;
  ACCESS_TOKEN_TTL_SECONDS: number;
  REFRESH_TOKEN_TTL_SECONDS: number;
  OTP_EXPIRY_MINUTES: number;
  ALLOWED_ORIGINS: string;
  RATE_LIMIT_MAX_REQUESTS: number;
  RATE_LIMIT_WINDOW_MS: number;
  AUTH_RATE_LIMIT_MAX_REQUESTS: number;
  AUTH_RATE_LIMIT_WINDOW_MS: number;
  RESERVATION_EXPIRY_HOURS: number;
}

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (cachedConfig) return cachedConfig;

  const raw = rawEnvSchema.parse(process.env);
  const isProd = raw.NODE_ENV === 'production';

  const storageMode = raw.STORAGE_MODE ?? (isProd ? 'aws' : 'local');
  const tablePrefix =
    raw.TABLE_PREFIX?.trim() ||
    raw.DYNAMODB_TABLE_PREFIX?.trim() ||
    (raw.NODE_ENV === 'test' ? 'blanket-test-' : isProd ? '' : 'blanket-dev-');

  const jwtSecret = raw.JWT_SECRET?.trim() || (isProd ? '' : DEV_JWT_FALLBACK);
  const refreshSecret =
    raw.JWT_REFRESH_SECRET?.trim() ||
    raw.REFRESH_TOKEN_SECRET?.trim() ||
    (isProd ? '' : DEV_REFRESH_FALLBACK);
  const otpSecret = raw.OTP_SECRET?.trim() || (isProd ? '' : DEV_OTP_FALLBACK);
  const allowedOrigins =
    raw.ALLOWED_ORIGINS?.trim() ||
    raw.FRONTEND_URL?.trim() ||
    (isProd ? '' : 'http://localhost:5173,http://127.0.0.1:5173');

  if (isProd) {
    if (storageMode !== 'aws') {
      throw new Error('FATAL: Production environment requires STORAGE_MODE=aws (local fallback is disabled).');
    }
    if (!tablePrefix) {
      throw new Error('FATAL: TABLE_PREFIX (or DYNAMODB_TABLE_PREFIX) must be explicitly set in production.');
    }
    if (jwtSecret.length < 32 || jwtSecret.includes('change-me') || jwtSecret.includes('dev-')) {
      throw new Error('FATAL: JWT_SECRET must be a strong non-default secret (>= 32 chars) in production.');
    }
    if (refreshSecret.length < 32 || refreshSecret.includes('change-me') || refreshSecret.includes('dev-')) {
      throw new Error('FATAL: JWT_REFRESH_SECRET / REFRESH_TOKEN_SECRET must be >= 32 chars in production.');
    }
    if (otpSecret.length < 32 || otpSecret.includes('change-me') || otpSecret.includes('dev-')) {
      throw new Error('FATAL: OTP_SECRET must be a strong non-default secret (>= 32 chars) in production.');
    }
    if (!allowedOrigins || allowedOrigins.includes('*')) {
      throw new Error('FATAL: ALLOWED_ORIGINS / FRONTEND_URL must be restricted in production (no wildcard *).');
    }
  } else {
    if (jwtSecret.length < 16 || refreshSecret.length < 16 || otpSecret.length < 16) {
      throw new Error('JWT_SECRET, REFRESH_TOKEN_SECRET, and OTP_SECRET must be at least 16 characters.');
    }
  }

  const accessTtl =
    raw.ACCESS_TOKEN_TTL_SECONDS ?? parseDurationSeconds(raw.ACCESS_TOKEN_EXPIRY, 900);
  const refreshTtl =
    raw.REFRESH_TOKEN_TTL_SECONDS ??
    (raw.REFRESH_TOKEN_EXPIRY_DAYS ? raw.REFRESH_TOKEN_EXPIRY_DAYS * 86400 : 604_800);

  cachedConfig = {
    NODE_ENV: raw.NODE_ENV,
    PORT: raw.PORT,
    STORAGE_MODE: storageMode,
    LOCAL_STATE_FILE: isProd ? undefined : raw.LOCAL_STATE_FILE,
    AWS_REGION: raw.AWS_REGION,
    DYNAMODB_TABLE_PREFIX: tablePrefix,
    DYNAMODB_ENDPOINT: raw.DYNAMODB_ENDPOINT,
    JWT_SECRET: jwtSecret,
    REFRESH_TOKEN_SECRET: refreshSecret,
    OTP_SECRET: otpSecret,
    ACCESS_TOKEN_TTL_SECONDS: accessTtl,
    REFRESH_TOKEN_TTL_SECONDS: refreshTtl,
    OTP_EXPIRY_MINUTES: raw.OTP_EXPIRY_MINUTES,
    ALLOWED_ORIGINS: allowedOrigins,
    RATE_LIMIT_MAX_REQUESTS: raw.RATE_LIMIT_MAX_REQUESTS,
    RATE_LIMIT_WINDOW_MS: raw.RATE_LIMIT_WINDOW_MS,
    AUTH_RATE_LIMIT_MAX_REQUESTS: raw.AUTH_RATE_LIMIT_MAX_REQUESTS,
    AUTH_RATE_LIMIT_WINDOW_MS: raw.AUTH_RATE_LIMIT_WINDOW_MS,
    RESERVATION_EXPIRY_HOURS: raw.RESERVATION_EXPIRY_HOURS,
  };

  return cachedConfig;
}

export function resetConfigForTest(): void {
  cachedConfig = null;
}
