-- Keep the new identity/workflow tables private; all access is through
-- the token-validated SECURITY DEFINER RPC.
revoke all on table public.thimar_account_roles from public, anon, authenticated;
revoke all on table public.thimar_role_requests from public, anon, authenticated;
revoke all on table public.thimar_account_relationships from public, anon, authenticated;
revoke all on table public.thimar_student_qr_tokens from public, anon, authenticated;
revoke all on table public.thimar_account_activity from public, anon, authenticated;
revoke all on function public.thimar_log_session_activity() from public, anon, authenticated;
