import { type AllRoleCode, MFA_REQUIRED_ROLES, type RoleCode } from '../../shared/permissions.js';
import { and, asc, eq, gt, isNotNull, isNull } from 'drizzle-orm';
import { createDb } from '../db/client.js';
import {
  auditLogs,
  mfaChallenges,
  profiles,
  roles,
  sessions,
  superadminMfa,
  userPasskeys,
  userRoles,
} from '../db/schema/index.js';
import type { ForensicAuditEntry } from './audit';
import {
  type AccessStore,
  hashToken,
  type MfaChallengeRecord,
  type SessionRecord,
  SUPERADMIN_USER_ID,
  type SuperadminMfaState,
  type UserProfile,
} from './store.js';
import type { StoredPasskey } from './webauthn.js';

const STANDARD_ROLES: Array<{ code: RoleCode; name: string }> = [
  { code: 'staff', name: 'Staf' },
  { code: 'sarpras', name: 'Kabid Sarpras' },
  { code: 'finance', name: 'Finance' },
  { code: 'kepsek', name: 'Kepala Sekolah' },
  { code: 'yayasan', name: 'Yayasan' },
  { code: 'pic_project', name: 'PIC Proyek' },
  { code: 'admin', name: 'Admin' },
  { code: 'api_manager', name: 'API Manager' },
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PostgresAccessPersistence {
  private readonly db: ReturnType<typeof createDb>;
  private roleIdByCode = new Map<string, string>();
  private readyPromise: Promise<void> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();
  private hydrationStage = 'read_roles';

  constructor(databaseUrl: string) {
    this.db = createDb(databaseUrl);
  }

  ensureReady(store: AccessStore): Promise<void> {
    if (!this.readyPromise) {
      const slowHydration = setTimeout(() => {
        console.warn('[ebudgeting-kodein] PostgreSQL hydration slow', {
          stage: this.hydrationStage,
        });
      }, 7_000);
      this.readyPromise = this.hydrate(store)
        .finally(() => clearTimeout(slowHydration))
        .catch((error: unknown) => {
          const cause = error instanceof Error ? (error.cause ?? error) : error;
          const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : null;
          console.error('[ebudgeting-kodein] Gagal memuat data awal PostgreSQL', {
            code: typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? code : 'UNKNOWN',
          });
          this.readyPromise = null;
          throw error;
        });
    }
    return this.readyPromise;
  }

  flush(): Promise<void> {
    return this.writeQueue;
  }

  private enqueue(label: string, fn: () => Promise<void>) {
    this.writeQueue = this.writeQueue.then(fn).catch((err) => {
      console.error(`[ebudgeting-kodein] Gagal menyimpan ${label} ke PostgreSQL:`, err);
    });
  }

  private async ensureRolesSeeded() {
    this.hydrationStage = 'read_roles';
    let allRoles = await this.db.select().from(roles);
    const existingCodes = new Set(allRoles.map((role) => role.code));
    const missingRoles = STANDARD_ROLES.filter((role) => !existingCodes.has(role.code));
    if (missingRoles.length > 0) {
      this.hydrationStage = 'seed_roles';
      await this.db
        .insert(roles)
        .values(
          missingRoles.map((role) => ({
            code: role.code,
            name: role.name,
            requiresMfa: MFA_REQUIRED_ROLES.has(role.code),
          })),
        )
        .onConflictDoNothing({ target: roles.code });
      this.hydrationStage = 'reload_roles';
      allRoles = await this.db.select().from(roles);
    }
    this.roleIdByCode.clear();
    for (const r of allRoles) {
      this.roleIdByCode.set(r.code, r.id);
    }
  }

  private async hydrate(store: AccessStore) {
    await this.ensureRolesSeeded();

    const roleCodeById = new Map<string, AllRoleCode>();
    for (const [code, id] of this.roleIdByCode.entries()) {
      roleCodeById.set(id, code as AllRoleCode);
    }

    this.hydrationStage = 'read_superadmin_mfa';
    // 1. Load superadmin MFA state
    const mfaRows = await this.db
      .select()
      .from(superadminMfa)
      .where(eq(superadminMfa.id, 'singleton'))
      .limit(1);
    if (mfaRows[0]) {
      store.superadminMfa.totpEnabled = mfaRows[0].totpEnabled;
      store.superadminMfa.totpSecretEncrypted = mfaRows[0].totpSecretEncrypted ?? undefined;
      store.superadminMfa.recoveryCodeHashes = mfaRows[0].recoveryCodeHashes ?? [];
    }

    // Supavisor transaction mode requires queries to run without pipelining.
    this.hydrationStage = 'read_profiles';
    const profileRows = await this.db.select().from(profiles);
    this.hydrationStage = 'read_active_user_roles';
    const userRoleRows = await this.db.select().from(userRoles).where(isNull(userRoles.revokedAt));

    const rolesByUser = new Map<string, AllRoleCode[]>();
    for (const ur of userRoleRows) {
      const code = roleCodeById.get(ur.roleId);
      if (!code) continue;
      const list = rolesByUser.get(ur.userId) ?? [];
      if (!list.includes(code)) list.push(code);
      rolesByUser.set(ur.userId, list);
    }

    store.users.clear();
    for (const p of profileRows) {
      const userRolesList = rolesByUser.get(p.id) ?? ['staff'];
      store.users.set(p.id, {
        id: p.id,
        username: p.username ?? undefined,
        displayName: p.displayName,
        status: p.status as UserProfile['status'],
        roles: userRolesList,
        mfaVerified: p.totpEnabled,
        googleLinked: p.googleLinked,
        googleSubject: p.googleSubject ?? undefined,
        rejectionReason: p.rejectionReason ?? undefined,
        discordId: p.discordId ?? undefined,
        discordVerifiedAt: p.discordVerifiedAt?.toISOString(),
        passwordHash: p.passwordHash ?? undefined,
        mustChangePassword: p.mustChangePassword,
        totpEnabled: p.totpEnabled,
        totpSecretEncrypted: p.totpSecretEncrypted ?? undefined,
        totpRecoveryCodeHashes: p.totpRecoveryCodeHashes ?? undefined,
      });
    }

    this.hydrationStage = 'read_sessions';
    // 3. Load active sessions (keyed by tokenHash in memory for post-restart lookup)
    const now = new Date();
    const sessionRows = await this.db
      .select()
      .from(sessions)
      .where(and(isNull(sessions.revokedAt), gt(sessions.expiresAt, now)));

    store.sessions.clear();
    for (const s of sessionRows) {
      const isSuperadmin = s.activeRole === 'superadmin';
      store.sessions.set(s.tokenHash, {
        token: s.tokenHash,
        userId: s.userId,
        activeRole: s.activeRole as AllRoleCode,
        mfaVerified: s.mfaVerified,
        mfaVerifiedAtMs: s.mfaVerifiedAt?.getTime(),
        reauthVerifiedAtMs: s.reauthVerifiedAt?.getTime(),
        createdAtMs: s.createdAt.getTime(),
        lastSeenAtMs: s.lastSeenAt.getTime(),
        expiresAtMs: s.expiresAt.getTime(),
        idleTimeoutMs: isSuperadmin ? 30 * 60 * 1000 : 2 * 60 * 60 * 1000,
        isSeed: false,
      });
    }

    this.hydrationStage = 'read_passkeys';
    const passkeyRows = await this.db.select().from(userPasskeys);
    store.passkeys.clear();
    for (const pk of passkeyRows) {
      store.passkeys.set(pk.id, {
        id: pk.id,
        userId: pk.userId,
        credentialId: pk.credentialId,
        publicKey: pk.publicKey,
        counter: pk.counter,
        transports: pk.transports ?? [],
        deviceType: (pk.deviceType === 'multiDevice' ? 'multiDevice' : 'singleDevice'),
        backedUp: pk.backedUp,
        aaguid: pk.aaguid ?? undefined,
        name: pk.name,
        createdAt: pk.createdAt.toISOString(),
        lastUsedAt: pk.lastUsedAt?.toISOString(),
      });
    }

    this.hydrationStage = 'read_mfa_challenges';
    const challengeRows = await this.db
      .select()
      .from(mfaChallenges)
      .where(and(isNull(mfaChallenges.consumedAt), gt(mfaChallenges.expiresAt, now)));
    store.mfaChallenges.clear();
    for (const ch of challengeRows) {
      store.mfaChallenges.set(ch.challenge, {
        id: ch.id,
        userId: ch.userId,
        sessionTokenHash: ch.sessionTokenHash,
        purpose: ch.purpose as MfaChallengeRecord['purpose'],
        challenge: ch.challenge,
        expiresAtMs: ch.expiresAt.getTime(),
        consumedAtMs: ch.consumedAt?.getTime(),
        createdAtMs: ch.createdAt.getTime(),
      });
    }

    this.hydrationStage = 'read_audit_logs';
    // 4. Load forensic audit logs
    const auditRows = await this.db.select().from(auditLogs).orderBy(asc(auditLogs.seq));

    const entries: ForensicAuditEntry[] = auditRows.map((a) => ({
      seq: a.seq,
      id: a.id,
      occurredAt: a.occurredAt.toISOString(),
      actorId: a.actorId,
      actorUsername: a.actorUsername,
      actorRole: a.actorRole as ForensicAuditEntry['actorRole'],
      action: a.action,
      targetId: a.targetId,
      outcome: a.outcome as ForensicAuditEntry['outcome'],
      ip: a.ip,
      userAgent: a.userAgent,
      beforeSummary: a.beforeSummary ?? null,
      afterSummary: a.afterSummary ?? null,
      prevHash: a.prevHash,
      entryHash: a.entryHash,
    }));
    store.forensicAudit.hydrate(entries);
  }

  async readGoogleLink(key: { id: string } | { subject: string }) {
    await this.flush();
    const [profile] = await this.db
      .select({ id: profiles.id, linked: profiles.googleLinked, status: profiles.status, subject: profiles.googleSubject })
      .from(profiles)
      .where('subject' in key ? eq(profiles.googleSubject, key.subject) : eq(profiles.id, key.id));
    return profile;
  }

  async writeGoogleLink(user: UserProfile, subject: string | null, legacy = false) {
    await this.flush();
    try {
      const [profile] = await this.db
        .update(profiles)
        .set({ googleLinked: subject !== null, googleSubject: subject, updatedAt: new Date() })
        .where(and(
          eq(profiles.id, user.id),
          eq(profiles.status, 'active'),
          subject === null ? isNotNull(profiles.passwordHash) : undefined,
          legacy ? and(eq(profiles.googleLinked, true), isNull(profiles.googleSubject)) : undefined,
        ))
        .returning({ id: profiles.id });
      return profile ? 'updated' : 'unavailable';
    } catch (error) {
      const cause = error instanceof Error ? (error.cause ?? error) : error;
      if (cause && typeof cause === 'object' && 'code' in cause && cause.code === '23505') {
        return 'duplicate';
      }
      throw error;
    }
  }

  persistUser(user: UserProfile) {
    if (user.id === SUPERADMIN_USER_ID || !UUID_RE.test(user.id)) return;
    const snapshot: UserProfile = {
      ...user,
      roles: [...user.roles],
      totpRecoveryCodeHashes: user.totpRecoveryCodeHashes
        ? [...user.totpRecoveryCodeHashes]
        : undefined,
    };
    this.enqueue(`user:${snapshot.id}`, async () => {
      if (this.roleIdByCode.size === 0) {
        await this.ensureRolesSeeded();
      }
      await this.db
        .insert(profiles)
        .values({
          id: snapshot.id,
          authId: snapshot.id,
          username: snapshot.username ?? null,
          displayName: snapshot.displayName,
          status: snapshot.status,
          googleLinked: snapshot.googleLinked,
          googleSubject: snapshot.googleSubject ?? null,
          rejectionReason: snapshot.rejectionReason ?? null,
          passwordHash: snapshot.passwordHash ?? null,
          mustChangePassword: Boolean(snapshot.mustChangePassword),
          totpEnabled: Boolean(snapshot.totpEnabled),
          totpSecretEncrypted: snapshot.totpSecretEncrypted ?? null,
          totpRecoveryCodeHashes: snapshot.totpRecoveryCodeHashes ?? [],
          discordId: snapshot.discordId ?? null,
          discordVerifiedAt: snapshot.discordVerifiedAt
            ? new Date(snapshot.discordVerifiedAt)
            : null,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: profiles.id,
          set: {
            username: snapshot.username ?? null,
            displayName: snapshot.displayName,
            status: snapshot.status,
            rejectionReason: snapshot.rejectionReason ?? null,
            passwordHash: snapshot.passwordHash ?? null,
            mustChangePassword: Boolean(snapshot.mustChangePassword),
            totpEnabled: Boolean(snapshot.totpEnabled),
            totpSecretEncrypted: snapshot.totpSecretEncrypted ?? null,
            totpRecoveryCodeHashes: snapshot.totpRecoveryCodeHashes ?? [],
            discordId: snapshot.discordId ?? null,
            discordVerifiedAt: snapshot.discordVerifiedAt
              ? new Date(snapshot.discordVerifiedAt)
              : null,
            updatedAt: new Date(),
          },
        });

      // Sync active user_roles
      const currentRows = await this.db
        .select()
        .from(userRoles)
        .where(and(eq(userRoles.userId, snapshot.id), isNull(userRoles.revokedAt)));

      const desiredRoleIds = new Set(
        snapshot.roles
          .map((code) => this.roleIdByCode.get(code))
          .filter((id): id is string => Boolean(id)),
      );
      const currentRoleIds = new Set(currentRows.map((r) => r.roleId));

      for (const row of currentRows) {
        if (!desiredRoleIds.has(row.roleId)) {
          await this.db
            .update(userRoles)
            .set({ revokedAt: new Date() })
            .where(eq(userRoles.id, row.id));
        }
      }
      for (const roleId of desiredRoleIds) {
        if (!currentRoleIds.has(roleId)) {
          await this.db.insert(userRoles).values({
            userId: snapshot.id,
            roleId,
            grantedBy: null,
          });
        }
      }
    });
  }

  persistSession(session: SessionRecord) {
    if (session.isSeed) return;
    const tokenHash =
      session.token.length === 64 && !session.token.startsWith('sess_')
        ? session.token
        : hashToken(session.token);
    const snapshot = {
      tokenHash,
      userId: session.userId,
      activeRole: session.activeRole,
      mfaVerified: session.mfaVerified,
      mfaVerifiedAt: session.mfaVerifiedAtMs ? new Date(session.mfaVerifiedAtMs) : null,
      reauthVerifiedAt: session.reauthVerifiedAtMs ? new Date(session.reauthVerifiedAtMs) : null,
      lastSeenAt: new Date(session.lastSeenAtMs ?? Date.now()),
      expiresAt: new Date(session.expiresAtMs ?? Date.now() + 12 * 60 * 60 * 1000),
    };
    this.enqueue(`session:${tokenHash.slice(0, 8)}`, async () => {
      await this.db
        .insert(sessions)
        .values(snapshot)
        .onConflictDoUpdate({
          target: sessions.tokenHash,
          set: {
            activeRole: snapshot.activeRole,
            mfaVerified: snapshot.mfaVerified,
            mfaVerifiedAt: snapshot.mfaVerifiedAt,
            reauthVerifiedAt: snapshot.reauthVerifiedAt,
            lastSeenAt: snapshot.lastSeenAt,
            expiresAt: snapshot.expiresAt,
            revokedAt: null,
          },
        });
    });
  }

  revokeSession(token: string) {
    const tokenHash = token.length === 64 && !token.startsWith('sess_') ? token : hashToken(token);
    this.enqueue(`revoke-session:${tokenHash.slice(0, 8)}`, async () => {
      await this.db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(eq(sessions.tokenHash, tokenHash));
    });
  }

  revokeUserSessions(userId: string) {
    this.enqueue(`revoke-user-sessions:${userId}`, async () => {
      await this.db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
    });
  }

  persistSuperadminMfa(state: SuperadminMfaState) {
    const snapshot = {
      totpEnabled: state.totpEnabled,
      totpSecretEncrypted: state.totpSecretEncrypted ?? null,
      recoveryCodeHashes: [...state.recoveryCodeHashes],
    };
    this.enqueue('superadmin-mfa', async () => {
      await this.db
        .insert(superadminMfa)
        .values({
          id: 'singleton',
          ...snapshot,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: superadminMfa.id,
          set: {
            ...snapshot,
            updatedAt: new Date(),
          },
        });
    });
  }

  persistPasskey(passkey: StoredPasskey) {
    const snapshot = {
      id: passkey.id,
      userId: passkey.userId,
      credentialId: passkey.credentialId,
      publicKey: passkey.publicKey,
      counter: passkey.counter,
      transports: [...passkey.transports],
      deviceType: passkey.deviceType,
      backedUp: passkey.backedUp,
      aaguid: passkey.aaguid ?? null,
      name: passkey.name,
      createdAt: new Date(passkey.createdAt),
      lastUsedAt: passkey.lastUsedAt ? new Date(passkey.lastUsedAt) : null,
    };
    this.enqueue(`passkey:${snapshot.id}`, async () => {
      await this.db
        .insert(userPasskeys)
        .values(snapshot)
        .onConflictDoUpdate({
          target: userPasskeys.id,
          set: {
            counter: snapshot.counter,
            transports: snapshot.transports,
            backedUp: snapshot.backedUp,
            name: snapshot.name,
            lastUsedAt: snapshot.lastUsedAt,
          },
        });
    });
  }

  deletePasskey(passkeyId: string) {
    this.enqueue(`delete-passkey:${passkeyId}`, async () => {
      await this.db.delete(userPasskeys).where(eq(userPasskeys.id, passkeyId));
    });
  }

  deleteUserPasskeys(userId: string) {
    this.enqueue(`delete-user-passkeys:${userId}`, async () => {
      await this.db.delete(userPasskeys).where(eq(userPasskeys.userId, userId));
    });
  }

  persistChallenge(record: MfaChallengeRecord) {
    const snapshot = {
      id: record.id,
      userId: record.userId,
      sessionTokenHash: record.sessionTokenHash,
      purpose: record.purpose,
      challenge: record.challenge,
      expiresAt: new Date(record.expiresAtMs),
      consumedAt: record.consumedAtMs ? new Date(record.consumedAtMs) : null,
      createdAt: new Date(record.createdAtMs),
    };
    this.enqueue(`challenge:${snapshot.id}`, async () => {
      await this.db
        .insert(mfaChallenges)
        .values(snapshot)
        .onConflictDoUpdate({
          target: mfaChallenges.id,
          set: {
            consumedAt: snapshot.consumedAt,
          },
        });
    });
  }

  deleteUserChallenges(userId: string) {
    this.enqueue(`delete-user-challenges:${userId}`, async () => {
      await this.db.delete(mfaChallenges).where(eq(mfaChallenges.userId, userId));
    });
  }

  persistAuditEntry(entry: ForensicAuditEntry) {
    const snapshot = { ...entry };
    this.enqueue(`audit:${snapshot.seq}`, async () => {
      await this.db
        .insert(auditLogs)
        .values({
          id: snapshot.id,
          occurredAt: new Date(snapshot.occurredAt),
          actorId: snapshot.actorId,
          actorUsername: snapshot.actorUsername,
          actorRole: snapshot.actorRole,
          action: snapshot.action,
          targetId: snapshot.targetId,
          outcome: snapshot.outcome,
          ip: snapshot.ip,
          userAgent: snapshot.userAgent,
          beforeSummary: snapshot.beforeSummary ?? null,
          afterSummary: snapshot.afterSummary ?? null,
          prevHash: snapshot.prevHash,
          entryHash: snapshot.entryHash,
        })
        .onConflictDoNothing({ target: auditLogs.id });
    });
  }
}
