ALTER TABLE worker_session
    ADD COLUMN advice_state text NOT NULL DEFAULT 'NONE'
        CHECK (advice_state IN ('NONE', 'NOTIFIED', 'DISMISSED', 'EMAILED', 'RESOLVED')),
    ADD COLUMN advice_time timestamptz(0) DEFAULT NULL,
    ADD COLUMN advice_instance_type varchar(64) DEFAULT NULL;
