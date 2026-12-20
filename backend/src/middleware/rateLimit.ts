import { getConfig } from '../config/env.js';
import { AppError } from '../types/domain.js';

interface BucketEntry {
  count: number;
  resetAt: number;
}

export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, BucketEntry>();

  constructor(
    private readonly maxRequestsOverride?: number,
    private readonly windowMsOverride?: number,
  ) {}

  check(key: string): { remaining: number; resetAt: number } {
    const cfg = getConfig();
    const maxRequests = this.maxRequestsOverride ?? cfg.RATE_LIMIT_MAX_REQUESTS;
    const windowMs = this.windowMsOverride ?? cfg.RATE_LIMIT_WINDOW_MS;
    const now = Date.now();
    const existing = this.buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      const next: BucketEntry = {
        count: 1,
        resetAt: now + windowMs,
      };
      this.buckets.set(key, next);
      return {
        remaining: Math.max(0, maxRequests - 1),
        resetAt: next.resetAt,
      };
    }

    if (existing.count >= maxRequests) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please slow down and retry shortly.');
    }

    existing.count += 1;
    return {
      remaining: Math.max(0, maxRequests - existing.count),
      resetAt: existing.resetAt,
    };
  }
}
