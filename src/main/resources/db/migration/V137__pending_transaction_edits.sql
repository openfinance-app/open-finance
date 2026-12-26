-- A suggestion never changes a posting or its independent bank review flag.
CREATE TABLE pending_transaction_edits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transaction_id INTEGER NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    changes TEXT NOT NULL
);
CREATE INDEX idx_pending_edits_owner ON pending_transaction_edits(user_id, transaction_id);
