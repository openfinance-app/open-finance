-- Archive is a list preference. Sales and repayments continue to determine financial balances.
ALTER TABLE assets ADD COLUMN archived_on VARCHAR(10);
ALTER TABLE liabilities ADD COLUMN archived_on VARCHAR(10);
