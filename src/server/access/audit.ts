import { createHash } from 'node:crypto';
import type { AllRoleCode } from '@shared/permissions';

export type AuditOutcome = 'success' | 'failure';

export interface ForensicAuditEntry {
  seq: number;
  id: string;
  occurredAt: string;
  actorId: string;
  actorUsername: string;
  actorRole: AllRoleCode | 'anonymous';
  action: string;
  targetId: string;
  outcome: AuditOutcome;
  ip: string;
  userAgent: string;
  beforeSummary?: Record<string, unknown> | null;
  afterSummary?: Record<string, unknown> | null;
  prevHash: string;
  entryHash: string;
}

export interface AuditRecordInput {
  actorId: string;
  actorUsername?: string;
  actorRole: AllRoleCode | 'anonymous';
  action: string;
  targetId: string;
  outcome: AuditOutcome;
  ip?: string;
  userAgent?: string;
  beforeSummary?: Record<string, unknown> | null;
  afterSummary?: Record<string, unknown> | null;
  occurredAt?: string;
}

export interface AuditQueryFilter {
  from?: string;
  to?: string;
  actor?: string;
  action?: string;
  outcome?: AuditOutcome;
  q?: string;
  limit?: number;
}

const REDACTED_KEYS = new Set([
  'password',
  'password_hash',
  'passwordHash',
  'token',
  'session_token',
  'sessionToken',
  'totp_secret',
  'totpSecret',
  'secret',
  'recovery_codes',
  'recoveryCodes',
]);

export function sanitizeSummary(
  data?: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!data) return null;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (REDACTED_KEYS.has(k)) {
      clean[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      clean[k] = sanitizeSummary(v as Record<string, unknown>);
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

export function computeAuditHash(
  entry: Omit<ForensicAuditEntry, 'entryHash'>,
): string {
  const payload = JSON.stringify({
    seq: entry.seq,
    id: entry.id,
    occurredAt: entry.occurredAt,
    actorId: entry.actorId,
    actorUsername: entry.actorUsername,
    actorRole: entry.actorRole,
    action: entry.action,
    targetId: entry.targetId,
    outcome: entry.outcome,
    ip: entry.ip,
    userAgent: entry.userAgent,
    beforeSummary: entry.beforeSummary ?? null,
    afterSummary: entry.afterSummary ?? null,
    prevHash: entry.prevHash,
  });
  return createHash('sha256').update(payload).digest('hex');
}

export const GENESIS_HASH = '0'.repeat(64);

export class ForensicAuditTrail {
  private readonly entries: ForensicAuditEntry[] = [];
  onAppend?: (entry: ForensicAuditEntry) => void;

  hydrate(entries: ForensicAuditEntry[]) {
    this.entries.length = 0;
    this.entries.push(...entries);
  }

  append(input: AuditRecordInput): ForensicAuditEntry {
    const prev = this.entries[this.entries.length - 1];
    const seq = prev ? prev.seq + 1 : 1;
    const prevHash = prev ? prev.entryHash : GENESIS_HASH;
    const base: Omit<ForensicAuditEntry, 'entryHash'> = {
      seq,
      id: crypto.randomUUID(),
      occurredAt: input.occurredAt ?? new Date().toISOString(),
      actorId: input.actorId,
      actorUsername: input.actorUsername ?? input.actorId,
      actorRole: input.actorRole,
      action: input.action,
      targetId: input.targetId,
      outcome: input.outcome,
      ip: input.ip ?? 'unknown',
      userAgent: (input.userAgent ?? 'unknown').slice(0, 255),
      beforeSummary: sanitizeSummary(input.beforeSummary),
      afterSummary: sanitizeSummary(input.afterSummary),
      prevHash,
    };
    const entryHash = computeAuditHash(base);
    const full: ForensicAuditEntry = { ...base, entryHash };
    this.entries.push(full);
    this.onAppend?.(full);
    return full;
  }

  list(filter: AuditQueryFilter = {}): ForensicAuditEntry[] {
    let result = [...this.entries];

    if (filter.from) {
      const fromMs = Date.parse(filter.from);
      if (!Number.isNaN(fromMs)) {
        result = result.filter((e) => Date.parse(e.occurredAt) >= fromMs);
      }
    }
    if (filter.to) {
      const toMs = Date.parse(filter.to);
      if (!Number.isNaN(toMs)) {
        result = result.filter((e) => Date.parse(e.occurredAt) <= toMs);
      }
    }
    if (filter.actor) {
      const needle = filter.actor.toLowerCase();
      result = result.filter(
        (e) =>
          e.actorId.toLowerCase().includes(needle) ||
          e.actorUsername.toLowerCase().includes(needle),
      );
    }
    if (filter.action) {
      const needle = filter.action.toLowerCase();
      result = result.filter((e) => e.action.toLowerCase().includes(needle));
    }
    if (filter.outcome) {
      result = result.filter((e) => e.outcome === filter.outcome);
    }
    if (filter.q) {
      const needle = filter.q.toLowerCase();
      result = result.filter((e) =>
        JSON.stringify(e).toLowerCase().includes(needle),
      );
    }

    // Terbaru di atas untuk tampilan forensik
    result.reverse();
    if (filter.limit && filter.limit > 0) {
      result = result.slice(0, filter.limit);
    }
    return result;
  }

  verifyChain(): {
    valid: boolean;
    totalEntries: number;
    brokenAtSeq?: number;
    reason?: string;
  } {
    let expectedPrev = GENESIS_HASH;
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i]!;
      if (entry.seq !== i + 1) {
        return {
          valid: false,
          totalEntries: this.entries.length,
          brokenAtSeq: entry.seq,
          reason: `Urutan seq terputus pada baris ke-${i + 1}.`,
        };
      }
      if (entry.prevHash !== expectedPrev) {
        return {
          valid: false,
          totalEntries: this.entries.length,
          brokenAtSeq: entry.seq,
          reason: `prev_hash tidak cocok pada seq ${entry.seq}.`,
        };
      }
      const { entryHash, ...rest } = entry;
      const recomputed = computeAuditHash(rest);
      if (recomputed !== entryHash) {
        return {
          valid: false,
          totalEntries: this.entries.length,
          brokenAtSeq: entry.seq,
          reason: `entry_hash tidak cocok (indikasi manipulasi) pada seq ${entry.seq}.`,
        };
      }
      expectedPrev = entryHash;
    }
    return { valid: true, totalEntries: this.entries.length };
  }

  toCsv(entries: ForensicAuditEntry[]): string {
    const headers = [
      'seq',
      'id',
      'occurred_at',
      'actor_id',
      'actor_username',
      'actor_role',
      'action',
      'target_id',
      'outcome',
      'ip',
      'user_agent',
      'before_summary',
      'after_summary',
      'prev_hash',
      'entry_hash',
    ];
    const escapeCell = (val: unknown): string => {
      const str =
        val === null || val === undefined
          ? ''
          : typeof val === 'string'
            ? val
            : JSON.stringify(val);
      if (str.includes('"') || str.includes(',') || str.includes('\n')) {
        return `"${str.replaceAll('"', '""')}"`;
      }
      return str;
    };
    const rows = entries.map((e) =>
      [
        e.seq,
        e.id,
        e.occurredAt,
        e.actorId,
        e.actorUsername,
        e.actorRole,
        e.action,
        e.targetId,
        e.outcome,
        e.ip,
        e.userAgent,
        e.beforeSummary ?? '',
        e.afterSummary ?? '',
        e.prevHash,
        e.entryHash,
      ]
        .map(escapeCell)
        .join(','),
    );
    return [headers.join(','), ...rows].join('\n');
  }
}
