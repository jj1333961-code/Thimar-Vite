-- ============================================================================
-- تراجع عن ترحيل التقوية 20261215_01 (استرجاع الدوال والصلاحيات السابقة).
-- لا يحذف أي بيانات. يُستخدم فقط إذا تسبب الترحيل في مشكلة إنتاجية.
-- ============================================================================
begin;

do $rollback$
declare
  d text;
  old_elapsed text := 'v_elapsed := greatest(0, least(coalesce((p_data->>''elapsedMs'')::int, 0), 120000));';
  new_elapsed text := 'v_elapsed := greatest(0, least(coalesce(extract(epoch from (now() - coalesce(v_room.question_started_at, now()))) * 1000, 0)::int, 120000));';
  old_name text := 'v_name text := left(coalesce(nullif(btrim(p_data->>''name''), ''''), ''لاعب''), 40);';
  new_name text := 'v_name text := ''لاعب'';';
  injected text := E'\n  select coalesce(\n    (select left(nullif(btrim(a.full_name), ''''), 40) from public.thimar_accounts a where a.id = v_me),\n    (select left(nullif(btrim(g.name), ''''), 40) from public.thimar_arena_guest_sessions g where g.guest_id = v_me),\n    ''لاعب'') into v_name;';
begin
  select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) into d;
  d := replace(d, new_elapsed, old_elapsed);
  d := replace(d, new_name, old_name);
  d := replace(d, injected, '');
  execute d;
end;
$rollback$;

do $rollback$
declare
  d text;
begin
  select pg_get_functiondef('public.thimar_arena_guest(text,text,jsonb)'::regprocedure) into d;
  d := replace(d, '''arena-guest:'' || public.thimar_client_ip()', '''arena-guest:'' || v_device');
  execute d;
end;
$rollback$;

grant execute on function public.thimar_arena_cleanup() to public, anon, authenticated;

create or replace function public.thimar_security_status()
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $function$
  select jsonb_build_object(
    'lockedAt', '2026-11-27',
    'apiOnly', true,
    'openPolicies', coalesce((
      select jsonb_agg(p.tablename || '.' || p.policyname)
      from pg_policies p
      where p.schemaname = 'public' and p.tablename like 'thimar%'
        and coalesce(p.qual, '') = 'true' and p.cmd in ('ALL', 'SELECT')), '[]'::jsonb),
    'tablesWithAnonGrants', coalesce((
      select jsonb_agg(g.table_name)
      from information_schema.role_table_grants g
      where g.table_schema = 'public' and g.table_name like 'thimar%'
        and g.grantee in ('anon', 'authenticated')), '[]'::jsonb),
    'passwordAlgo', coalesce((
      select jsonb_object_agg(algo, n) from (
        select coalesce(password_algo, 'sha256') as algo, count(*)::int as n
        from public.thimar_accounts group by 1) x), '{}'::jsonb),
    'accounts', (select count(*)::int from public.thimar_accounts),
    'liveSessions', (select count(*)::int from public.thimar_api_sessions where revoked_at is null and expires_at > now()),
    'pendingPasswordResets', (select count(*)::int from public.thimar_password_resets where status = 'pending'),
    'recentErrors', (select count(*)::int from public.thimar_client_errors where created_at > now() - interval '24 hours'),
    'openMediaUploads', (
      select count(*)::int from pg_policies
      where schemaname = 'storage' and tablename = 'objects' and cmd = 'INSERT')
  );
$function$;

commit;
