-- 0007_tahap2_modules.sql
-- Persistensi PostgreSQL untuk fitur Tahap 2 (F07 templat & auto-approve, F14 mutasi bank, F13 master inventori, F10 Web Push)

CREATE TABLE IF NOT EXISTS app.request_templates (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  frequency text NOT NULL DEFAULT 'monthly',
  favorite boolean NOT NULL DEFAULT false,
  approved boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  total_rp text NOT NULL DEFAULT '0',
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.auto_approve_settings (
  key text PRIMARY KEY,
  user_id text NOT NULL,
  role text NOT NULL,
  technical_enabled boolean NOT NULL DEFAULT false,
  approval_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.bank_mutations (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  tx_date text NOT NULL,
  reference text NOT NULL,
  description text NOT NULL DEFAULT '',
  debit_rp text NOT NULL DEFAULT '0',
  credit_rp text NOT NULL DEFAULT '0',
  matched_payment_id text,
  status text NOT NULL DEFAULT 'unmatched',
  imported_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.inventory_items (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  category text NOT NULL,
  unit text NOT NULL,
  kind text NOT NULL,
  min_stock integer NOT NULL DEFAULT 0,
  condition text,
  pic text,
  qr_code text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.inventory_locations (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  kind text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.web_push_subscriptions (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
