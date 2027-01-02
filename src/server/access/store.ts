import { createHash, randomBytes } from 'node:crypto';
import {
  type AllRoleCode,
  hasRolePermission,
  MFA_REQUIRED_ROLES,
  type PermissionCode,
  type RoleCode,
  SUPERADMIN_ROLE,
} from '../../shared/permissions.js';
import { ForensicAuditTrail } from './audit.js';
import {
  buildTotpUri,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTempPassword,
  generateTotpSecret,
  hashPassword,
  hashRecoveryCode,
  MIN_PASSWORD_LENGTH,
  verifyPassword,
  verifyTotpCode,
} from './crypto.js';
import { PostgresAccessPersistence } from './postgres-persistence.js';
import {
  createPasskeyAuthenticationOptions,
  createPasskeyRegistrationOptions,
  resolveWebAuthnConfig,
  type StoredPasskey,
  uint8ArrayToBase64Url,
  verifyPasskeyAuthentication,
  verifyPasskeyRegistration,
} from './webauthn.js';

export const SUPERADMIN_USER_ID = 'env-superadmin';

const REGULAR_SESSION_MAX_MS = 12 * 60 * 60 * 1000;
const REGULAR_SESSION_IDLE_MS = 2 * 60 * 60 * 1000;
const SUPERADMIN_SESSION_MAX_MS = 4 * 60 * 60 * 1000;
const SUPERADMIN_SESSION_IDLE_MS = 30 * 60 * 1000;
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const FRESH_VERIFICATION_WINDOW_MS = 10 * 60 * 1000;

export type MfaChallengePurpose = 'passkey_register' | 'passkey_auth' | 'step_up';

export interface MfaChallengeRecord {
  id: string;
  userId: string;
  sessionTokenHash: string;
  purpose: MfaChallengePurpose;
  challenge: string;
  expiresAtMs: number;
  consumedAtMs?: number;
  createdAtMs: number;
}

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

export interface UserProfile {
  id: string;
  username?: string;
  displayName: string;
  status: 'active' | 'inactive' | 'pending' | 'rejected' | 'archived';
  roles: AllRoleCode[];
  mfaVerified: boolean;
  googleLinked: boolean;
  googleSubject?: string;
  rejectionReason?: string;
  discordId?: string;
  discordVerifiedAt?: string;
  extraPermissions?: PermissionCode[];
  passwordHash?: string;
  mustChangePassword?: boolean;
  totpEnabled?: boolean;
  totpSecretEncrypted?: string;
  totpPendingSecretEncrypted?: string;
  totpRecoveryCodeHashes?: string[];
  totpPendingRecoveryCodeHashes?: string[];
}

export interface SuperadminMfaState {
  totpEnabled: boolean;
  totpSecretEncrypted?: string;
  totpPendingSecretEncrypted?: string;
  recoveryCodeHashes: string[];
  pendingRecoveryCodeHashes: string[];
}

export interface DelegationRecord {
  id: string;
  grantorId: string;
  grantorRole: AllRoleCode;
  delegateId: string;
  permission: PermissionCode;
  limitRp?: bigint;
  reason: string;
  startsAt: string;
  endsAt: string;
  revokedAt?: string;
}

export interface SessionRecord {
  token: string;
  userId: string;
  activeRole: AllRoleCode;
  mfaVerified: boolean;
  mfaVerifiedAtMs?: number;
  reauthVerifiedAtMs?: number;
  createdAtMs?: number;
  lastSeenAtMs?: number;
  expiresAtMs?: number;
  idleTimeoutMs?: number;
  isSeed?: boolean;
}

export interface ActorContext {
  user: UserProfile;
  activeRole: AllRoleCode;
  mfaVerified: boolean;
  sessionToken?: string;
}

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export function isTestEnvironment(): boolean {
  return (
    process.env.APP_ENV === 'test' ||
    process.env.NODE_ENV === 'test' ||
    Boolean(process.env.BUN_TEST)
  );
}

export class AccessStore {
  users = new Map<string, UserProfile>();
  sessions = new Map<string, SessionRecord>();
  passkeys = new Map<string, StoredPasskey>();
  mfaChallenges = new Map<string, MfaChallengeRecord>();
  delegations = new Map<string, DelegationRecord>();
  auditLog: Array<{ actorId: string; action: string; targetId: string; at: string }> = [];
  forensicAudit = new ForensicAuditTrail();
  superadminMfa: SuperadminMfaState = {
    totpEnabled: false,
    recoveryCodeHashes: [],
    pendingRecoveryCodeHashes: [],
  };
  readonly storageMode: 'memory' | 'postgres';
  private readonly persistence?: PostgresAccessPersistence;

  constructor(opts?: { databaseUrl?: string }) {
    const dbUrl = opts?.databaseUrl ?? (isTestEnvironment() ? undefined : process.env.DATABASE_URL);
    if (dbUrl?.trim()) {
      this.persistence = new PostgresAccessPersistence(dbUrl.trim());
      this.storageMode = 'postgres';
      this.forensicAudit.onAppend = (entry) => {
        this.persistence?.persistAuditEntry(entry);
      };
    } else {
      this.storageMode = 'memory';
    }
  }

  async ensureReady(): Promise<void> {
    if (this.persistence) {
      await this.persistence.ensureReady(this);
    }
  }

  async flush(): Promise<void> {
    if (this.persistence) {
      await this.persistence.flush();
    }
  }

  private findSession(token: string): { key: string; session: SessionRecord } | undefined {
    const direct = this.sessions.get(token);
    if (direct) return { key: token, session: direct };
    const hashed = hashToken(token);
    const byHash = this.sessions.get(hashed);
    if (byHash) return { key: hashed, session: byHash };
    return undefined;
  }

  getSuperadminConfig(): { username: string; passwordHash: string } | null {
    const rawUsername = process.env.SUPERADMIN_USERNAME?.trim().toLowerCase();
    const passwordHash = process.env.SUPERADMIN_PASSWORD_HASH?.trim();
    if (!passwordHash || !rawUsername) {
      return null;
    }
    if (rawUsername.includes('@')) {
      return null;
    }
    return { username: rawUsername, passwordHash };
  }

  private buildSuperadminProfile(cfg: { username: string }): UserProfile {
    return {
      id: SUPERADMIN_USER_ID,
      username: cfg.username,
      displayName: 'Superadmin Sistem',
      status: 'active',
      roles: [SUPERADMIN_ROLE],
      mfaVerified: this.superadminMfa.totpEnabled,
      googleLinked: false,
      totpEnabled: this.superadminMfa.totpEnabled,
    };
  }

  private createSessionRecord(
    userId: string,
    activeRole: AllRoleCode,
    mfaVerified: boolean,
    nowMs = Date.now(),
    customToken?: string,
    isSeed = false,
  ): SessionRecord {
    const isSuperadmin = activeRole === SUPERADMIN_ROLE;
    const maxMs = isSuperadmin ? SUPERADMIN_SESSION_MAX_MS : REGULAR_SESSION_MAX_MS;
    const idleMs = isSuperadmin ? SUPERADMIN_SESSION_IDLE_MS : REGULAR_SESSION_IDLE_MS;
    const token = customToken ?? `sess_${randomBytes(32).toString('hex')}`;
    const record: SessionRecord = {
      token,
      userId,
      activeRole,
      mfaVerified,
      createdAtMs: nowMs,
      lastSeenAtMs: nowMs,
      expiresAtMs: nowMs + maxMs,
      idleTimeoutMs: idleMs,
      isSeed,
    };
    this.sessions.set(token, record);
    this.persistence?.persistSession(record);
    return record;
  }

  seedDefaultUsers(opts?: { includeSeedTokens?: boolean }) {
    const includeSeedTokens = opts?.includeSeedTokens ?? isTestEnvironment();
    const devPasswordHash = hashPassword('KodeinDev2027!');
    const defaults: Array<{ user: UserProfile; token: string; activeRole: RoleCode }> = [
      {
        token: 'tok-staff',
        activeRole: 'staff',
        user: {
          id: 'u-staff-1',
          username: 'staf1',
          displayName: 'Budi Staf',
          status: 'active',
          roles: ['staff'],
          mfaVerified: false,
          googleLinked: true,
          discordId: '100000000000000001',
          discordVerifiedAt: '2027-01-01T00:00:00.000Z',
        },
      },
      {
        token: 'tok-sarpras',
        activeRole: 'sarpras',
        user: {
          id: 'u-sarpras-1',
          username: 'sarpras1',
          displayName: 'Siti Kabid Sarpras',
          status: 'active',
          roles: ['sarpras', 'staff'],
          mfaVerified: true,
          googleLinked: true,
          discordId: '100000000000000002',
          discordVerifiedAt: '2027-01-01T00:00:00.000Z',
        },
      },
      {
        token: 'tok-finance',
        activeRole: 'finance',
        user: {
          id: 'u-finance-1',
          username: 'finance1',
          displayName: 'Andi Finance',
          status: 'active',
          roles: ['finance'],
          mfaVerified: true,
          googleLinked: true,
          discordId: '100000000000000003',
          discordVerifiedAt: '2027-01-01T00:00:00.000Z',
        },
      },
      {
        token: 'tok-kepsek',
        activeRole: 'kepsek',
        user: {
          id: 'u-kepsek-1',
          username: 'kepsek1',
          displayName: 'Dewi Kepsek',
          status: 'active',
          roles: ['kepsek'],
          mfaVerified: true,
          googleLinked: true,
          discordId: '100000000000000004',
          discordVerifiedAt: '2027-01-01T00:00:00.000Z',
          extraPermissions: ['refund.verify'],
        },
      },
      {
        token: 'tok-yayasan',
        activeRole: 'yayasan',
        user: {
          id: 'u-yayasan-1',
          username: 'yayasan1',
          displayName: 'Hendra Yayasan',
          status: 'active',
          roles: ['yayasan'],
          mfaVerified: true,
          googleLinked: true,
          discordId: '100000000000000005',
          discordVerifiedAt: '2027-01-01T00:00:00.000Z',
        },
      },
      {
        token: 'tok-pic',
        activeRole: 'pic_project',
        user: {
          id: 'u-pic-1',
          username: 'pic1',
          displayName: 'Riko PIC Proyek',
          status: 'active',
          roles: ['pic_project'],
          mfaVerified: false,
          googleLinked: true,
        },
      },
      {
        token: 'tok-admin',
        activeRole: 'admin',
        user: {
          id: 'u-admin-1',
          username: 'admin1',
          displayName: 'Rina Admin',
          status: 'active',
          roles: ['admin'],
          mfaVerified: true,
          googleLinked: true,
        },
      },
      {
        token: 'tok-apimanager',
        activeRole: 'api_manager',
        user: {
          id: 'u-apimanager-1',
          username: 'integrasi1',
          displayName: 'Tono Integrasi',
          status: 'active',
          roles: ['api_manager'],
          mfaVerified: true,
          googleLinked: true,
        },
      },
    ];

    for (const entry of defaults) {
      this.users.set(entry.user.id, {
        ...entry.user,
        passwordHash: entry.user.passwordHash ?? devPasswordHash,
      });
      if (includeSeedTokens) {
        this.createSessionRecord(
          entry.user.id,
          entry.activeRole,
          entry.user.mfaVerified,
          Date.now(),
          entry.token,
          true,
        );
      }
    }
  }

