ALTER TABLE instance_usage_hourly
    DROP COLUMN cores_hist,
    DROP COLUMN ram_hist,
    DROP COLUMN gpu_hist,
    DROP COLUMN active_minutes,
    DROP COLUMN gpu_active_minutes;
