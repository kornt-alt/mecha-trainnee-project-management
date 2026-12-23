-- Adds nullable checklist grouping without assigning existing items; exactly one DDL statement.
ALTER TABLE task_checklist_items ADD COLUMN group_id INT NULL AFTER task_id;
