-- NULL identifies legacy rows. Only a verified holding projection may be updated.
ALTER TABLE real_estate_value_history ADD COLUMN holding_origin VARCHAR(20);
