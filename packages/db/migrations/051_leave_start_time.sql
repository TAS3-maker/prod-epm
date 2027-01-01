-- Optional clock start time for half-day and short leave, so the request can show a from–to window.
ALTER TABLE leave_requests ADD COLUMN IF NOT EXISTS start_time time;
