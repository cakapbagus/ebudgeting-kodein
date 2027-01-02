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
  mfaVerifiedAt: timestamp('mfa_verified_at', { withTimezone: true }),
  reauthVerifiedAt: timestamp('reauth_verified_at', { withTimezone: true }),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const userPasskeys = appSchema.table('user_passkeys', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: text('user_id').notNull(),
  credentialId: text('credential_id').notNull().unique(),
  publicKey: text('public_key').notNull(),
  counter: integer('counter').notNull().default(0),
  transports: jsonb('transports').$type<string[]>().notNull().default([]),
  deviceType: text('device_type').notNull().default('singleDevice'),
  backedUp: boolean('backed_up').notNull().default(false),
  aaguid: text('aaguid'),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
});

export const mfaChallenges = appSchema.table('mfa_challenges', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: text('user_id').notNull(),
  sessionTokenHash: text('session_token_hash').notNull(),
  purpose: text('purpose').notNull(),
  challenge: text('challenge').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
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

export const delegations = appSchema.table('delegations', {
  id: text('id').primaryKey(),
  grantorId: text('grantor_id').notNull(),
  grantorRole: text('grantor_role').notNull(),
  granteeId: text('grantee_id').notNull(),
  permissionCode: text('permission_code').notNull(),
  limitRp: text('limit_rp'),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  reason: text('reason').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const requests = appSchema.table('requests', {
  id: text('id').primaryKey(),
  number: text('number'),
  kind: text('kind').notNull(),
  applicantId: text('applicant_id').notNull(),
  applicantRole: text('applicant_role').notNull(),
  title: text('title').notNull(),
  status: text('status').notNull(),
  revision: integer('revision').notNull().default(1),
  version: integer('version').notNull().default(1),
  totalRp: text('total_rp').notNull().default('0'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const tasks = appSchema.table('tasks', {
  id: text('id').primaryKey(),
  requestId: text('request_id').notNull(),
  revision: integer('revision').notNull(),
  stage: text('stage').notNull(),
  assigneeRole: text('assignee_role').notNull(),
  state: text('state').notNull(),
  assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull(),
});

export const cashAccounts = appSchema.table('cash_accounts', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  kind: text('kind').notNull(),
  label: text('label').notNull(),
  balanceRp: text('balance_rp').notNull().default('0'),
  reservedRp: text('reserved_rp').notNull().default('0'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const budgetPeriods = appSchema.table('budget_periods', {
  monthStart: text('month_start').primaryKey(),
  state: text('state').notNull(),
  bookBalanceRp: text('book_balance_rp').notNull().default('0'),
  heldRp: text('held_rp').notNull().default('0'),
  rolloverDone: boolean('rollover_done').notNull().default(false),
  topupDone: boolean('topup_done').notNull().default(false),
  entries: jsonb('entries').$type<Array<Record<string, unknown>>>().notNull().default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const payments = appSchema.table('payments', {
  id: text('id').primaryKey(),
  requestId: text('request_id').notNull(),
  kind: text('kind').notNull(),
  sourceAccountId: text('source_account_id').notNull(),
  destinationAccountId: text('destination_account_id').notNull(),
  approvedRp: text('approved_rp').notNull(),
  actualRp: text('actual_rp'),
  state: text('state').notNull(),
  budgetPeriod: text('budget_period'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const stockBalances = appSchema.table('stock_balances', {
  key: text('key').primaryKey(),
  itemId: text('item_id').notNull(),
  locationId: text('location_id').notNull(),
  onHand: integer('on_hand').notNull().default(0),
  reserved: integer('reserved').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const stockMoves = appSchema.table('stock_moves', {
  id: text('id').primaryKey(),
  eventKey: text('event_key').notNull(),
  itemId: text('item_id').notNull(),
  locationId: text('location_id').notNull(),
  kind: text('kind').notNull(),
  deltaQty: integer('delta_qty').notNull(),
  reason: text('reason'),
  actorId: text('actor_id'),
  actorName: text('actor_name'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const refunds = appSchema.table('refunds', {
  id: text('id').primaryKey(),
  originPaymentId: text('origin_payment_id').notNull(),
  isBudgetEligible: boolean('is_budget_eligible').notNull().default(true),
  expectedRp: text('expected_rp').notNull().default('0'),
  verifiedRp: text('verified_rp').notNull().default('0'),
  state: text('state').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const refundReceipts = appSchema.table('refund_receipts', {
  id: text('id').primaryKey(),
  refundId: text('refund_id').notNull(),
  method: text('method').notNull(),
  amountRp: text('amount_rp').notNull(),
  returnedOn: text('returned_on').notNull(),
  reference: text('reference').notNull().unique(),
  submittedBy: text('submitted_by').notNull(),
  verifiedBy: text('verified_by'),
  verifiedOn: text('verified_on'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
});

export const journals = appSchema.table('journals', {
  id: text('id').primaryKey(),
  periodMonthStart: text('period_month_start').notNull(),
  postedOn: text('posted_on').notNull(),
  kind: text('kind').notNull(),
  correctsId: text('corrects_id'),
  reason: text('reason'),
  postedBy: text('posted_by').notNull(),
  lines: jsonb('lines').$type<Array<Record<string, unknown>>>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const periodClosures = appSchema.table('period_closures', {
  periodMonthStart: text('period_month_start').primaryKey(),
  closedBy: text('closed_by').notNull(),
  closedAt: timestamp('closed_at', { withTimezone: true }).notNull(),
  bookBalanceRp: text('book_balance_rp').notNull(),
  heldRp: text('held_rp').notNull(),
});

export const attachments = appSchema.table('attachments', {
  id: text('id').primaryKey(),
  ownerId: text('owner_id').notNull(),
  requestId: text('request_id'),
  category: text('category').notNull(),
  fileName: text('file_name').notNull(),
  mime: text('mime').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  publicId: text('public_id').notNull(),
  url: text('url').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const notifications = appSchema.table('notifications', {
  id: text('id').primaryKey(),
  recipientId: text('recipient_id').notNull(),
  requestId: text('request_id'),
  eventType: text('event_type').notNull(),
  summary: text('summary').notNull(),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const requestTemplates = appSchema.table('request_templates', {
  id: text('id').primaryKey(),
  ownerId: text('owner_id').notNull(),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  frequency: text('frequency').notNull().default('monthly'),
  favorite: boolean('favorite').notNull().default(false),
  approved: boolean('approved').notNull().default(false),
  version: integer('version').notNull().default(1),
  totalRp: text('total_rp').notNull().default('0'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const autoApproveSettings = appSchema.table('auto_approve_settings', {
  key: text('key').primaryKey(),
  userId: text('user_id').notNull(),
  role: text('role').notNull(),
  technicalEnabled: boolean('technical_enabled').notNull().default(false),
  approvalEnabled: boolean('approval_enabled').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const bankMutations = appSchema.table('bank_mutations', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  txDate: text('tx_date').notNull(),
  reference: text('reference').notNull(),
  description: text('description').notNull().default(''),
  debitRp: text('debit_rp').notNull().default('0'),
  creditRp: text('credit_rp').notNull().default('0'),
  matchedPaymentId: text('matched_payment_id'),
  status: text('status').notNull().default('unmatched'),
  importedAt: timestamp('imported_at', { withTimezone: true }).defaultNow().notNull(),
});

export const inventoryItems = appSchema.table('inventory_items', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  unit: text('unit').notNull(),
  kind: text('kind').notNull(),
  minStock: integer('min_stock').notNull().default(0),
  condition: text('condition'),
  pic: text('pic'),
  qrCode: text('qr_code').notNull(),
  archived: boolean('archived').notNull().default(false),
  lowStockNotified: boolean('low_stock_notified').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const inventoryLocations = appSchema.table('inventory_locations', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  pic: text('pic'),
  notes: text('notes'),
  archived: boolean('archived').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const webPushSubscriptions = appSchema.table('web_push_subscriptions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
