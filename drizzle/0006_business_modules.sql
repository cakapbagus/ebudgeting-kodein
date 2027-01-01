-- 0006_business_modules.sql
-- Persistensi PostgreSQL untuk modul bisnis inti (Tahap 1: F01-F06, F08, F12-F16, D1-D19)

CREATE TABLE IF NOT EXISTS app.delegations (
  id text PRIMARY KEY,
  grantor_id text NOT NULL,
  grantor_role text NOT NULL,
  grantee_id text NOT NULL,
  permission_code text NOT NULL,
  limit_rp text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  revoked_at timestamptz,
  reason text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.requests (
  id text PRIMARY KEY,
  number text,
  kind text NOT NULL,
  applicant_id text NOT NULL,
  applicant_role text NOT NULL,
  title text NOT NULL,
  status text NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  version integer NOT NULL DEFAULT 1,
  total_rp text NOT NULL DEFAULT '0',
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.tasks (
  id text PRIMARY KEY,
  request_id text NOT NULL,
  revision integer NOT NULL,
  stage text NOT NULL,
  assignee_role text NOT NULL,
  state text NOT NULL,
  assigned_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS app.cash_accounts (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE,
  kind text NOT NULL,
  label text NOT NULL,
  balance_rp text NOT NULL DEFAULT '0',
  reserved_rp text NOT NULL DEFAULT '0',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.budget_periods (
  month_start text PRIMARY KEY,
  state text NOT NULL,
  book_balance_rp text NOT NULL DEFAULT '0',
  held_rp text NOT NULL DEFAULT '0',
  rollover_done boolean NOT NULL DEFAULT false,
  topup_done boolean NOT NULL DEFAULT false,
  entries jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.payments (
  id text PRIMARY KEY,
  request_id text NOT NULL,
  kind text NOT NULL,
  source_account_id text NOT NULL,
  destination_account_id text NOT NULL,
  approved_rp text NOT NULL,
  actual_rp text,
  state text NOT NULL,
  budget_period text,
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.stock_balances (
  key text PRIMARY KEY,
  item_id text NOT NULL,
  location_id text NOT NULL,
  on_hand integer NOT NULL DEFAULT 0,
  reserved integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.stock_moves (
  id text PRIMARY KEY,
  event_key text NOT NULL,
  item_id text NOT NULL,
  location_id text NOT NULL,
  kind text NOT NULL,
  delta_qty integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.refunds (
  id text PRIMARY KEY,
  origin_payment_id text NOT NULL,
  is_budget_eligible boolean NOT NULL DEFAULT true,
  expected_rp text NOT NULL DEFAULT '0',
  verified_rp text NOT NULL DEFAULT '0',
  state text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.refund_receipts (
  id text PRIMARY KEY,
  refund_id text NOT NULL,
  method text NOT NULL,
  amount_rp text NOT NULL,
  returned_on text NOT NULL,
  reference text NOT NULL UNIQUE,
  submitted_by text NOT NULL,
  verified_by text,
  verified_on text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS app.journals (
  id text PRIMARY KEY,
  period_month_start text NOT NULL,
  posted_on text NOT NULL,
  kind text NOT NULL,
  corrects_id text,
  reason text,
  posted_by text NOT NULL,
  lines jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.period_closures (
  period_month_start text PRIMARY KEY,
  closed_by text NOT NULL,
  closed_at timestamptz NOT NULL,
  book_balance_rp text NOT NULL,
  held_rp text NOT NULL
);

CREATE TABLE IF NOT EXISTS app.attachments (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  request_id text,
  category text NOT NULL,
  file_name text NOT NULL,
  mime text NOT NULL,
  size_bytes integer NOT NULL,
  public_id text NOT NULL,
  url text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.notifications (
  id text PRIMARY KEY,
  recipient_id text NOT NULL,
  request_id text,
  event_type text NOT NULL,
  summary text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
