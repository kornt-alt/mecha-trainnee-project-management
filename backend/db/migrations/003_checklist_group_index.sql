-- Indexes checklist group lookups; exactly one DDL statement.
ALTER TABLE task_checklist_items ADD KEY idx_checklist_items_group (group_id);
