-- NULL identifies links made before opening reviews were available. They require a
-- separate user request. New links explicitly record whether sync created the account.
ALTER TABLE bank_account_links ADD COLUMN opening_pending BOOLEAN;
