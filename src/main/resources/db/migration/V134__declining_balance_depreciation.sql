-- A null rate or floor uses the type default. Keep the optional useful life as metadata.
ALTER TABLE assets ADD COLUMN depreciation_rate NUMERIC(5,2)
    CHECK (depreciation_rate BETWEEN 0.01 AND 100);
ALTER TABLE assets ADD COLUMN residual_percent NUMERIC(5,2)
    CHECK (residual_percent BETWEEN 0 AND 100);
ALTER TABLE assets ADD COLUMN depreciation_basis VARCHAR(512);

-- Remove V133's requirement for useful life on automatic rows. Preserve encrypted values,
-- original IDs (including superseded same-day changes), and the AUTOINCREMENT high water mark.
CREATE TABLE physical_valuations_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    effective_date VARCHAR(10) NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    valuation_mode VARCHAR(16) NOT NULL CHECK (valuation_mode IN ('MANUAL', 'AUTOMATIC')),
    recorded_value VARCHAR(512) NOT NULL,
    useful_life_years INTEGER CHECK (useful_life_years BETWEEN 1 AND 50),
    asset_condition VARCHAR(16),
    depreciation_rate NUMERIC(5,2) CHECK (depreciation_rate BETWEEN 0.01 AND 100),
    residual_percent NUMERIC(5,2) CHECK (residual_percent BETWEEN 0 AND 100)
);
INSERT INTO physical_valuations_new
    (id, user_id, asset_id, effective_date, created_at, valuation_mode, recorded_value,
     useful_life_years, asset_condition)
SELECT id, user_id, asset_id, effective_date, created_at, valuation_mode, recorded_value,
       useful_life_years, asset_condition
FROM physical_asset_valuations;
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE(
    (SELECT seq FROM sqlite_sequence WHERE name = 'physical_asset_valuations'), 0))
WHERE name = 'physical_valuations_new';
DROP TABLE physical_asset_valuations;
ALTER TABLE physical_valuations_new RENAME TO physical_asset_valuations;
CREATE INDEX idx_physical_valuation_date
    ON physical_asset_valuations(user_id, asset_id, effective_date, id);
CREATE INDEX idx_physical_valuation_asset ON physical_asset_valuations(asset_id);

-- Rebuild only dates on which the old automatic formula supplied the item's value.
-- A later manual valuation (even one on the same day) ends the affected interval.
DELETE FROM net_worth
WHERE EXISTS (
    SELECT 1 FROM physical_asset_valuations v
    JOIN assets a ON a.id = v.asset_id AND a.user_id = v.user_id
    WHERE v.user_id = net_worth.user_id AND v.valuation_mode = 'AUTOMATIC'
      AND a.asset_type IN ('VEHICLE', 'ELECTRONICS', 'FURNITURE', 'JEWELRY', 'COLLECTIBLE')
      AND a.acquisition_type <> 'PLANNED'
      AND net_worth.snapshot_date > a.purchase_date
      AND (a.sold_date IS NULL OR net_worth.snapshot_date < a.sold_date)
      AND v.effective_date <= net_worth.snapshot_date
      AND v.id = (
          SELECT latest.id FROM physical_asset_valuations latest
          WHERE latest.user_id = v.user_id AND latest.asset_id = v.asset_id
            AND latest.effective_date <= net_worth.snapshot_date
          ORDER BY latest.effective_date DESC, latest.id DESC LIMIT 1
      )
);
