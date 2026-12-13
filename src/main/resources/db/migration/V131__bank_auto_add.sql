-- Existing connections continue to use import review. Previously approved ledger rows
-- already went through that review, irrespective of their permanent bank reference.
ALTER TABLE bank_connections ADD COLUMN auto_add BOOLEAN NOT NULL DEFAULT FALSE;
-- LocalDateTimeConverter stores UTC deadlines in sortable ISO format.
ALTER TABLE import_sessions ADD COLUMN bank_posting_until VARCHAR(40);
ALTER TABLE transactions ADD COLUMN bank_review_pending BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX idx_transactions_bank_review ON transactions(user_id, account_id)
    WHERE bank_review_pending = TRUE AND is_deleted = FALSE;
