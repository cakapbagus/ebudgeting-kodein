import {
  bigserial,
  boolean,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const appSchema = pgSchema('app');

export const profiles = appSchema.table('profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  authId: uuid('auth_id').notNull().unique(),
  email: text('email').unique(),
  username: text('username').unique(),
  displayName: text('display_name').notNull(),
  status: text('status').notNull().default('pending'),
  googleLinked: boolean('google_linked').notNull().default(false),
  googleSubject: text('google_subject').unique('profiles_google_subject_unique'),
  rejectionReason: text('rejection_reason'),
  passwordHash: text('password_hash'),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  totpEnabled: boolean('totp_enabled').notNull().default(false),
  totpSecretEncrypted: text('totp_secret_encrypted'),
  totpRecoveryCodeHashes: jsonb('totp_recovery_code_hashes').$type<string[]>().default([]),
  discordId: text('discord_id').unique(),
  discordVerifiedAt: timestamp('discord_verified_at', { withTimezone: true }),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const roles = appSchema.table('roles', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  requiresMfa: boolean('requires_mfa').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const permissions = appSchema.table('permissions', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(),
  description: text('description').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const userRoles = appSchema.table('user_roles', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => profiles.id, { onDelete: 'restrict' }),
  roleId: uuid('role_id')
    .notNull()
    .references(() => roles.id, { onDelete: 'restrict' }),
  grantedBy: uuid('granted_by').references(() => profiles.id, { onDelete: 'restrict' }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const rolePermissions = appSchema.table(
  'role_permissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict' }),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('role_permissions_role_perm_uq').on(table.roleId, table.permissionId)],
);

export const sessions = appSchema.table('sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  userId: text('user_id').notNull(),
  activeRole: text('active_role').notNull(),
  mfaVerified: boolean('mfa_verified').notNull().default(false),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const superadminMfa = appSchema.table('superadmin_mfa', {
  id: text('id').primaryKey().default('singleton'),
  totpEnabled: boolean('totp_enabled').notNull().default(false),
  totpSecretEncrypted: text('totp_secret_encrypted'),
  recoveryCodeHashes: jsonb('recovery_code_hashes').$type<string[]>().notNull().default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const auditLogs = appSchema.table('audit_logs', {
  seq: bigserial('seq', { mode: 'number' }).primaryKey(),
  id: uuid('id').defaultRandom().notNull().unique(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
  actorId: text('actor_id').notNull(),
  actorUsername: text('actor_username').notNull(),
  actorRole: text('actor_role').notNull(),
  action: text('action').notNull(),
  targetId: text('target_id').notNull(),
  outcome: text('outcome').notNull(),
  ip: text('ip').notNull().default('unknown'),
  userAgent: text('user_agent').notNull().default('unknown'),
  beforeSummary: jsonb('before_summary').$type<Record<string, unknown> | null>(),
  afterSummary: jsonb('after_summary').$type<Record<string, unknown> | null>(),
  prevHash: text('prev_hash').notNull(),
  entryHash: text('entry_hash').notNull(),
});
