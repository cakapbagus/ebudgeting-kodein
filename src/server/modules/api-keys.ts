import { createHash } from 'node:crypto';

export interface ApiKeyRecord {
  id: string;
  clientName: string;
  prefix: string;
  secretHash: string;
  scopes: Set<string>;
  expiresAt: string | null;
  revokedAt?: string;
  lastUsedAt?: string;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export class ApiKeyManager {
  keys = new Map<string, ApiKeyRecord>();
  private hashLookup = new Map<string, string>();
  private rateBuckets = new Map<string, { count: number; resetAt: number }>();

  issueKey(input: { clientName: string; scopes: string[]; expiresAt: string | null }) {
    const rawSecret = `kdn_live_${crypto.randomUUID().replaceAll('-', '')}`;
    const secretHash = sha256(rawSecret);
    const record: ApiKeyRecord = {
      id: crypto.randomUUID(),
      clientName: input.clientName,
      prefix: rawSecret.slice(0, 14),
      secretHash,
      scopes: new Set(input.scopes),
      expiresAt: input.expiresAt,
    };
    this.keys.set(record.id, record);
    this.hashLookup.set(secretHash, record.id);
    return { record, rawSecret };
  }

  revokeKey(keyId: string) {
    const key = this.keys.get(keyId);
    if (key) {
      key.revokedAt = new Date().toISOString();
    }
  }

  authenticate(rawSecret: string | undefined, now = new Date()): ApiKeyRecord | null {
    if (!rawSecret) return null;
    const id = this.hashLookup.get(sha256(rawSecret));
    if (!id) return null;
    const record = this.keys.get(id);
    if (!record) return null;
    if (record.revokedAt) return null;
    if (record.expiresAt !== null && now.getTime() >= Date.parse(record.expiresAt)) return null;
    record.lastUsedAt = now.toISOString();
    return record;
  }

  checkRateLimit(
    keyId: string,
    bucket: 'read' | 'write',
    nowMs = Date.now(),
  ): { allowed: boolean; retryAfterSec?: number } {
    const limit = bucket === 'read' ? 60 : 10;
    const bucketKey = `${keyId}:${bucket}`;
    const current = this.rateBuckets.get(bucketKey);
    if (!current || nowMs >= current.resetAt) {
      this.rateBuckets.set(bucketKey, { count: 1, resetAt: nowMs + 60_000 });
      return { allowed: true };
    }
    if (current.count >= limit) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((current.resetAt - nowMs) / 1000)),
      };
    }
    current.count += 1;
    return { allowed: true };
  }
}
