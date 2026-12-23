-- Persist the exact presentation color selected for a managed company holiday.
ALTER TABLE company_holidays ADD COLUMN color CHAR(7) NULL AFTER description;
