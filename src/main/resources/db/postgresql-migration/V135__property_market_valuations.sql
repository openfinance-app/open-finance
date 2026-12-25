-- NULL keeps existing appraisals and signed improvements unchanged. An automatic
-- period stores its encrypted quarterly observations for offline reconstruction.
ALTER TABLE real_estate_value_history ADD COLUMN market_index TEXT;
