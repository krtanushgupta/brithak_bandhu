-- Brithak Bandhu Two-Stage Cash Payment Verification Schema (Migration 001)
-- Atomic SQLite persistence for worker cash OTPs, cash payment transactions,
-- delayed Twilio confirmation notifications, disputes, and audit logs.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS worker_cash_otps (
  id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL,
  worker_name TEXT NOT NULL,
  hashed_otp TEXT NOT NULL,
  salt TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'CONSUMED', 'EXPIRED', 'SUPERSEDED', 'LOCKED')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_worker_cash_otps_worker_status
  ON worker_cash_otps (worker_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS cash_payment_transactions (
  id TEXT PRIMARY KEY,
  transaction_reference TEXT NOT NULL UNIQUE,
  idempotency_key TEXT,
  builder_id TEXT NOT NULL,
  builder_name TEXT NOT NULL,
  worker_id TEXT NOT NULL,
  worker_name TEXT NOT NULL,
  worker_phone_e164 TEXT NOT NULL,
  site_id TEXT NOT NULL,
  site_name TEXT NOT NULL,
  amount_inr REAL NOT NULL CHECK (amount_inr > 0),
  payment_method TEXT NOT NULL DEFAULT 'CASH' CHECK (payment_method = 'CASH'),
  status TEXT NOT NULL CHECK (status IN ('AWAITING_WORKER_CONFIRMATION', 'CONFIRMED', 'DISPUTED', 'NO_RESPONSE')),
  otp_id TEXT NOT NULL,
  initiated_at TEXT NOT NULL,
  scheduled_confirmation_at TEXT NOT NULL,
  response_deadline_at TEXT NOT NULL,
  worker_confirmed_at TEXT,
  worker_response TEXT CHECK (worker_response IS NULL OR worker_response IN ('RECEIVED', 'NOT_RECEIVED')),
  dispute_reason TEXT,
  dispute_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (otp_id) REFERENCES worker_cash_otps(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_tx_builder_idempotency
  ON cash_payment_transactions (builder_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cash_tx_builder ON cash_payment_transactions (builder_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cash_tx_worker ON cash_payment_transactions (worker_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cash_tx_status_deadline ON cash_payment_transactions (status, response_deadline_at);

CREATE TABLE IF NOT EXISTS cash_payment_notifications (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL UNIQUE,
  worker_id TEXT NOT NULL,
  recipient_phone_e164 TEXT NOT NULL,
  notification_type TEXT NOT NULL DEFAULT 'CASH_PAYMENT_CONFIRMATION_SMS',
  scheduled_at TEXT NOT NULL,
  sent_at TEXT,
  delivery_status TEXT NOT NULL CHECK (delivery_status IN ('SCHEDULED', 'SENDING', 'SENT', 'RETRY_PENDING', 'FAILED')),
  twilio_message_sid TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  next_retry_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (transaction_id) REFERENCES cash_payment_transactions(id)
);

CREATE INDEX IF NOT EXISTS idx_cash_notif_due
  ON cash_payment_notifications (delivery_status, scheduled_at, next_retry_at);

CREATE TABLE IF NOT EXISTS cash_payment_disputes (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL UNIQUE,
  transaction_reference TEXT NOT NULL,
  builder_id TEXT NOT NULL,
  worker_id TEXT NOT NULL,
  worker_name TEXT NOT NULL,
  site_id TEXT NOT NULL,
  site_name TEXT NOT NULL,
  amount_inr REAL NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'UNDER_INVESTIGATION', 'RESOLVED')),
  resolution_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (transaction_id) REFERENCES cash_payment_transactions(id)
);

CREATE TABLE IF NOT EXISTS cash_payment_audit_logs (
  id TEXT PRIMARY KEY,
  transaction_id TEXT,
  worker_id TEXT,
  builder_id TEXT,
  actor_uid TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  event_type TEXT NOT NULL,
  details_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cash_audit_tx ON cash_payment_audit_logs (transaction_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cash_audit_created ON cash_payment_audit_logs (created_at DESC);
