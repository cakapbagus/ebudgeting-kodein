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

export const SUPERADMIN_USER_ID = 'env-superadmin';

const REGULAR_SESSION_MAX_MS = 12 * 60 * 60 * 1000;
const REGULAR_SESSION_IDLE_MS = 2 * 60 * 60 * 1000;
const SUPERADMIN_SESSION_MAX_MS = 4 * 60 * 60 * 1000;
const SUPERADMIN_SESSION_IDLE_MS = 30 * 60 * 1000;

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

export interface UserProfile {
  id: string;
  email: string;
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

export interface InvitationRecord {
  id: string;
  email: string;
  tokenHash: string;
  roles: RoleCode[];
  issuedBy: string;
  expiresAt: string;
  usedBy?: string;
  usedAt?: string;
  revokedAt?: string;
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
  invitations = new Map<string, InvitationRecord>();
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

  getSuperadminConfig(): { username: string; email: string; passwordHash: string } | null {
    const rawUsername = process.env.SUPERADMIN_USERNAME?.trim().toLowerCase();
    const email = process.env.SUPERADMIN_EMAIL?.trim().toLowerCase();
    const passwordHash = process.env.SUPERADMIN_PASSWORD_HASH?.trim();
    if (!passwordHash || (!rawUsername && !email)) {
      return null;
    }
    const username = rawUsername || 'superadmin';
    if (username.includes('@')) {
      return null;
    }
    return { username, email: email || `${username}@system.local`, passwordHash };
  }

  private buildSuperadminProfile(cfg: { username: string; email: string }): UserProfile {
    return {
      id: SUPERADMIN_USER_ID,
      email: cfg.email,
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
          email: 'staf@sekolah.sch.id',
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
          email: 'sarpras@sekolah.sch.id',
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
          email: 'finance@sekolah.sch.id',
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
          email: 'kepsek@sekolah.sch.id',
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
          email: 'yayasan@sekolah.sch.id',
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
          email: 'pic@sekolah.sch.id',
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
          email: 'admin@sekolah.sch.id',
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
          email: 'integrasi@sekolah.sch.id',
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
      (MFA_REQUIRED_ROLES.has(session.activeRole) || Boolean(user.totpEnabled)) &&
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

  createInvitation(input: {
    email: string;
    roles: RoleCode[];
    issuedBy: string;
    expiresAt: string;
  }) {
    const rawToken = `inv-${crypto.randomUUID()}`;
    const record: InvitationRecord = {
      id: crypto.randomUUID(),
      email: input.email.toLowerCase(),
      tokenHash: hashToken(rawToken),
      roles: input.roles,
      issuedBy: input.issuedBy,
      expiresAt: input.expiresAt,
    };
    this.invitations.set(record.id, record);
    this.auditLog.push({
      actorId: input.issuedBy,
      action: 'invitation.create',
      targetId: record.id,
      at: new Date().toISOString(),
    });
    return { record, rawToken };
  }

  redeemInvitation(input: {
    rawToken: string;
    email: string;
    username: string;
    displayName: string;
    googleSubject?: string;
    now?: Date;
  }) {
    const hash = hashToken(input.rawToken);
    const inv = [...this.invitations.values()].find((item) => item.tokenHash === hash);
    if (!inv) {
      return { error: 'Undangan tidak valid.' };
    }
    if (inv.revokedAt || inv.usedAt) {
      return { error: 'Undangan sudah digunakan atau dicabut.' };
    }
    const now = input.now ?? new Date();
    if (now.getTime() > new Date(inv.expiresAt).getTime()) {
      return { error: 'Undangan sudah kedaluwarsa.' };
    }
    if (inv.email !== input.email.toLowerCase()) {
      return { error: 'Email tidak cocok dengan undangan.' };
    }
    if (input.username.includes('@')) {
      return { error: 'Username tidak boleh menyerupai alamat email.' };
    }

    const existing = [...this.users.values()].find((u) => u.email === inv.email);
    if (existing?.status === 'archived') {
      return { error: 'Akun tidak aktif.' };
    }
    const profile: UserProfile = existing ?? {
      id: crypto.randomUUID(),
      email: inv.email,
      username: input.username.toLowerCase(),
      displayName: input.displayName,
      status: 'active',
      roles: inv.roles,
      mfaVerified: false,
      googleLinked: Boolean(input.googleSubject),
      googleSubject: input.googleSubject,
    };

    this.users.set(profile.id, profile);
    this.persistence?.persistUser(profile);
    inv.usedBy = profile.id;
    inv.usedAt = now.toISOString();

    const session = this.createSessionRecord(
      profile.id,
      profile.roles[0] ?? 'staff',
      false,
      now.getTime(),
      `tok-${crypto.randomUUID()}`,
      isTestEnvironment(),
    );

    return { profile, sessionToken: session.token };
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
        afterSummary: { mfa_setup_required: !this.superadminMfa.totpEnabled },
      });
      return {
        sessionToken: session.token,
        profile: this.toSafeUser(profile),
        activeRole: SUPERADMIN_ROLE,
        requiresTotpSetup: !this.superadminMfa.totpEnabled,
        requiresTotpVerify: this.superadminMfa.totpEnabled,
        requiresPasswordChange: false,
      };
    }

