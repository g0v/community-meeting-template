-- Preserve deadlines already assigned on first admission.
UPDATE rooms
SET started_at = created_at,
    expires_at = min(expires_at, created_at + max_duration_seconds * 1000)
WHERE status = 'open' AND started_at IS NULL AND max_duration_seconds > 0;
