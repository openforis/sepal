DELETE FROM budget_update_request WHERE message IS NULL;

ALTER TABLE budget_update_request
    DROP COLUMN closed_by,
    ALTER COLUMN message SET NOT NULL,
    ALTER COLUMN requested_monthly_instance SET NOT NULL,
    ALTER COLUMN requested_monthly_storage SET NOT NULL,
    ALTER COLUMN requested_storage_quota SET NOT NULL;