  resolveActor(
    token: string | undefined,
    opts?: { allowUnverifiedMfa?: boolean; allowPasswordChangePending?: boolean; nowMs?: number },
  ): {
    actor?: ActorContext;
    error?: { status: 401 | 403; code: string; message: string };
  } {
    if (!token) {
      return {
        error: { status: 401, code: 'INVALID_CREDENTIAL', message: 'Sesi tidak ditemukan.' },
      };
    }
    const found = this.findSession(token);
    if (!found) {
      return {
        error: { status: 401, code: 'INVALID_CREDENTIAL', message: 'Token sesi tidak sah.' },
      };
    }
    const { key: sessionKey, session } = found;
    if (session.isSeed && !isTestEnvironment()) {
      return {
        error: { status: 401, code: 'INVALID_CREDENTIAL', message: 'Token seed tidak aktif.' },
      };
    }

    const nowMs = opts?.nowMs ?? Date.now();
    if (!session.isSeed && session.expiresAtMs !== undefined && session.lastSeenAtMs !== undefined && session.idleTimeoutMs !== undefined) {
      if (nowMs > session.expiresAtMs || nowMs - session.lastSeenAtMs > session.idleTimeoutMs) {
        this.sessions.delete(sessionKey);
        this.persistence?.revokeSession(sessionKey);
        return {
          error: { status: 401, code: 'SESSION_EXPIRED', message: 'Sesi telah kedaluwarsa.' },
        };
      }
      session.lastSeenAtMs = nowMs;
    }

    let user: UserProfile | undefined;
    if (session.userId === SUPERADMIN_USER_ID) {
      const cfg = this.getSuperadminConfig();
      if (!cfg) {
        this.sessions.delete(sessionKey);
        this.persistence?.revokeSession(sessionKey);
        return {
          error: { status: 401, code: 'INVALID_CREDENTIAL', message: 'Superadmin tidak aktif.' },
        };
      }
      user = this.buildSuperadminProfile(cfg);
    } else {
      user = this.users.get(session.userId);
    }

    if (!user || user.status !== 'active') {
      return { error: { status: 403, code: 'ACCOUNT_INACTIVE', message: 'Akun tidak aktif.' } };
    }
    if (!user.roles.includes(session.activeRole)) {
      return {
        error: { status: 403, code: 'ROLE_REVOKED', message: 'Peran aktif sudah dicabut.' },
      };
    }
    if (
      !opts?.allowUnverifiedMfa &&
      (MFA_REQUIRED_ROLES.has(session.activeRole) || this.hasAnyMfaEnrolled(user.id)) &&
      !session.mfaVerified
    ) {
      return {
        error: { status: 403, code: 'MFA_REQUIRED', message: 'MFA wajib untuk peran ini.' },
      };
    }
    if (!opts?.allowPasswordChangePending && user.mustChangePassword) {
      return {
        error: {
          status: 403,
          code: 'PASSWORD_CHANGE_REQUIRED',
          message: 'Anda wajib mengganti password sementara sebelum melanjutkan.',
        },
      };
    }
    return {
      actor: {
        user,
        activeRole: session.activeRole,
        mfaVerified: session.mfaVerified,
        sessionToken: token,
      },
    };
  }

  hasPermission(
    actor: ActorContext,
    permission: PermissionCode,
    opts?: { amountRp?: bigint; now?: Date; subjectOwnerId?: string },
  ): { allowed: boolean; viaDelegation?: DelegationRecord; reason?: string } {
    if (opts?.subjectOwnerId && opts.subjectOwnerId === actor.user.id) {
      const approvalPerms: PermissionCode[] = [
        'operating.approve.school',
        'operating.approve.foundation',
        'capex.approve',
        'budget.increase.approve',
        'payment.personal.verify',
        'refund.verify',
      ];
      if (approvalPerms.includes(permission)) {
        return {
          allowed: false,
          reason: 'Konflik kepentingan: tidak boleh menyetujui/memverifikasi transaksi sendiri.',
        };
      }
    }

    if (
      hasRolePermission(actor.activeRole, permission) ||
      actor.user.extraPermissions?.includes(permission)
    ) {
      return { allowed: true };
    }

    const nowMs = (opts?.now ?? new Date()).getTime();
    for (const del of this.delegations.values()) {
      if (del.revokedAt) continue;
      if (del.delegateId !== actor.user.id) continue;
      if (del.permission !== permission) continue;
      if (nowMs < new Date(del.startsAt).getTime() || nowMs > new Date(del.endsAt).getTime()) {
        continue;
      }
      if (
        del.limitRp !== undefined &&
        opts?.amountRp !== undefined &&
        opts.amountRp > del.limitRp
      ) {
        continue;
      }
      const grantor = this.users.get(del.grantorId);
      if (!grantor || grantor.status !== 'active' || !grantor.roles.includes(del.grantorRole)) {
        continue;
      }
      if (opts?.subjectOwnerId && opts.subjectOwnerId === del.grantorId) {
        continue;
      }
      return { allowed: true, viaDelegation: del };
    }

    return { allowed: false, reason: 'Izin tidak mencukupi.' };
  }

  loginWithPassword(
    identifier: string,
    password: string,
    meta?: RequestMeta,
  ):
    | {
        sessionToken: string;
        profile: ReturnType<AccessStore['toSafeUser']>;
        activeRole: AllRoleCode;
        requiresTotpSetup: boolean;
        requiresTotpVerify: boolean;
        requiresPasswordChange: boolean;
      }
    | {
        error: string;
        code: 'INVALID_CREDENTIAL' | 'ACCOUNT_INACTIVE' | 'ACCOUNT_PENDING' | 'ACCOUNT_REJECTED';
      } {
    const normalized = identifier.trim().toLowerCase();
    if (normalized.includes('@')) {
      return {
        error: 'Login dengan email tidak didukung. Gunakan username atau masuk dengan Google SSO.',
        code: 'INVALID_CREDENTIAL',
      };
    }
    const superCfg = this.getSuperadminConfig();

    if (superCfg && normalized === superCfg.username) {
      if (!verifyPassword(password, superCfg.passwordHash)) {
        this.forensicAudit.append({
          actorId: SUPERADMIN_USER_ID,
          actorUsername: superCfg.username,
          actorRole: SUPERADMIN_ROLE,
          action: 'auth.login',
          targetId: SUPERADMIN_USER_ID,
          outcome: 'failure',
          ip: meta?.ip,
          userAgent: meta?.userAgent,
          afterSummary: { reason: 'invalid_password' },
        });
        return { error: 'Username atau password salah.', code: 'INVALID_CREDENTIAL' };
      }

      const profile = this.buildSuperadminProfile(superCfg);
      const mfaEnrolled = this.hasAnyMfaEnrolled(SUPERADMIN_USER_ID);
      const session = this.createSessionRecord(SUPERADMIN_USER_ID, SUPERADMIN_ROLE, false);
      this.forensicAudit.append({
        actorId: SUPERADMIN_USER_ID,
        actorUsername: superCfg.username,
        actorRole: SUPERADMIN_ROLE,
        action: 'auth.login',
        targetId: SUPERADMIN_USER_ID,
        outcome: 'success',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        afterSummary: { mfa_setup_required: !mfaEnrolled },
      });
      return {
        sessionToken: session.token,
        profile: this.toSafeUser(profile),
        activeRole: SUPERADMIN_ROLE,
        requiresTotpSetup: !mfaEnrolled,
        requiresTotpVerify: mfaEnrolled,
        requiresPasswordChange: false,
      };
    }

    const user = [...this.users.values()].find(
      (u) => Boolean(u.username) && u.username!.toLowerCase() === normalized,
    );

    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      this.forensicAudit.append({
        actorId: user?.id ?? 'anonymous',
        actorUsername: user?.username ?? normalized,
        actorRole: user?.roles[0] ?? 'anonymous',
        action: 'auth.login',
        targetId: user?.id ?? normalized,
        outcome: 'failure',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        afterSummary: { reason: 'invalid_credential' },
      });
      return { error: 'Username atau password salah.', code: 'INVALID_CREDENTIAL' };
    }

    if (user.status === 'pending') {
      this.forensicAudit.append({
        actorId: user.id,
        actorUsername: user.username ?? user.displayName,
        actorRole: user.roles[0] ?? 'staff',
        action: 'auth.login',
        targetId: user.id,
        outcome: 'failure',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        afterSummary: { reason: 'account_pending' },
      });
      return {
        error: 'Akun Anda sedang menunggu persetujuan admin.',
        code: 'ACCOUNT_PENDING',
      };
    }

