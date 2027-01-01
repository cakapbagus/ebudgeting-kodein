export const HONEYPOT_FIELDS = ['website', 'honeypot', 'hp_field'] as const;

const FAILURE_WINDOW_MS = 10 * 60 * 1000; // 10 menit
const MAX_FAILURES_BEFORE_PAUSE = 5;
const MAX_PAUSE_MINUTES = 10;

interface IpFailureState {
  failures: number[]; // timestamp (ms) kegagalan dalam jendela 10 menit
  consecutiveFailCount: number; // total kegagalan beruntun untuk eskalasi 1->2->...->10 menit
  blockedUntilMs: number;
}

export function extractClientIp(headers: { get(name: string): string | null | undefined }): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return '127.0.0.1';
}

export function hasTriggeredHoneypot(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const record = payload as Record<string, unknown>;
  for (const field of HONEYPOT_FIELDS) {
    const val = record[field];
    if (typeof val === 'string' && val.trim().length > 0) {
      return true;
    }
  }
  return false;
}

export class FailureRateLimiter {
  private states = new Map<string, IpFailureState>();

  private getOrCleanState(ip: string, nowMs: number): IpFailureState {
    const existing = this.states.get(ip);
    if (!existing) {
      const fresh: IpFailureState = {
        failures: [],
        consecutiveFailCount: 0,
        blockedUntilMs: 0,
      };
      this.states.set(ip, fresh);
      return fresh;
    }

    // Bersihkan kegagalan yang sudah lewat jendela 10 menit (dihitung setelah masa pause berakhir)
    const cutoff = nowMs - FAILURE_WINDOW_MS;
    existing.failures = existing.failures.filter((ts) => ts >= cutoff);
    const windowReferenceMs = Math.max(
      existing.blockedUntilMs,
      existing.failures[existing.failures.length - 1] ?? 0,
    );
    if (nowMs >= existing.blockedUntilMs && nowMs - windowReferenceMs > FAILURE_WINDOW_MS) {
      existing.consecutiveFailCount = 0;
      existing.blockedUntilMs = 0;
    }
    return existing;
  }

  check(ip: string, nowMs = Date.now()): { allowed: boolean; retryAfterSec?: number } {
    const state = this.getOrCleanState(ip, nowMs);
    if (nowMs < state.blockedUntilMs) {
      const retryAfterSec = Math.max(1, Math.ceil((state.blockedUntilMs - nowMs) / 1000));
      return { allowed: false, retryAfterSec };
    }
    return { allowed: true };
  }

  recordFailure(ip: string, nowMs = Date.now()): { pauseMinutes: number; retryAfterSec: number } {
    const state = this.getOrCleanState(ip, nowMs);
    state.failures.push(nowMs);
    state.consecutiveFailCount += 1;

    if (state.consecutiveFailCount >= MAX_FAILURES_BEFORE_PAUSE) {
      // Kegagalan ke-5 -> 1 menit, ke-6 -> 2 menit, ..., maksimal 10 menit
      const pauseMinutes = Math.min(
        MAX_PAUSE_MINUTES,
        state.consecutiveFailCount - MAX_FAILURES_BEFORE_PAUSE + 1,
      );
      const pauseMs = pauseMinutes * 60 * 1000;
      state.blockedUntilMs = nowMs + pauseMs;
      return { pauseMinutes, retryAfterSec: pauseMinutes * 60 };
    }

    return { pauseMinutes: 0, retryAfterSec: 0 };
  }

  recordSuccess(ip: string) {
    this.states.delete(ip);
  }
}
