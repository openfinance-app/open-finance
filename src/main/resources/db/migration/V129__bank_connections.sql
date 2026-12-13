-- Only the owner can unlock connection data. No secrets or raw bank IDs in lookup keys.
CREATE TABLE bank_connections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    version BIGINT NOT NULL DEFAULT 0,
    provider VARCHAR(20) NOT NULL,
    payload TEXT NOT NULL,
    paused BOOLEAN NOT NULL DEFAULT FALSE,
    daily BOOLEAN NOT NULL DEFAULT FALSE,
    last_attempt VARCHAR(40),
    last_sync VARCHAR(40),
    last_count INTEGER NOT NULL DEFAULT 0,
    problem VARCHAR(40)
);
CREATE INDEX idx_bank_connections_owner ON bank_connections(user_id);
CREATE INDEX idx_bank_connections_due ON bank_connections(daily, paused, last_attempt);

CREATE TABLE bank_account_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    connection_id INTEGER NOT NULL REFERENCES bank_connections(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
    remote_key VARCHAR(64) NOT NULL,
    start_date VARCHAR(10) NOT NULL,
    earliest_date VARCHAR(10),
    synced_through VARCHAR(10),
    UNIQUE (connection_id, remote_key)
);

-- Receipts survive disconnects, edits and intentional skips. Removing the import
-- session (e.g. undo) or its ledger account removes the corresponding receipts.
CREATE TABLE bank_sync_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    external_reference VARCHAR(150) NOT NULL,
    import_session_id INTEGER NOT NULL REFERENCES import_sessions(id) ON DELETE CASCADE,
    UNIQUE (account_id, external_reference)
);
CREATE INDEX idx_bank_items_session ON bank_sync_items(import_session_id);
