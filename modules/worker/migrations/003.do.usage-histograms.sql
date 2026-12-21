ALTER TABLE instance_usage_hourly
    ADD COLUMN cores_hist integer[] DEFAULT NULL,
    ADD COLUMN ram_hist integer[] DEFAULT NULL,
    ADD COLUMN gpu_hist integer[] DEFAULT NULL,
    ADD COLUMN active_minutes integer DEFAULT NULL,
    ADD COLUMN gpu_active_minutes integer DEFAULT NULL;
