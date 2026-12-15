-- ============================================================================
-- ثمار — تقوية أمنية (2026-12-15)
--   * حساب زمن الإجابة على الخادم في Arena بدل الوثوق بـ elapsedMs من العميل.
--   * اشتقاق اسم اللاعب من الحساب/جلسة الضيف لمنع انتحال الأسماء.
--   * تحديد معدل إنشاء جلسات الضيوف بعنوان IP الخادمي بدل حقل device الحر.
--   * سحب صلاحية استدعاء تنظيف Arena من anon/authenticated.
--   * تقليص thimar_security_status إلى حالة القفل فقط بلا أعداد حساسة.
-- لا يحذف أي بيانات ولا يغيّر أي عملية قائمة.
-- ============================================================================

begin;

-- 1) تقييد دالة التنظيف للخادم فقط (تُستدعى داخليًا من دوال المالك).
revoke all on function public.thimar_arena_cleanup() from public, anon, authenticated;

-- 2) تقييد thimar_arena_guest: الحد بحسب IP الخادمي.
do $migration$
declare d text;
begin
  select pg_get_functiondef('public.thimar_arena_guest(text,text,jsonb)'::regprocedure) into d;
  if position('public.thimar_client_ip()' in d) = 0 then
    d := replace(d, '''arena-guest:'' || v_device', '''arena-guest:'' || public.thimar_client_ip()');
    if position('public.thimar_client_ip()' in d) = 0 then
      raise exception 'MIGRATION_ABORT: arena_guest rate key marker not found' using errcode = 'P0001';
    end if;
    execute d;
  end if;
end;
$migration$;

-- 3) thimar_arena_api: الوقت والاسم من الخادم.
do $migration$
declare
  d text;
  old_elapsed text := 'v_elapsed := greatest(0, least(coalesce((p_data->>''elapsedMs'')::int, 0), 120000));';
  new_elapsed text := 'v_elapsed := greatest(0, least(coalesce(extract(epoch from (now() - coalesce(v_room.question_started_at, now()))) * 1000, 0)::int, 120000));';
  old_name text := 'v_name text := left(coalesce(nullif(btrim(p_data->>''name''), ''''), ''لاعب''), 40);';
  new_name text := 'v_name text := ''لاعب'';';
  marker text := '  if v_op = '''' then raise exception ''UNKNOWN_OP'' using errcode = ''22023''; end if;';
  inject text := marker || E'\n  select coalesce(\n    (select left(nullif(btrim(a.full_name), ''''), 40) from public.thimar_accounts a where a.id = v_me),\n    (select left(nullif(btrim(g.name), ''''), 40) from public.thimar_arena_guest_sessions g where g.guest_id = v_me),\n    ''لاعب'') into v_name;';
begin
  select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) into d;
  if position(old_elapsed in d) > 0 then
    d := replace(d, old_elapsed, new_elapsed);
  elsif position('coalesce(v_room.question_started_at, now())' in d) = 0 then
    raise exception 'MIGRATION_ABORT: elapsed marker not found' using errcode = 'P0001';
  end if;
  if position(old_name in d) > 0 then
    d := replace(d, old_name, new_name);
  elsif position('into v_name;' in d) = 0 then
    raise exception 'MIGRATION_ABORT: name marker not found' using errcode = 'P0001';
  end if;
  if position('from public.thimar_arena_guest_sessions g where g.guest_id = v_me' in d) = 0 then
    if position(marker in d) = 0 then
      raise exception 'MIGRATION_ABORT: op guard marker not found' using errcode = 'P0001';
    end if;
    d := replace(d, marker, inject);
  end if;
  execute d;
end;
$migration$;

-- 4) thimar_security_status: بلا أعداد حسابات/جلسات/أخطاء.
create or replace function public.thimar_security_status()
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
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
        and g.grantee in ('anon', 'authenticated')), '[]'::jsonb)
  );
$$;

-- 5) توثيق فحوص ما بعد الترحيل.
do $verify$
declare d text;
begin
  select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) into d;
  if position('coalesce(v_room.question_started_at, now())' in d) = 0 then
    raise exception 'VERIFY_FAIL: server-side elapsed not wired' using errcode = 'P0001';
  end if;
  if position('from public.thimar_arena_guest_sessions g where g.guest_id = v_me' in d) = 0 then
    raise exception 'VERIFY_FAIL: server-side name not wired' using errcode = 'P0001';
  end if;
end;
$verify$;

commit;
