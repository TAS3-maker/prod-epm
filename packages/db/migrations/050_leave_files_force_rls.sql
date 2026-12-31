-- 049 enabled RLS and added the policy but missed FORCE ROW LEVEL SECURITY, which the tenant-isolation guard requires.
ALTER TABLE leave_request_files FORCE ROW LEVEL SECURITY;
