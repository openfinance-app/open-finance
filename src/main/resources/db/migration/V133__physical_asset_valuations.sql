-- Existing items keep their last manual values. On their first edit the application can
-- decrypt the quantity and improvement ledger to preserve the original independent estimate.
ALTER TABLE assets ADD COLUMN valuation_mode VARCHAR(16) NOT NULL DEFAULT 'MANUAL'
    CHECK (valuation_mode IN ('MANUAL', 'AUTOMATIC'));
ALTER TABLE assets ADD COLUMN valuation_effective_date VARCHAR(10);
ALTER TABLE assets ADD COLUMN automatic_increase VARCHAR(512);

CREATE TABLE physical_asset_valuations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    effective_date VARCHAR(10) NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    valuation_mode VARCHAR(16) NOT NULL CHECK (valuation_mode IN ('MANUAL', 'AUTOMATIC')),
    recorded_value VARCHAR(512) NOT NULL,
    useful_life_years INTEGER CHECK (useful_life_years BETWEEN 1 AND 50),
    asset_condition VARCHAR(16),
    CHECK (valuation_mode = 'MANUAL' OR useful_life_years IS NOT NULL)
);
CREATE INDEX idx_physical_valuation_date
    ON physical_asset_valuations(user_id, asset_id, effective_date, id);
CREATE INDEX idx_physical_valuation_asset ON physical_asset_valuations(asset_id);