    if (user.status === 'rejected') {
      this.forensicAudit.append({
        actorId: user.id,
        actorUsername: user.username ?? user.displayName,
        actorRole: user.roles[0] ?? 'staff',
        action: 'auth.login',
        targetId: user.id,
        outcome: 'failure',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        afterSummary: { reason: 'account_rejected' },
      });
      return {
        error: user.rejectionReason
          ? `Pendaftaran Anda ditolak: ${user.rejectionReason}`
          : 'Pendaftaran Anda ditolak oleh admin.',
        code: 'ACCOUNT_REJECTED',
      };
    }

    if (user.status !== 'active') {
      this.forensicAudit.append({
        actorId: user.id,
        actorUsername: user.username ?? user.displayName,
        actorRole: user.roles[0] ?? 'staff',
        action: 'auth.login',
        targetId: user.id,
        outcome: 'failure',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        afterSummary: { reason: 'account_inactive' },
      });
      return { error: 'Akun tidak aktif.', code: 'ACCOUNT_INACTIVE' };
    }

    const activeRole = user.roles[0] ?? 'staff';
    const mfaEnrolled = this.hasAnyMfaEnrolled(user.id);
    const requiresTotpSetup = this.requiresMfaForAccount(user) && !mfaEnrolled;
    const requiresTotpVerify = mfaEnrolled;
    const session = this.createSessionRecord(
      user.id,
      activeRole,
      !requiresTotpSetup && !requiresTotpVerify,
    );
    this.forensicAudit.append({
      actorId: user.id,
      actorUsername: user.username ?? user.displayName,
      actorRole: activeRole,
      action: 'auth.login',
      targetId: user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: {
        requires_totp_setup: requiresTotpSetup,
        requires_totp_verify: requiresTotpVerify,
        requires_password_change: Boolean(user.mustChangePassword),
      },
    });
    return {
      sessionToken: session.token,
      profile: this.toSafeUser(user),
      activeRole,
      requiresTotpSetup,
      requiresTotpVerify,
      requiresPasswordChange: Boolean(user.mustChangePassword),
    };
  }

  async registerOrLoginGoogle(
    input: { email?: string; subject: string; displayName?: string },
    meta?: RequestMeta,
  ): Promise<
    | {
        pending: true;
        user: ReturnType<AccessStore['toSafeUser']>;
      }
    | {
        pending: false;
        sessionToken: string;
        profile: ReturnType<AccessStore['toSafeUser']>;
        activeRole: AllRoleCode;
        requiresTotpSetup: boolean;
        requiresTotpVerify: boolean;
        requiresPasswordChange: boolean;
      }
    | {
        error: string;
        code: 'ACCOUNT_PENDING' | 'ACCOUNT_REJECTED' | 'ACCOUNT_INACTIVE' | 'GOOGLE_NOT_LINKED' | 'ACCOUNT_REFRESH_REQUIRED';
      }
  > {
    const persisted = this.persistence
      ? await this.persistence.readGoogleLink({ subject: input.subject })
      : undefined;
    const existing = this.persistence
      ? (persisted && this.users.get(persisted.id))
      : [...this.users.values()].find((u) => u.googleSubject === input.subject);
    if (this.persistence && (persisted?.id !== existing?.id || persisted?.status !== existing?.status)) {
      return { error: 'Data akun sedang diperbarui. Silakan coba lagi.', code: 'ACCOUNT_REFRESH_REQUIRED' };
    }

    if (!existing) {
      const displayName =
        input.displayName?.trim() || input.email?.split('@')[0]?.trim() || 'Pengguna Google';
      const profile: UserProfile = {
        id: crypto.randomUUID(),
        username: undefined,
        displayName,
        status: 'pending',
        roles: ['staff'],
        mfaVerified: false,
        googleLinked: true,
        googleSubject: input.subject,
        totpEnabled: false,
      };
      this.users.set(profile.id, profile);
      this.persistence?.persistUser(profile);
      this.forensicAudit.append({
        actorId: profile.id,
        actorUsername: profile.displayName,
        actorRole: 'staff',
        action: 'auth.register.google',
        targetId: profile.id,
        outcome: 'success',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        afterSummary: {
          display_name: profile.displayName,
          google_linked: true,
          status: 'pending',
        },
      });
      return { pending: true, user: this.toSafeUser(profile) };
    }

    if (existing.status === 'archived') {
      return { error: 'Akun tidak aktif.', code: 'ACCOUNT_INACTIVE' };
    }

    if (existing.status === 'pending') {
      return {
        error: 'Akun Google Anda sudah terdaftar dan sedang menunggu persetujuan admin.',
        code: 'ACCOUNT_PENDING',
      };
    }
    if (existing.status === 'rejected') {
      return {
        error: existing.rejectionReason
          ? `Pendaftaran Anda ditolak: ${existing.rejectionReason}`
          : 'Pendaftaran Anda ditolak oleh admin.',
        code: 'ACCOUNT_REJECTED',
      };
    }
    if (existing.status !== 'active') {
      return { error: 'Akun tidak aktif.', code: 'ACCOUNT_INACTIVE' };
    }
    const linked = persisted?.linked ?? existing.googleLinked;
    const subject = persisted ? persisted.subject : existing.googleSubject;
    if (!linked || (subject && subject !== input.subject)) {
      return {
        error: 'Google SSO belum tertaut. Masuk dengan kata sandi lalu tautkan Google di Akun Saya.',
        code: 'GOOGLE_NOT_LINKED',
      };
    }
    if (!subject) {
      if (this.persistence && await this.persistence.writeGoogleLink(existing, input.subject, true) !== 'updated') {
        return { error: 'Status tautan Google berubah. Silakan coba lagi.', code: 'ACCOUNT_REFRESH_REQUIRED' };
      }
      existing.googleSubject = input.subject;
    }

    const activeRole = existing.roles[0] ?? 'staff';
    const mfaEnrolled = this.hasAnyMfaEnrolled(existing.id);
    const requiresTotpSetup = this.requiresMfaForAccount(existing) && !mfaEnrolled;
    const requiresTotpVerify = mfaEnrolled;
    const session = this.createSessionRecord(
      existing.id,
      activeRole,
      !requiresTotpSetup && !requiresTotpVerify,
    );
    this.forensicAudit.append({
      actorId: existing.id,
      actorUsername: existing.username ?? existing.displayName,
      actorRole: activeRole,
      action: 'auth.login.google',
      targetId: existing.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: { google_linked: true, requires_totp_setup: requiresTotpSetup },
    });

    return {
      pending: false,
      sessionToken: session.token,
      profile: this.toSafeUser(existing),
      activeRole,
      requiresTotpSetup,
      requiresTotpVerify,
      requiresPasswordChange: Boolean(existing.mustChangePassword),
    };
  }

  approveUser(
    actor: ActorContext,
    userId: string,
    roles?: RoleCode[],
    meta?: RequestMeta,
  ): { user: ReturnType<AccessStore['toSafeUser']> } | { error: string } {
    const user = this.users.get(userId);
    if (!user || user.status === 'archived') {
      return { error: 'Pengguna tidak ditemukan.' };
    }
    const before = { status: user.status, roles: [...user.roles] };
    user.status = 'active';
    user.rejectionReason = undefined;
    if (roles && roles.length > 0) {
      user.roles = [...roles];
    } else if (user.roles.length === 0) {
      user.roles = ['staff'];
    }
    this.persistence?.persistUser(user);
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'user.registration.approve',
      targetId: user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      beforeSummary: before,
      afterSummary: { status: user.status, roles: user.roles },
    });
    return { user: this.toSafeUser(user) };
  }

  rejectUser(
    actor: ActorContext,
    userId: string,
    reason?: string,
    meta?: RequestMeta,
  ): { user: ReturnType<AccessStore['toSafeUser']> } | { error: string } {
    const user = this.users.get(userId);
    if (!user || user.status === 'archived') {
      return { error: 'Pengguna tidak ditemukan.' };
    }
    const before = { status: user.status };
    user.status = 'rejected';
    user.rejectionReason = reason?.trim() || undefined;
    this.persistence?.persistUser(user);
    this.revokeSessionsInternal(user.id);
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'user.registration.reject',
      targetId: user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      beforeSummary: before,
      afterSummary: { status: 'rejected', reason: user.rejectionReason ?? null },
    });
    return { user: this.toSafeUser(user) };
  }

  switchActiveRole(
    token: string,
    nextRole: RoleCode,
  ): { activeRole: AllRoleCode } | { error: string; code?: 'MFA_REQUIRED' | 'MFA_SETUP_REQUIRED' } {
    const found = this.findSession(token);
    if (!found) {
      return { error: 'Sesi tidak ditemukan.' };
    }
    const { session } = found;
    const user = this.users.get(session.userId);
    if (!user) {
      return { error: 'Pengguna tidak ditemukan.' };
    }
    if (!user.roles.includes(nextRole)) {
      return { error: 'Peran tidak dimiliki oleh akun ini.' };
    }
    if (MFA_REQUIRED_ROLES.has(nextRole) && !session.mfaVerified) {
      const enrolled = this.hasAnyMfaEnrolled(user.id);
      return {
        error: enrolled
          ? 'Verifikasi MFA diperlukan sebelum beralih ke peran ini.'
          : 'Aktifkan MFA terlebih dahulu sebelum beralih ke peran ini.',
        code: enrolled ? 'MFA_REQUIRED' : 'MFA_SETUP_REQUIRED',
      };
    }
    session.activeRole = nextRole;
    this.persistence?.persistSession(session);
    return { activeRole: session.activeRole };
  }

  async readOwnGoogleLink(user: UserProfile) {
    if (!this.persistence || user.id === SUPERADMIN_USER_ID) return user.googleLinked;
    const profile = await this.persistence.readGoogleLink({ id: user.id });
    return profile?.id === user.id && profile.linked;
  }

  async googleIdentityOwner(identity: { subject: string }) {
    if (this.persistence) {
      const owner = await this.persistence.readGoogleLink({ subject: identity.subject });
      return owner?.id;
    }
    return [...this.users.values()].find((user) => user.googleSubject === identity.subject)?.id;
  }

  async updateOwnGoogleLink(actor: ActorContext, identity: { subject: string } | null, meta?: RequestMeta) {
    const { user } = actor;
    if (user.id === SUPERADMIN_USER_ID) {
      return { error: 'Akun superadmin tidak mendukung Google SSO.' };
    }
    const linked = identity !== null;
    const duplicate = { error: 'Akun Google ini sudah tertaut ke akun aplikasi lain.', duplicate: true };
    if (identity) {
      const owner = await this.googleIdentityOwner(identity);
      if (owner && owner !== user.id) return duplicate;
    }
    if (!linked && (!user.username || !user.passwordHash)) {
      return { error: 'Akun harus memiliki username dan kata sandi sebelum melepas tautan Google.' };
    }
    if (this.persistence) {
      const result = await this.persistence.writeGoogleLink(user, identity?.subject ?? null);
      if (result === 'duplicate') return duplicate;
      if (result !== 'updated') return { error: 'Status akun berubah. Muat ulang halaman dan coba lagi.' };
    } else if (identity && [...this.users.values()].some(
      (other) => other.id !== user.id && other.googleSubject === identity.subject,
    )) {
      return duplicate;
    }
    user.googleLinked = linked;
    user.googleSubject = identity?.subject;
    this.forensicAudit.append({
      actorId: user.id,
      actorUsername: user.username ?? user.displayName,
      actorRole: actor.activeRole,
      action: linked ? 'auth.google.link' : 'auth.google.unlink',
      targetId: user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: { google_linked: linked },
    });
    return { ok: true };
  }

  isSingleFinance(): boolean {
    return this.countActiveFinanceUsers() <= 1;
  }

  listDelegationsForUser(userId: string): DelegationRecord[] {
    return [...this.delegations.values()].filter(
      (d) => d.grantorId === userId || d.delegateId === userId,
    );
  }

  getActiveDelegationsForGrantee(granteeId: string, now: Date = new Date()): DelegationRecord[] {
    const nowMs = now.getTime();
    return [...this.delegations.values()].filter((d) => {
      if (d.delegateId !== granteeId || d.revokedAt) return false;
      const start = new Date(d.startsAt).getTime();
      const end = new Date(d.endsAt).getTime();
      if (nowMs < start || nowMs > end) return false;
      const grantor = this.users.get(d.grantorId);
      return Boolean(grantor && grantor.status === 'active' && grantor.roles.includes(d.grantorRole));
    });
  }

  updateOwnUsername(
    actor: ActorContext,
    rawUsername: string,
    meta?: RequestMeta,
    newPassword?: string,
  ): { user: ReturnType<AccessStore['toSafeUser']> } | { error: string; validation?: boolean } {
    if (actor.user.id === SUPERADMIN_USER_ID) {
      return { error: 'Username superadmin tidak dapat diubah.' };
    }
    const username = rawUsername.trim().toLowerCase();
    const superUsername = this.getSuperadminConfig()?.username;
    if (
      username.length < 3 ||
      username.length > 40 ||
      username.includes('@') ||
      username === 'superadmin' ||
      (superUsername && username === superUsername)
    ) {
      return { error: 'Username harus 3–40 karakter, tanpa @, dan tidak boleh dicadangkan.', validation: true };
    }
    if (!actor.user.passwordHash) {
      if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
        return {
          error: `Mengatur username wajib disertai pembuatan password minimal ${MIN_PASSWORD_LENGTH} karakter.`,
          validation: true,
        };
      }
    }
    const dup = [...this.users.values()].find(
      (u) => u.id !== actor.user.id && u.username && u.username.toLowerCase() === username,
    );
    if (dup) {
      return { error: 'Username sudah digunakan pengguna lain.' };
    }
    const before = { username: actor.user.username ?? null, has_password: Boolean(actor.user.passwordHash) };
    actor.user.username = username;
    if (!actor.user.passwordHash && newPassword) {
      actor.user.passwordHash = hashPassword(newPassword);
      actor.user.mustChangePassword = false;
    }
    this.persistence?.persistUser(actor.user);
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: username,
      actorRole: actor.activeRole,
      action: 'user.username.update',
      targetId: actor.user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      beforeSummary: before,
      afterSummary: { username, has_password: Boolean(actor.user.passwordHash) },
    });
    return { user: this.toSafeUser(actor.user) };
  }

  getUserPasskeys(userId: string): StoredPasskey[] {
    return [...this.passkeys.values()]
      .filter((pk) => pk.userId === userId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  isTotpEnabled(userId: string): boolean {
    if (userId === SUPERADMIN_USER_ID) {
      return this.superadminMfa.totpEnabled;
    }
    return Boolean(this.users.get(userId)?.totpEnabled);
  }

  hasAnyMfaEnrolled(userId: string): boolean {
    return this.isTotpEnabled(userId) || this.getUserPasskeys(userId).length > 0;
  }

  requiresMfaForAccount(user: UserProfile): boolean {
    return user.roles.some((role) => MFA_REQUIRED_ROLES.has(role));
  }

  getRecoveryCodeCount(userId: string): number {
    if (userId === SUPERADMIN_USER_ID) {
      return this.superadminMfa.recoveryCodeHashes.length;
    }
    return this.users.get(userId)?.totpRecoveryCodeHashes?.length ?? 0;
  }

  getMfaSummary(user: UserProfile) {
    const passkeys = this.getUserPasskeys(user.id);
    const totpEnabled = this.isTotpEnabled(user.id);
    return {
      enabled: totpEnabled || passkeys.length > 0,
      required_for_account: this.requiresMfaForAccount(user),
      totp_enabled: totpEnabled,
      passkey_count: passkeys.length,
      recovery_codes_remaining: this.getRecoveryCodeCount(user.id),
      passkeys: passkeys.map((pk) => ({
        id: pk.id,
        name: pk.name,
        device_type: pk.deviceType,
        backed_up: pk.backedUp,
        transports: pk.transports,
        created_at: pk.createdAt,
        last_used_at: pk.lastUsedAt ?? null,
      })),
    };
  }

  private revokeOtherSessions(userId: string, keepSessionToken?: string): number {
    const keepKey = keepSessionToken ? this.findSession(keepSessionToken)?.key : undefined;
    let count = 0;
    for (const [tok, sess] of this.sessions.entries()) {
      if (sess.userId === userId && tok !== keepKey && !sess.isSeed) {
        this.sessions.delete(tok);
        this.persistence?.revokeSession(tok);
        count += 1;
      }
    }
    return count;
  }

  assertFreshVerificationForMfaChange(
    actor: ActorContext,
    nowMs = Date.now(),
  ):
    | { ok: true }
    | { ok: false; code: 'REAUTH_REQUIRED' | 'STEP_UP_REQUIRED'; requiredMethod: 'primary' | 'mfa'; message: string } {
    const found = actor.sessionToken ? this.findSession(actor.sessionToken) : undefined;
    const session = found?.session;
    if (!session) {
      return {
        ok: false,
        code: 'REAUTH_REQUIRED',
        requiredMethod: 'primary',
        message: 'Sesi tidak ditemukan.',
      };
    }

    const alreadyEnrolled = this.hasAnyMfaEnrolled(actor.user.id);
    if (!alreadyEnrolled) {
      // First enrollment: allowed during fresh login setup (unverified MFA session within window)
      // OR after fresh primary credential re-authentication.
      const isFreshLoginSetup =
        !session.mfaVerified &&
        session.createdAtMs !== undefined &&
        nowMs - session.createdAtMs <= FRESH_VERIFICATION_WINDOW_MS;
      const isFreshReauth =
        session.reauthVerifiedAtMs !== undefined &&
        nowMs - session.reauthVerifiedAtMs <= FRESH_VERIFICATION_WINDOW_MS;

      if (isFreshLoginSetup || isFreshReauth) {
        return { ok: true };
      }
      return {
        ok: false,
        code: 'REAUTH_REQUIRED',
        requiredMethod: 'primary',
        message:
          'Verifikasi ulang kredensial utama (password atau Google) diperlukan sebelum mengaktifkan MFA.',
      };
    }

    // Subsequent method changes: require fresh MFA verification (within window)
    const isFreshMfa =
      session.mfaVerified &&
      session.mfaVerifiedAtMs !== undefined &&
      nowMs - session.mfaVerifiedAtMs <= FRESH_VERIFICATION_WINDOW_MS;
    const isFreshStepUp =
      session.reauthVerifiedAtMs !== undefined &&
      nowMs - session.reauthVerifiedAtMs <= FRESH_VERIFICATION_WINDOW_MS;

    if (isFreshMfa || isFreshStepUp) {
      return { ok: true };
    }
    return {
      ok: false,
      code: 'STEP_UP_REQUIRED',
      requiredMethod: 'mfa',
      message: 'Verifikasi MFA terbaru diperlukan sebelum mengubah pengaturan MFA.',
    };
  }

  reauthWithPassword(
    actor: ActorContext,
    password: string,
    meta?: RequestMeta,
    nowMs = Date.now(),
  ): { ok: true } | { error: string } {
    let valid = false;
    if (actor.user.id === SUPERADMIN_USER_ID) {
      const cfg = this.getSuperadminConfig();
      valid = Boolean(cfg && verifyPassword(password, cfg.passwordHash));
    } else {
      valid = Boolean(actor.user.passwordHash && verifyPassword(password, actor.user.passwordHash));
    }
    if (!valid) {
      this.forensicAudit.append({
        actorId: actor.user.id,
        actorUsername: actor.user.username ?? actor.user.displayName,
        actorRole: actor.activeRole,
        action: 'auth.reauth.password',
        targetId: actor.user.id,
        outcome: 'failure',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
      });
      return { error: 'Password tidak cocok.' };
    }
    if (actor.sessionToken) {
      const found = this.findSession(actor.sessionToken);
      if (found) {
        found.session.reauthVerifiedAtMs = nowMs;
        this.persistence?.persistSession(found.session);
      }
    }
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'auth.reauth.password',
      targetId: actor.user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
    });
    return { ok: true };
  }

  reauthWithGoogle(
    actor: ActorContext,
    subject: string,
    meta?: RequestMeta,
    nowMs = Date.now(),
  ): { ok: true } | { error: string } {
    if (
      actor.user.id === SUPERADMIN_USER_ID ||
      !actor.user.googleLinked ||
      actor.user.googleSubject !== subject
    ) {
      this.forensicAudit.append({
        actorId: actor.user.id,
        actorUsername: actor.user.username ?? actor.user.displayName,
        actorRole: actor.activeRole,
        action: 'auth.reauth.google',
        targetId: actor.user.id,
        outcome: 'failure',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
      });
      return { error: 'Akun Google tidak cocok dengan akun yang sedang masuk.' };
    }
    if (actor.sessionToken) {
      const found = this.findSession(actor.sessionToken);
      if (found) {
        found.session.reauthVerifiedAtMs = nowMs;
        this.persistence?.persistSession(found.session);
      }
    }
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'auth.reauth.google',
      targetId: actor.user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
    });
    return { ok: true };
  }

  private getSessionHash(token: string): string {
    return token.length === 64 && !token.startsWith('sess_') ? token : hashToken(token);
  }

  createMfaChallenge(
    actor: ActorContext,
    purpose: MfaChallengePurpose,
    nowMs = Date.now(),
  ): MfaChallengeRecord {
    const challenge = randomBytes(32).toString('base64url');
    const record: MfaChallengeRecord = {
      id: crypto.randomUUID(),
      userId: actor.user.id,
      sessionTokenHash: actor.sessionToken ? this.getSessionHash(actor.sessionToken) : 'none',
      purpose,
      challenge,
      expiresAtMs: nowMs + MFA_CHALLENGE_TTL_MS,
      createdAtMs: nowMs,
    };
    this.mfaChallenges.set(challenge, record);
    this.persistence?.persistChallenge(record);
    return record;
  }

  consumeMfaChallenge(
    actor: ActorContext,
    challenge: string,
    purpose: MfaChallengePurpose,
    nowMs = Date.now(),
  ): { ok: true } | { error: string; code: 'CHALLENGE_INVALID' | 'CHALLENGE_EXPIRED' | 'CHALLENGE_REPLAYED' } {
    const record = this.mfaChallenges.get(challenge);
    if (!record) {
      return { error: 'Tantangan MFA tidak ditemukan.', code: 'CHALLENGE_INVALID' };
    }
    const sessionHash = actor.sessionToken ? this.getSessionHash(actor.sessionToken) : 'none';
    if (record.userId !== actor.user.id || record.sessionTokenHash !== sessionHash || record.purpose !== purpose) {
      return { error: 'Tantangan MFA tidak cocok dengan sesi ini.', code: 'CHALLENGE_INVALID' };
    }
    if (record.consumedAtMs !== undefined) {
      return { error: 'Tantangan MFA sudah digunakan.', code: 'CHALLENGE_REPLAYED' };
    }
    if (nowMs > record.expiresAtMs) {
      record.consumedAtMs = nowMs;
      this.persistence?.persistChallenge(record);
      return { error: 'Tantangan MFA telah kedaluwarsa.', code: 'CHALLENGE_EXPIRED' };
    }
    // Atomically mark consumed BEFORE verification to prevent replay
    record.consumedAtMs = nowMs;
    this.persistence?.persistChallenge(record);
    return { ok: true };
  }

  async initiatePasskeyRegistration(
    actor: ActorContext,
    meta?: RequestMeta,
    nowMs = Date.now(),
  ) {
    const fresh = this.assertFreshVerificationForMfaChange(actor, nowMs);
    if (!fresh.ok) {
      return { error: fresh.message, code: fresh.code, requiredMethod: fresh.requiredMethod };
    }
    const cfgRes = resolveWebAuthnConfig();
    if ('error' in cfgRes) {
      return { error: cfgRes.error, code: 'WEBAUTHN_CONFIG_ERROR' as const };
    }
    const challengeRec = this.createMfaChallenge(actor, 'passkey_register', nowMs);
    const existingPasskeys = this.getUserPasskeys(actor.user.id);
    const options = await createPasskeyRegistrationOptions({
      config: cfgRes.config,
      userId: actor.user.id,
      userName: actor.user.username ?? actor.user.displayName ?? actor.user.id,
      userDisplayName: actor.user.displayName || actor.user.username || 'Pengguna',
      challenge: challengeRec.challenge,
      existingPasskeys,
    });
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'auth.passkey.register_initiated',
      targetId: actor.user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
    });
    return {
      options,
      challenge_expires_at: new Date(challengeRec.expiresAtMs).toISOString(),
    };
  }

  async verifyPasskeyRegistrationForActor(
    actor: ActorContext,
    input: { response: unknown; name?: string },
    meta?: RequestMeta,
    nowMs = Date.now(),
  ) {
    const fresh = this.assertFreshVerificationForMfaChange(actor, nowMs);
    if (!fresh.ok) {
      return { error: fresh.message, code: fresh.code, requiredMethod: fresh.requiredMethod };
    }
    const cfgRes = resolveWebAuthnConfig();
    if ('error' in cfgRes) {
      return { error: cfgRes.error, code: 'WEBAUTHN_CONFIG_ERROR' as const };
    }

    // Extract challenge from clientDataJSON
    let clientChallenge: string | undefined;
    try {
      const resp = input.response as { response?: { clientDataJSON?: string } };
      if (resp?.response?.clientDataJSON) {
        const decoded = JSON.parse(
          Buffer.from(resp.response.clientDataJSON, 'base64url').toString('utf8'),
        ) as { challenge?: string };
        clientChallenge = decoded.challenge;
      }
    } catch {
      return { error: 'Payload registrasi passkey tidak valid.', code: 'INVALID_WEBAUTHN' as const };
    }
    if (!clientChallenge) {
      return { error: 'Tantangan passkey tidak ditemukan.', code: 'CHALLENGE_INVALID' as const };
    }

    const consumed = this.consumeMfaChallenge(actor, clientChallenge, 'passkey_register', nowMs);
    if ('error' in consumed) {
      return { error: consumed.error, code: consumed.code };
    }

    let verification: Awaited<ReturnType<typeof verifyPasskeyRegistration>>;
    try {
      verification = await verifyPasskeyRegistration({
        config: cfgRes.config,
        response: input.response as Parameters<typeof verifyPasskeyRegistration>[0]['response'],
        expectedChallenge: clientChallenge,
      });
    } catch (err) {
      this.forensicAudit.append({
        actorId: actor.user.id,
        actorUsername: actor.user.username ?? actor.user.displayName,
        actorRole: actor.activeRole,
        action: 'auth.passkey.register',
        targetId: actor.user.id,
        outcome: 'failure',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        afterSummary: { reason: err instanceof Error ? err.message : 'verification_error' },
      });
      return {
        error: err instanceof Error ? err.message : 'Verifikasi registrasi passkey gagal.',
        code: 'INVALID_WEBAUTHN' as const,
      };
    }

    if (!verification.verified || !verification.registrationInfo) {
      return { error: 'Verifikasi registrasi passkey gagal.', code: 'INVALID_WEBAUTHN' as const };
    }

    const { credential, credentialDeviceType, credentialBackedUp, aaguid } =
      verification.registrationInfo;

    const duplicate = [...this.passkeys.values()].find(
      (pk) => pk.credentialId === credential.id,
    );
    if (duplicate) {
      return { error: 'Passkey ini sudah terdaftar.', code: 'CONFLICT' as const };
    }

    const wasEnrolled = this.hasAnyMfaEnrolled(actor.user.id);
    const existingCount = this.getUserPasskeys(actor.user.id).length;
    const passkeyName = input.name?.trim() || `Passkey ${existingCount + 1}`;
    const nowIso = new Date(nowMs).toISOString();
    const passkey: StoredPasskey = {
      id: crypto.randomUUID(),
      userId: actor.user.id,
      credentialId: credential.id,
      publicKey: uint8ArrayToBase64Url(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports ?? [],
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
      aaguid: aaguid || undefined,
      name: passkeyName,
      createdAt: nowIso,
    };

    this.passkeys.set(passkey.id, passkey);
    this.persistence?.persistPasskey(passkey);

    let recoveryCodes: string[] | undefined;
    if (!wasEnrolled && this.getRecoveryCodeCount(actor.user.id) === 0) {
      const recovery = generateRecoveryCodes(8);
      recoveryCodes = recovery.plain;
      if (actor.user.id === SUPERADMIN_USER_ID) {
        this.superadminMfa.recoveryCodeHashes = recovery.hashes;
        this.persistence?.persistSuperadminMfa(this.superadminMfa);
      } else {
        actor.user.totpRecoveryCodeHashes = recovery.hashes;
        this.persistence?.persistUser(actor.user);
      }
    }

    if (actor.sessionToken) {
      const found = this.findSession(actor.sessionToken);
      if (found) {
        found.session.mfaVerified = true;
        found.session.mfaVerifiedAtMs = nowMs;
        this.persistence?.persistSession(found.session);
      }
    }

    const revokedOtherSessions = !wasEnrolled
      ? this.revokeOtherSessions(actor.user.id, actor.sessionToken)
      : 0;

    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'auth.passkey.register',
      targetId: passkey.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: {
        passkey_name: passkey.name,
        device_type: passkey.deviceType,
        first_activation: !wasEnrolled,
        revoked_other_sessions: revokedOtherSessions,
      },
    });

    return {
      ok: true as const,
      passkey: {
        id: passkey.id,
        name: passkey.name,
        device_type: passkey.deviceType,
        backed_up: passkey.backedUp,
        transports: passkey.transports,
        created_at: passkey.createdAt,
        last_used_at: null,
      },
      recoveryCodes,
      revokedOtherSessions,
    };
  }

  async initiatePasskeyAuthentication(
    actor: ActorContext,
    purpose: 'passkey_auth' | 'step_up' = 'passkey_auth',
    meta?: RequestMeta,
    nowMs = Date.now(),
  ) {
    const passkeys = this.getUserPasskeys(actor.user.id);
    if (passkeys.length === 0) {
      return { error: 'Tidak ada passkey terdaftar pada akun ini.', code: 'PASSKEY_NOT_ENROLLED' as const };
    }
    const cfgRes = resolveWebAuthnConfig();
    if ('error' in cfgRes) {
      return { error: cfgRes.error, code: 'WEBAUTHN_CONFIG_ERROR' as const };
    }
    const challengeRec = this.createMfaChallenge(actor, purpose, nowMs);
    const options = await createPasskeyAuthenticationOptions({
      config: cfgRes.config,
      challenge: challengeRec.challenge,
      allowPasskeys: passkeys,
    });
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: purpose === 'step_up' ? 'auth.passkey.step_up_initiated' : 'auth.passkey.auth_initiated',
      targetId: actor.user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
    });
    return {
      options,
      challenge_expires_at: new Date(challengeRec.expiresAtMs).toISOString(),
    };
  }

  async verifyPasskeyAuthenticationForActor(
    actor: ActorContext,
    input: { response: unknown; purpose?: 'passkey_auth' | 'step_up' },
    meta?: RequestMeta,
    nowMs = Date.now(),
  ) {
    const purpose = input.purpose ?? 'passkey_auth';
    const cfgRes = resolveWebAuthnConfig();
    if ('error' in cfgRes) {
      return { error: cfgRes.error, code: 'WEBAUTHN_CONFIG_ERROR' as const };
    }

    let clientChallenge: string | undefined;
    let credentialId: string | undefined;
    try {
      const resp = input.response as { id?: string; response?: { clientDataJSON?: string } };
      credentialId = resp?.id;
      if (resp?.response?.clientDataJSON) {
        const decoded = JSON.parse(
          Buffer.from(resp.response.clientDataJSON, 'base64url').toString('utf8'),
        ) as { challenge?: string };
        clientChallenge = decoded.challenge;
      }
    } catch {
      return { error: 'Payload autentikasi passkey tidak valid.', code: 'INVALID_WEBAUTHN' as const };
    }
    if (!clientChallenge || !credentialId) {
      return { error: 'Tantangan atau ID passkey tidak ditemukan.', code: 'CHALLENGE_INVALID' as const };
    }

    const consumed = this.consumeMfaChallenge(actor, clientChallenge, purpose, nowMs);
    if ('error' in consumed) {
      return { error: consumed.error, code: consumed.code };
    }

    const passkey = this.getUserPasskeys(actor.user.id).find(
      (pk) => pk.credentialId === credentialId,
    );
    if (!passkey) {
      return { error: 'Passkey tidak dikenali untuk akun ini.', code: 'INVALID_WEBAUTHN' as const };
    }

    let verification: Awaited<ReturnType<typeof verifyPasskeyAuthentication>>;
    try {
      verification = await verifyPasskeyAuthentication({
        config: cfgRes.config,
        response: input.response as Parameters<typeof verifyPasskeyAuthentication>[0]['response'],
        expectedChallenge: clientChallenge,
        passkey,
      });
    } catch (err) {
      this.forensicAudit.append({
        actorId: actor.user.id,
        actorUsername: actor.user.username ?? actor.user.displayName,
        actorRole: actor.activeRole,
        action: purpose === 'step_up' ? 'auth.passkey.step_up' : 'auth.passkey.verify',
        targetId: passkey.id,
        outcome: 'failure',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        afterSummary: { reason: err instanceof Error ? err.message : 'verification_error' },
      });
      return {
        error: err instanceof Error ? err.message : 'Verifikasi passkey gagal.',
        code: 'INVALID_WEBAUTHN' as const,
      };
    }

    if (!verification.verified) {
      return { error: 'Verifikasi passkey gagal.', code: 'INVALID_WEBAUTHN' as const };
    }

    passkey.counter = verification.authenticationInfo.newCounter;
    passkey.backedUp = verification.authenticationInfo.credentialBackedUp;
    passkey.lastUsedAt = new Date(nowMs).toISOString();
    this.persistence?.persistPasskey(passkey);

    if (actor.sessionToken) {
      const found = this.findSession(actor.sessionToken);
      if (found) {
        found.session.mfaVerified = true;
        found.session.mfaVerifiedAtMs = nowMs;
        if (purpose === 'step_up') {
          found.session.reauthVerifiedAtMs = nowMs;
        }
        this.persistence?.persistSession(found.session);
      }
    }

    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: purpose === 'step_up' ? 'auth.passkey.step_up' : 'auth.passkey.verify',
      targetId: passkey.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: { passkey_name: passkey.name, new_counter: passkey.counter },
    });

    return {
      ok: true as const,
      passkey: {
        id: passkey.id,
        name: passkey.name,
        last_used_at: passkey.lastUsedAt,
      },
    };
  }

  renamePasskey(
    actor: ActorContext,
    passkeyId: string,
    newName: string,
    meta?: RequestMeta,
  ) {
    const passkey = this.passkeys.get(passkeyId);
    if (!passkey || passkey.userId !== actor.user.id) {
      return { error: 'Passkey tidak ditemukan.', code: 'NOT_FOUND' as const };
    }
    const trimmed = newName.trim();
    if (!trimmed || trimmed.length > 80) {
      return { error: 'Nama passkey harus 1–80 karakter.', code: 'VALIDATION_ERROR' as const };
    }
    const before = { name: passkey.name };
    passkey.name = trimmed;
    this.persistence?.persistPasskey(passkey);
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'auth.passkey.rename',
      targetId: passkey.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      beforeSummary: before,
      afterSummary: { name: passkey.name },
    });
    return {
      ok: true as const,
      passkey: {
        id: passkey.id,
        name: passkey.name,
        device_type: passkey.deviceType,
        backed_up: passkey.backedUp,
        transports: passkey.transports,
        created_at: passkey.createdAt,
        last_used_at: passkey.lastUsedAt ?? null,
      },
    };
  }

  deletePasskey(
    actor: ActorContext,
    passkeyId: string,
    meta?: RequestMeta,
    nowMs = Date.now(),
  ) {
    const fresh = this.assertFreshVerificationForMfaChange(actor, nowMs);
    if (!fresh.ok) {
      return { error: fresh.message, code: fresh.code, requiredMethod: fresh.requiredMethod };
    }
    const passkey = this.passkeys.get(passkeyId);
    if (!passkey || passkey.userId !== actor.user.id) {
      return { error: 'Passkey tidak ditemukan.', code: 'NOT_FOUND' as const };
    }

    const userPasskeys = this.getUserPasskeys(actor.user.id);
    const hasTotp = this.isTotpEnabled(actor.user.id);
    const isLastMethod = userPasskeys.length <= 1 && !hasTotp;
    if (isLastMethod && this.requiresMfaForAccount(actor.user)) {
      return {
        error: 'Akun dengan peran wajib MFA tidak boleh menghapus metode MFA terakhir.',
        code: 'MFA_LAST_METHOD_REQUIRED' as const,
      };
    }

    this.passkeys.delete(passkey.id);
    this.persistence?.deletePasskey(passkey.id);

    if (isLastMethod) {
      // Optional account disabled its last MFA method -> clear recovery codes
      if (actor.user.id === SUPERADMIN_USER_ID) {
        this.superadminMfa.recoveryCodeHashes = [];
        this.persistence?.persistSuperadminMfa(this.superadminMfa);
      } else {
        actor.user.totpRecoveryCodeHashes = [];
        this.persistence?.persistUser(actor.user);
      }
    }

    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'auth.passkey.delete',
      targetId: passkey.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      beforeSummary: { name: passkey.name },
      afterSummary: { mfa_enabled: this.hasAnyMfaEnrolled(actor.user.id) },
    });

    return { ok: true as const, mfa_enabled: this.hasAnyMfaEnrolled(actor.user.id) };
  }

  disableTotp(
    actor: ActorContext,
    meta?: RequestMeta,
    nowMs = Date.now(),
  ) {
    const fresh = this.assertFreshVerificationForMfaChange(actor, nowMs);
    if (!fresh.ok) {
      return { error: fresh.message, code: fresh.code, requiredMethod: fresh.requiredMethod };
    }
    if (!this.isTotpEnabled(actor.user.id)) {
      return { error: 'TOTP belum diaktifkan.', code: 'VALIDATION_ERROR' as const };
    }
    const passkeyCount = this.getUserPasskeys(actor.user.id).length;
    const isLastMethod = passkeyCount === 0;
    if (isLastMethod && this.requiresMfaForAccount(actor.user)) {
      return {
        error: 'Akun dengan peran wajib MFA tidak boleh menonaktifkan metode MFA terakhir.',
        code: 'MFA_LAST_METHOD_REQUIRED' as const,
      };
    }

    if (actor.user.id === SUPERADMIN_USER_ID) {
      this.superadminMfa.totpEnabled = false;
      this.superadminMfa.totpSecretEncrypted = undefined;
      this.superadminMfa.totpPendingSecretEncrypted = undefined;
      if (isLastMethod) {
        this.superadminMfa.recoveryCodeHashes = [];
        this.superadminMfa.pendingRecoveryCodeHashes = [];
      }
      this.persistence?.persistSuperadminMfa(this.superadminMfa);
    } else {
      actor.user.totpEnabled = false;
      actor.user.totpSecretEncrypted = undefined;
      actor.user.totpPendingSecretEncrypted = undefined;
      if (isLastMethod) {
        actor.user.totpRecoveryCodeHashes = [];
        actor.user.totpPendingRecoveryCodeHashes = [];
      }
      this.persistence?.persistUser(actor.user);
    }

    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'auth.totp.disable',
      targetId: actor.user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: { totp_enabled: false, mfa_enabled: this.hasAnyMfaEnrolled(actor.user.id) },
    });

    return { ok: true as const, mfa_enabled: this.hasAnyMfaEnrolled(actor.user.id) };
  }

  regenerateRecoveryCodes(
    actor: ActorContext,
    meta?: RequestMeta,
    nowMs = Date.now(),
  ) {
    const fresh = this.assertFreshVerificationForMfaChange(actor, nowMs);
    if (!fresh.ok) {
      return { error: fresh.message, code: fresh.code, requiredMethod: fresh.requiredMethod };
    }
    if (!this.hasAnyMfaEnrolled(actor.user.id)) {
      return {
        error: 'Aktifkan minimal satu metode MFA sebelum membuat kode pemulihan.',
        code: 'MFA_NOT_ENROLLED' as const,
      };
    }
    const recovery = generateRecoveryCodes(8);
    if (actor.user.id === SUPERADMIN_USER_ID) {
      this.superadminMfa.recoveryCodeHashes = recovery.hashes;
      this.persistence?.persistSuperadminMfa(this.superadminMfa);
    } else {
      actor.user.totpRecoveryCodeHashes = recovery.hashes;
      this.persistence?.persistUser(actor.user);
    }
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'auth.mfa.recovery_codes.regenerate',
      targetId: actor.user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: { recovery_codes_count: recovery.plain.length },
    });
    return { ok: true as const, recoveryCodes: recovery.plain };
  }

  resetUserMfa(
    actor: ActorContext,
    targetUserId: string,
    reason?: string,
    meta?: RequestMeta,
    nowMs = Date.now(),
  ) {
    if (actor.activeRole !== SUPERADMIN_ROLE && actor.activeRole !== 'admin') {
      return {
        error: 'Hanya admin atau superadmin yang dapat mereset MFA pengguna.',
        code: 'FORBIDDEN' as const,
      };
    }
    if (targetUserId === actor.user.id) {
      return {
        error: 'Tidak dapat mereset MFA akun sendiri melalui menu ini. Gunakan halaman Akun.',
        code: 'FORBIDDEN' as const,
      };
    }
    if (targetUserId === SUPERADMIN_USER_ID) {
      return {
        error: 'Reset MFA superadmin tidak dapat dilakukan melalui endpoint ini.',
        code: 'FORBIDDEN' as const,
      };
    }
    const fresh = this.assertFreshVerificationForMfaChange(actor, nowMs);
    if (!fresh.ok) {
      return { error: fresh.message, code: fresh.code, requiredMethod: fresh.requiredMethod };
    }
    const target = this.users.get(targetUserId);
    if (!target || target.status === 'archived') {
      return { error: 'Pengguna tidak ditemukan.', code: 'NOT_FOUND' as const };
    }

    const prevPasskeys = this.getUserPasskeys(target.id);
    const before = {
      totp_enabled: Boolean(target.totpEnabled),
      passkey_count: prevPasskeys.length,
      recovery_codes_remaining: target.totpRecoveryCodeHashes?.length ?? 0,
    };

    target.totpEnabled = false;
    target.totpSecretEncrypted = undefined;
    target.totpPendingSecretEncrypted = undefined;
    target.totpRecoveryCodeHashes = [];
    target.totpPendingRecoveryCodeHashes = [];
    target.mfaVerified = false;
    this.persistence?.persistUser(target);

    for (const pk of prevPasskeys) {
      this.passkeys.delete(pk.id);
    }
    this.persistence?.deleteUserPasskeys(target.id);

    for (const [ch, rec] of this.mfaChallenges.entries()) {
      if (rec.userId === target.id) {
        this.mfaChallenges.delete(ch);
      }
    }
    this.persistence?.deleteUserChallenges(target.id);

    const revokedSessions = this.revokeSessionsInternal(target.id);

    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'user.mfa.reset',
      targetId: target.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      beforeSummary: before,
      afterSummary: {
        totp_enabled: false,
        passkey_count: 0,
        recovery_codes_remaining: 0,
        revoked_sessions: revokedSessions,
        reason: reason?.trim() || null,
      },
    });

    return {
      ok: true as const,
      user: this.toSafeUser(target),
      revokedSessions,
      removedPasskeys: prevPasskeys.length,
    };
  }

  initiateTotpSetup(
    actor: ActorContext,
    meta?: RequestMeta,
    nowMs = Date.now(),
  ):
    | { secret: string; otpauthUri: string; recoveryCodes: string[] }
    | { error: string; code: 'REAUTH_REQUIRED' | 'STEP_UP_REQUIRED'; requiredMethod: 'primary' | 'mfa' } {
    const fresh = this.assertFreshVerificationForMfaChange(actor, nowMs);
    if (!fresh.ok) {
      return { error: fresh.message, code: fresh.code, requiredMethod: fresh.requiredMethod };
    }
    const secret = generateTotpSecret();
    const encrypted = encryptSecret(secret);
    const hasExistingRecovery = this.getRecoveryCodeCount(actor.user.id) > 0;
    const recovery = hasExistingRecovery ? { plain: [], hashes: [] } : generateRecoveryCodes(8);

    if (actor.user.id === SUPERADMIN_USER_ID) {
      this.superadminMfa.totpPendingSecretEncrypted = encrypted;
      this.superadminMfa.pendingRecoveryCodeHashes = recovery.hashes;
    } else {
      actor.user.totpPendingSecretEncrypted = encrypted;
      actor.user.totpPendingRecoveryCodeHashes = recovery.hashes;
    }

    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username,
      actorRole: actor.activeRole,
      action: 'auth.totp.setup_initiated',
      targetId: actor.user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
    });

    return {
      secret,
      otpauthUri: buildTotpUri(secret, actor.user.username ?? actor.user.displayName ?? 'user'),
      recoveryCodes: recovery.plain,
    };
  }

  confirmTotpSetup(
    actor: ActorContext,
    code: string,
    meta?: RequestMeta,
    nowMs = Date.now(),
  ): { ok: true; revokedOtherSessions: number } | { error: string } {
    const pendingEncrypted =
      actor.user.id === SUPERADMIN_USER_ID
        ? this.superadminMfa.totpPendingSecretEncrypted
        : actor.user.totpPendingSecretEncrypted;

    if (!pendingEncrypted) {
      return { error: 'Setup TOTP belum dimulai.' };
    }
    const secret = decryptSecret(pendingEncrypted);
    if (!verifyTotpCode(secret, code)) {
      this.forensicAudit.append({
        actorId: actor.user.id,
        actorUsername: actor.user.username,
        actorRole: actor.activeRole,
        action: 'auth.totp.setup_confirm',
        targetId: actor.user.id,
        outcome: 'failure',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
      });
      return { error: 'Kode TOTP tidak valid.' };
    }

    const wasEnrolled = this.hasAnyMfaEnrolled(actor.user.id);

    if (actor.user.id === SUPERADMIN_USER_ID) {
      this.superadminMfa.totpSecretEncrypted = pendingEncrypted;
      this.superadminMfa.totpPendingSecretEncrypted = undefined;
      if (this.superadminMfa.pendingRecoveryCodeHashes.length > 0) {
        this.superadminMfa.recoveryCodeHashes = [...this.superadminMfa.pendingRecoveryCodeHashes];
      }
      this.superadminMfa.pendingRecoveryCodeHashes = [];
      this.superadminMfa.totpEnabled = true;
      this.persistence?.persistSuperadminMfa(this.superadminMfa);
    } else {
      actor.user.totpSecretEncrypted = pendingEncrypted;
      actor.user.totpPendingSecretEncrypted = undefined;
      if ((actor.user.totpPendingRecoveryCodeHashes ?? []).length > 0) {
        actor.user.totpRecoveryCodeHashes = [...(actor.user.totpPendingRecoveryCodeHashes ?? [])];
      }
      actor.user.totpPendingRecoveryCodeHashes = [];
      actor.user.totpEnabled = true;
      this.persistence?.persistUser(actor.user);
    }

    if (actor.sessionToken) {
      const found = this.findSession(actor.sessionToken);
      if (found) {
        found.session.mfaVerified = true;
        found.session.mfaVerifiedAtMs = nowMs;
        this.persistence?.persistSession(found.session);
      }
    }

    const revokedOtherSessions = !wasEnrolled
      ? this.revokeOtherSessions(actor.user.id, actor.sessionToken)
      : 0;

    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username,
      actorRole: actor.activeRole,
      action: 'auth.totp.setup_confirm',
      targetId: actor.user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: {
        first_activation: !wasEnrolled,
        revoked_other_sessions: revokedOtherSessions,
      },
    });
    return { ok: true, revokedOtherSessions };
  }

  verifyTotpForSession(
    actor: ActorContext,
    codeOrRecovery: string,
    meta?: RequestMeta,
    nowMs = Date.now(),
  ): { ok: true; usedRecoveryCode: boolean } | { error: string } {
    const isSuper = actor.user.id === SUPERADMIN_USER_ID;
    const encrypted = isSuper
      ? this.superadminMfa.totpSecretEncrypted
      : actor.user.totpSecretEncrypted;
    const hashes = isSuper
      ? this.superadminMfa.recoveryCodeHashes
      : (actor.user.totpRecoveryCodeHashes ?? []);

    if (!encrypted && hashes.length === 0) {
      return { error: 'TOTP belum diaktifkan.' };
    }

    let matched = false;
    let usedRecoveryCode = false;

    if (encrypted) {
      const secret = decryptSecret(encrypted);
      matched = verifyTotpCode(secret, codeOrRecovery);
    }

    if (!matched && hashes.length > 0) {
      const hashed = hashRecoveryCode(codeOrRecovery);
      const idx = hashes.indexOf(hashed);
      if (idx !== -1) {
        hashes.splice(idx, 1);
        matched = true;
        usedRecoveryCode = true;
        if (isSuper) {
          this.persistence?.persistSuperadminMfa(this.superadminMfa);
        } else {
          this.persistence?.persistUser(actor.user);
        }
      }
    }

    if (!matched) {
      this.forensicAudit.append({
        actorId: actor.user.id,
        actorUsername: actor.user.username,
        actorRole: actor.activeRole,
        action: 'auth.totp.verify',
        targetId: actor.user.id,
        outcome: 'failure',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
      });
      return { error: 'Kode TOTP atau recovery code tidak valid.' };
    }

    if (actor.sessionToken) {
      const found = this.findSession(actor.sessionToken);
      if (found) {
        found.session.mfaVerified = true;
        found.session.mfaVerifiedAtMs = nowMs;
        found.session.reauthVerifiedAtMs = nowMs;
        this.persistence?.persistSession(found.session);
      }
    }

    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username,
      actorRole: actor.activeRole,
      action: 'auth.totp.verify',
      targetId: actor.user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: { used_recovery_code: usedRecoveryCode },
    });
    return { ok: true, usedRecoveryCode };
  }

  changeOwnPassword(
    actor: ActorContext,
    currentPassword: string | undefined,
    newPassword: string,
    displayName: string | undefined,
    meta?: RequestMeta,
  ): { ok: true } | { error: string } {
    if (actor.user.id === SUPERADMIN_USER_ID) {
      return { error: 'Password superadmin dikelola melalui environment variable.' };
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      return { error: `Password baru minimal ${MIN_PASSWORD_LENGTH} karakter.` };
    }
    const passwordHash = actor.user.passwordHash;
    const validCurrentPassword =
      currentPassword === undefined
        ? actor.user.mustChangePassword
        : passwordHash && verifyPassword(currentPassword, passwordHash);
    if (!passwordHash || !validCurrentPassword) {
      this.forensicAudit.append({
        actorId: actor.user.id,
        actorUsername: actor.user.username,
        actorRole: actor.activeRole,
        action: 'auth.password.change',
        targetId: actor.user.id,
        outcome: 'failure',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
      });
      return { error: 'Password saat ini tidak cocok.' };
    }

    const needsDisplayName = actor.user.mustChangePassword && !actor.user.displayName.trim();
    if (needsDisplayName && !displayName) {
      return { error: 'Isi nama tampilan untuk melanjutkan.' };
    }

    actor.user.passwordHash = hashPassword(newPassword);
    if (needsDisplayName && displayName) {
      actor.user.displayName = displayName;
    }
    actor.user.mustChangePassword = false;
    this.persistence?.persistUser(actor.user);
    // Cabut sesi lain milik user ini
    const currentKey = actor.sessionToken ? this.findSession(actor.sessionToken)?.key : undefined;
    for (const [tok, sess] of this.sessions.entries()) {
      if (sess.userId === actor.user.id && tok !== currentKey) {
        this.sessions.delete(tok);
        this.persistence?.revokeSession(tok);
      }
    }

    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username,
      actorRole: actor.activeRole,
      action: 'auth.password.change',
      targetId: actor.user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
    });
    return { ok: true };
  }

  logout(token: string | undefined, meta?: RequestMeta) {
    if (!token) return;
    const found = this.findSession(token);
    if (!found) return;
    const { key: sessionKey, session } = found;
    const user =
      session.userId === SUPERADMIN_USER_ID
        ? this.buildSuperadminProfile(this.getSuperadminConfig() ?? { username: 'superadmin' })
        : this.users.get(session.userId);
    this.sessions.delete(sessionKey);
    this.persistence?.revokeSession(sessionKey);
    this.forensicAudit.append({
      actorId: session.userId,
      actorUsername: user?.username ?? session.userId,
      actorRole: session.activeRole,
      action: 'auth.logout',
      targetId: session.userId,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
    });
  }

  toSafeUser(user: UserProfile) {
    const passkeyCount = this.getUserPasskeys(user.id).length;
    const totpEnabled = this.isTotpEnabled(user.id);
    return {
      id: user.id,
      username: user.username ?? null,
      display_name: user.displayName || user.username || 'Pengguna',
      requires_display_name: Boolean(user.mustChangePassword && !user.displayName.trim()),
      status: user.status,
      roles: user.roles,
      google_linked: user.googleLinked,
      rejection_reason: user.rejectionReason ?? null,
      totp_enabled: totpEnabled,
      passkey_count: passkeyCount,
      mfa_enabled: totpEnabled || passkeyCount > 0,
      mfa_required: this.requiresMfaForAccount(user),
      must_change_password: Boolean(user.mustChangePassword),
      active_sessions: [...this.sessions.values()].filter((s) => s.userId === user.id && !s.isSeed)
        .length,
    };
  }

  listUsers() {
    return [...this.users.values()]
      .filter((user) => user.status !== 'archived')
      .map((user) => this.toSafeUser(user));
  }

  createUser(
    actor: ActorContext,
    input: { username: string; displayName?: string; roles: RoleCode[] },
    meta?: RequestMeta,
  ): { user: ReturnType<AccessStore['toSafeUser']>; tempPassword: string } | { error: string } {
    const username = input.username.trim().toLowerCase();
    const superUsername = this.getSuperadminConfig()?.username;
    if (
      username.length < 3 ||
      username.length > 40 ||
      username.includes('@') ||
      username === 'superadmin' ||
      (superUsername && username === superUsername)
    ) {
      return { error: 'Username tidak valid atau dicadangkan.' };
    }
    const dup = [...this.users.values()].find(
      (u) => u.username?.toLowerCase() === username,
    );
    if (dup) {
      return { error: 'Username sudah terdaftar.' };
    }
    const tempPassword = generateTempPassword(14);
    const profile: UserProfile = {
      id: crypto.randomUUID(),
      username,
      displayName: input.displayName?.trim() ?? '',
      status: 'active',
      roles: [...input.roles],
      mfaVerified: false,
      googleLinked: false,
      passwordHash: hashPassword(tempPassword),
      mustChangePassword: true,
      totpEnabled: false,
    };
    this.users.set(profile.id, profile);
    this.persistence?.persistUser(profile);
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username,
      actorRole: actor.activeRole,
      action: 'user.create',
      targetId: profile.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: {
        username: profile.username,
        roles: profile.roles,
        status: profile.status,
      },
    });
    return { user: this.toSafeUser(profile), tempPassword };
  }

  updateUser(
    actor: ActorContext,
    userId: string,
    patch: { status?: 'active' | 'inactive'; roles?: RoleCode[]; displayName?: string },
    meta?: RequestMeta,
  ):
    | { user: ReturnType<AccessStore['toSafeUser']>; revokedSessions: number }
    | { error: string; code: 'FORBIDDEN' | 'NOT_FOUND' } {
    const user = this.users.get(userId);
    if (
      actor.activeRole === 'admin' &&
      (userId === SUPERADMIN_USER_ID ||
        user?.roles.includes('admin') ||
        user?.roles.includes(SUPERADMIN_ROLE))
    ) {
      return { error: 'Admin tidak dapat mengedit akun admin atau superadmin.', code: 'FORBIDDEN' };
    }
    if (!user || user.status === 'archived') {
      return { error: 'Pengguna tidak ditemukan.', code: 'NOT_FOUND' };
    }
    const before = {
      status: user.status,
      roles: [...user.roles],
      display_name: user.displayName,
    };
    let shouldRevoke = false;

    if (patch.status && patch.status !== user.status) {
      user.status = patch.status;
      if (patch.status === 'inactive') shouldRevoke = true;
    }
    if (patch.roles && patch.roles.length > 0) {
      const same =
        patch.roles.length === user.roles.length &&
        patch.roles.every((r) => user.roles.includes(r));
      if (!same) {
        user.roles = [...patch.roles];
        shouldRevoke = true;
      }
    }
    if (patch.displayName?.trim()) {
      user.displayName = patch.displayName.trim();
    }

    this.persistence?.persistUser(user);
    const revokedSessions = shouldRevoke ? this.revokeSessionsInternal(user.id) : 0;
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username,
      actorRole: actor.activeRole,
      action: 'user.update',
      targetId: user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      beforeSummary: before,
      afterSummary: {
        status: user.status,
        roles: user.roles,
        display_name: user.displayName,
        revoked_sessions: revokedSessions,
      },
    });
    return { user: this.toSafeUser(user), revokedSessions };
  }

  resetUserPassword(
    actor: ActorContext,
    userId: string,
    meta?: RequestMeta,
  ): { tempPassword: string; revokedSessions: number } | { error: string } {
    const user = this.users.get(userId);
    if (!user || user.status === 'archived') {
      return { error: 'Pengguna tidak ditemukan.' };
    }
    const tempPassword = generateTempPassword(14);
    user.passwordHash = hashPassword(tempPassword);
    user.mustChangePassword = true;
    this.persistence?.persistUser(user);
    const revokedSessions = this.revokeSessionsInternal(user.id);
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username,
      actorRole: actor.activeRole,
      action: 'user.password.reset',
      targetId: user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: { must_change_password: true, revoked_sessions: revokedSessions },
    });
    return { tempPassword, revokedSessions };
  }

  revokeUserSessions(
    actor: ActorContext,
    userId: string,
    meta?: RequestMeta,
  ): { revokedSessions: number } | { error: string } {
    const user = this.users.get(userId);
    if (!user) {
      return { error: 'Pengguna tidak ditemukan.' };
    }
    const revokedSessions = this.revokeSessionsInternal(user.id);
    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username,
      actorRole: actor.activeRole,
      action: 'user.sessions.revoke',
      targetId: user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: { revoked_sessions: revokedSessions },
    });
    return { revokedSessions };
  }

  private revokeSessionsInternal(userId: string): number {
    let count = 0;
    for (const [tok, sess] of this.sessions.entries()) {
      if (sess.userId === userId && !sess.isSeed) {
        this.sessions.delete(tok);
        count++;
      }
    }
    this.persistence?.revokeUserSessions(userId);
    return count;
  }

  countActiveFinanceUsers(): number {
    return [...this.users.values()].filter(
      (u) => u.status === 'active' && u.roles.includes('finance'),
    ).length;
  }
}
