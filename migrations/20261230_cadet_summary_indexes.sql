-- Run as individual statements outside a transaction on existing installations.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_points_cadet_lower ON points (LOWER(cadet_name));
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_attendance_cadet_lower ON attendance (LOWER(cadet_name));
