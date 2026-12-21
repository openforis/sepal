-- A closed row without a message and requested limits is a budget change made without a request.
ALTER TABLE budget_update_request
    ADD COLUMN closed_by citext,
    ALTER COLUMN message DROP NOT NULL,
    ALTER COLUMN requested_monthly_instance DROP NOT NULL,
    ALTER COLUMN requested_monthly_storage DROP NOT NULL,
    ALTER COLUMN requested_storage_quota DROP NOT NULL;
