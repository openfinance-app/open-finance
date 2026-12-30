-- The debit owns the execution terms. Old trades retain their original two postings.
ALTER TABLE transactions ADD COLUMN transfer_unit_rate VARCHAR(512);
ALTER TABLE transactions ADD COLUMN transfer_fee VARCHAR(512);
ALTER TABLE transactions ADD COLUMN transfer_rate_source VARCHAR(30);

ALTER TABLE transactions_archive ADD COLUMN transfer_unit_rate VARCHAR(512);
ALTER TABLE transactions_archive ADD COLUMN transfer_fee VARCHAR(512);
ALTER TABLE transactions_archive ADD COLUMN transfer_rate_source VARCHAR(30);