    const user = [...this.users.values()].find(
      (u) => Boolean(u.username) && u.username!.toLowerCase() === normalized,
    );

    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      this.forensicAudit.append({
        actorId: user?.id ?? 'anonymous',
        actorUsername: user?.username ?? user?.email ?? normalized,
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
        actorUsername: user.username ?? user.email,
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
        actorUsername: user.username ?? user.email,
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
        actorUsername: user.username ?? user.email,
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
    const mfaRequired = MFA_REQUIRED_ROLES.has(activeRole);
    const requiresTotpSetup = mfaRequired && !user.totpEnabled;
    const requiresTotpVerify = Boolean(user.totpEnabled);
    const session = this.createSessionRecord(
      user.id,
      activeRole,
      !requiresTotpSetup && !requiresTotpVerify,
    );
    this.forensicAudit.append({
      actorId: user.id,
      actorUsername: user.username ?? user.email,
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

  registerManual(
    input: {
      email: string;
      displayName: string;
      password: string;
      username?: string;
      requestedRole?: RoleCode;
    },
    meta?: RequestMeta,
  ): { user: ReturnType<AccessStore['toSafeUser']> } | { error: string } {
    const email = input.email.trim().toLowerCase();
    const rawUsername = input.username?.trim().toLowerCase();
    const username = rawUsername && rawUsername.length > 0 ? rawUsername : undefined;

    if (input.password.length < MIN_PASSWORD_LENGTH) {
      return { error: `Password minimal ${MIN_PASSWORD_LENGTH} karakter.` };
    }
    if (username) {
      if (username.length < 3 || username.length > 40 || username.includes('@') || username === 'superadmin') {
        return { error: 'Username harus 3–40 karakter, tanpa @, dan tidak boleh superadmin.' };
      }
    }

    const dupEmail = [...this.users.values()].find((u) => u.email.toLowerCase() === email);
    if (dupEmail) {
      return { error: 'Email sudah terdaftar.' };
    }
    if (username) {
      const dupUsername = [...this.users.values()].find(
        (u) => u.username && u.username.toLowerCase() === username,
      );
      if (dupUsername) {
        return { error: 'Username sudah digunakan.' };
      }
    }

    const profile: UserProfile = {
      id: crypto.randomUUID(),
      email,
      username,
      displayName: input.displayName.trim(),
      status: 'pending',
      roles: [input.requestedRole ?? 'staff'],
      mfaVerified: false,
      googleLinked: false,
      passwordHash: hashPassword(input.password),
      mustChangePassword: false,
      totpEnabled: false,
    };
    this.users.set(profile.id, profile);
    this.persistence?.persistUser(profile);

    this.forensicAudit.append({
      actorId: profile.id,
      actorUsername: profile.username ?? profile.email,
      actorRole: profile.roles[0] ?? 'staff',
      action: 'auth.register.manual',
      targetId: profile.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
      afterSummary: {
        email: profile.email,
        username: profile.username ?? null,
        status: profile.status,
        requested_role: profile.roles[0],
      },
    });

    return { user: this.toSafeUser(profile) };
  }

  async registerOrLoginGoogle(
    input: { email: string; subject: string; displayName?: string },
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
    const email = input.email.trim().toLowerCase();
    const persisted = this.persistence && (
      (await this.persistence.readGoogleLink({ subject: input.subject })) ??
      (await this.persistence.readGoogleLink({ email }))
    );
    const existing = this.persistence
      ? (persisted && this.users.get(persisted.id))
      : ([...this.users.values()].find((u) => u.googleSubject === input.subject) ??
        [...this.users.values()].find((u) => u.email.toLowerCase() === email));
    if (this.persistence && (persisted?.id !== existing?.id || persisted?.status !== existing?.status)) {
      return { error: 'Data akun sedang diperbarui. Silakan coba lagi.', code: 'ACCOUNT_REFRESH_REQUIRED' };
    }

    if (!existing) {
      if (this.getSuperadminConfig()?.email.toLowerCase() === email) {
        return { error: 'Akun ini tidak mendukung Google SSO.', code: 'ACCOUNT_INACTIVE' };
      }
      const displayName = input.displayName?.trim() || email.split('@')[0] || 'Pengguna Google';
      const profile: UserProfile = {
        id: crypto.randomUUID(),
        email,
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
        actorUsername: profile.email,
        actorRole: 'staff',
        action: 'auth.register.google',
        targetId: profile.id,
        outcome: 'success',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
        afterSummary: {
          email: profile.email,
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
    const mfaRequired = MFA_REQUIRED_ROLES.has(activeRole);
    const requiresTotpSetup = mfaRequired && !existing.totpEnabled;
    const requiresTotpVerify = Boolean(existing.totpEnabled);
    const session = this.createSessionRecord(
      existing.id,
      activeRole,
      !requiresTotpSetup && !requiresTotpVerify,
    );
    this.forensicAudit.append({
      actorId: existing.id,
      actorUsername: existing.username ?? existing.email,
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
      actorUsername: actor.user.username ?? actor.user.email,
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
      actorUsername: actor.user.username ?? actor.user.email,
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
  ): { activeRole: AllRoleCode } | { error: string } {
    const session = this.sessions.get(token);
    if (!session) {
      return { error: 'Sesi tidak ditemukan.' };
    }
    const user = this.users.get(session.userId);
    if (!user) {
      return { error: 'Pengguna tidak ditemukan.' };
    }
    if (!user.roles.includes(nextRole)) {
      return { error: 'Peran tidak dimiliki oleh akun ini.' };
    }
    session.activeRole = nextRole;
    this.persistence?.persistSession(session);
    return { activeRole: session.activeRole };
  }

  async readOwnGoogleLink(user: UserProfile) {
    if (!this.persistence || user.id === SUPERADMIN_USER_ID) return user.googleLinked;
    const profile = await this.persistence.readGoogleLink({ email: user.email.toLowerCase() });
    return profile?.id === user.id && profile.linked;
  }

  async googleIdentityOwner(identity: { email: string; subject: string }) {
    if (this.persistence) {
      const owner = await this.persistence.readGoogleLink({ subject: identity.subject });
      if (owner) return owner.id;
      const legacy = await this.persistence.readGoogleLink({ email: identity.email });
      return legacy?.linked && !legacy.subject ? legacy.id : undefined;
    }
    return [...this.users.values()].find((user) => user.googleSubject === identity.subject || (
      user.googleLinked && !user.googleSubject && user.email.toLowerCase() === identity.email
    ))?.id;
  }

  async updateOwnGoogleLink(actor: ActorContext, identity: { email: string; subject: string } | null, meta?: RequestMeta) {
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
      actorUsername: user.username ?? user.email,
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

  initiateTotpSetup(
    actor: ActorContext,
    meta?: RequestMeta,
  ): { secret: string; otpauthUri: string; recoveryCodes: string[] } {
    const secret = generateTotpSecret();
    const encrypted = encryptSecret(secret);
    const recovery = generateRecoveryCodes(8);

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
      otpauthUri: buildTotpUri(secret, actor.user.id === SUPERADMIN_USER_ID ? (actor.user.username ?? 'superadmin') : actor.user.email),
      recoveryCodes: recovery.plain,
    };
  }

  confirmTotpSetup(
    actor: ActorContext,
    code: string,
    meta?: RequestMeta,
  ): { ok: true } | { error: string } {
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

    if (actor.user.id === SUPERADMIN_USER_ID) {
      this.superadminMfa.totpSecretEncrypted = pendingEncrypted;
      this.superadminMfa.totpPendingSecretEncrypted = undefined;
      this.superadminMfa.recoveryCodeHashes = [...this.superadminMfa.pendingRecoveryCodeHashes];
      this.superadminMfa.pendingRecoveryCodeHashes = [];
      this.superadminMfa.totpEnabled = true;
      this.persistence?.persistSuperadminMfa(this.superadminMfa);
    } else {
      actor.user.totpSecretEncrypted = pendingEncrypted;
      actor.user.totpPendingSecretEncrypted = undefined;
      actor.user.totpRecoveryCodeHashes = [...(actor.user.totpPendingRecoveryCodeHashes ?? [])];
      actor.user.totpPendingRecoveryCodeHashes = [];
      actor.user.totpEnabled = true;
      this.persistence?.persistUser(actor.user);
    }

    if (actor.sessionToken) {
      const found = this.findSession(actor.sessionToken);
      if (found) {
        found.session.mfaVerified = true;
        this.persistence?.persistSession(found.session);
      }
    }

    this.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username,
      actorRole: actor.activeRole,
      action: 'auth.totp.setup_confirm',
      targetId: actor.user.id,
      outcome: 'success',
      ip: meta?.ip,
      userAgent: meta?.userAgent,
    });
    return { ok: true };
  }

  verifyTotpForSession(
    actor: ActorContext,
    codeOrRecovery: string,
    meta?: RequestMeta,
  ): { ok: true; usedRecoveryCode: boolean } | { error: string } {
    const isSuper = actor.user.id === SUPERADMIN_USER_ID;
    const encrypted = isSuper
      ? this.superadminMfa.totpSecretEncrypted
      : actor.user.totpSecretEncrypted;
    if (!encrypted) {
      return { error: 'TOTP belum diaktifkan.' };
    }
    const secret = decryptSecret(encrypted);
    let matched = verifyTotpCode(secret, codeOrRecovery);
    let usedRecoveryCode = false;

    if (!matched) {
      const hashed = hashRecoveryCode(codeOrRecovery);
      const hashes = isSuper
        ? this.superadminMfa.recoveryCodeHashes
        : (actor.user.totpRecoveryCodeHashes ?? []);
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
        ? this.buildSuperadminProfile(
            this.getSuperadminConfig() ?? { username: 'superadmin', email: 'superadmin@system.local' },
          )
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
    return {
      id: user.id,
      email: user.email,
      username: user.username ?? null,
      display_name: user.displayName || user.email.split('@')[0] || user.email,
      requires_display_name: Boolean(user.mustChangePassword && !user.displayName.trim()),
      status: user.status,
      roles: user.roles,
      google_linked: user.googleLinked,
      rejection_reason: user.rejectionReason ?? null,
      totp_enabled: Boolean(user.totpEnabled),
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
    input: { email: string; username?: string; displayName?: string; roles: RoleCode[] },
    meta?: RequestMeta,
  ): { user: ReturnType<AccessStore['toSafeUser']>; tempPassword: string } | { error: string } {
    const email = input.email.trim().toLowerCase();
    const username = input.username?.trim().toLowerCase() || undefined;
    const superUsername = this.getSuperadminConfig()?.username;
    if (username?.includes('@') || username === 'superadmin' || (superUsername && username === superUsername)) {
      return { error: 'Username tidak valid atau dicadangkan.' };
    }
    const dup = [...this.users.values()].find(
      (u) =>
        u.email.toLowerCase() === email ||
        (username !== undefined && u.username?.toLowerCase() === username),
    );
    if (dup) {
      return { error: 'Email atau username sudah terdaftar.' };
    }
    const tempPassword = generateTempPassword(14);
    const profile: UserProfile = {
      id: crypto.randomUUID(),
      email,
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
        email: profile.email,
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
  ): { user: ReturnType<AccessStore['toSafeUser']>; revokedSessions: number } | { error: string } {
    const user = this.users.get(userId);
    if (!user || user.status === 'archived') {
      return { error: 'Pengguna tidak ditemukan.' };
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
