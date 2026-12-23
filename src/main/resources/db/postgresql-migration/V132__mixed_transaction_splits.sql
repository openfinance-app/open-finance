-- A mixed payment has one statement total. A transfer line owns only the opposite
-- account's posting. Legacy lines inherit their direction from the statement.
ALTER TABLE transaction_splits ADD COLUMN direction VARCHAR(16)
    CHECK (direction IN ('EXPENSE', 'INCOME'));
ALTER TABLE transaction_splits ADD COLUMN transfer_transaction_id BIGINT
    REFERENCES transactions(id) ON DELETE CASCADE
    CHECK (transfer_transaction_id IS NULL OR
           (transfer_transaction_id <> transaction_id AND category_id IS NULL AND loan_component IS NULL));
CREATE UNIQUE INDEX ux_split_transfer_transaction ON transaction_splits (transfer_transaction_id)
    WHERE transfer_transaction_id IS NOT NULL;
