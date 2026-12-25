-- A null rate or floor uses the type default. Keep the optional useful life as metadata.
ALTER TABLE assets ADD COLUMN depreciation_rate NUMERIC(5,2)
    CHECK (depreciation_rate BETWEEN 0.01 AND 100);
ALTER TABLE assets ADD COLUMN residual_percent NUMERIC(5,2)
    CHECK (residual_percent BETWEEN 0 AND 100);
ALTER TABLE assets ADD COLUMN depreciation_basis VARCHAR(512);

-- V133 required a useful life for every automatic row.
ALTER TABLE physical_asset_valuations DROP CONSTRAINT physical_asset_valuations_check;
ALTER TABLE physical_asset_valuations ADD COLUMN depreciation_rate NUMERIC(5,2)
    CHECK (depreciation_rate BETWEEN 0.01 AND 100);
ALTER TABLE physical_asset_valuations ADD COLUMN residual_percent NUMERIC(5,2)
    CHECK (residual_percent BETWEEN 0 AND 100);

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
