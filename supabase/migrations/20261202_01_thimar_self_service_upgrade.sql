-- ============================================================================
-- ثمار — ترقية ذاتية إلى معلم أو ولي أمر (إشعار للمسؤول دون اعتماد)
--
-- الترقية تُمنح فورًا لصاحب الحساب، ويصل المسؤول إشعار ببياناته كاملة
-- ويستطيع عرضها من لوحة المسؤول. لا موافقة ولا رفض.
-- ============================================================================

begin;

create or replace function public.thimar_v2_role_upgrade_self(
  p_role text,
  p_full_name text,
  p_username text,
  p_phone text default null,
  p_birth_date date default null,
  p_avatar_url text default null,
  p_note text default null
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_role text := lower(btrim(coalesce(p_role, '')));
  v_name text := btrim(coalesce(p_full_name, ''));
  v_username text := lower(btrim(coalesce(p_username, '')));
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_avatar text := nullif(btrim(coalesce(p_avatar_url, '')), '');
  v_profile public.thimar_profiles;
  v_type text;
begin
  if v_role not in ('teacher', 'guardian') then
    raise exception 'INVALID_ROLE' using errcode = '22023';
  end if;
  if length(v_name) < 3 then
    raise exception 'NAME_REQUIRED' using errcode = '22023';
  end if;
  if v_username !~ '^[a-z0-9][a-z0-9._-]{2,31}$' then
    raise exception 'INVALID_USERNAME' using errcode = '22023';
  end if;
  if public.thimar_v2_has_role(v_role) then
    raise exception 'ROLE_ALREADY_ACTIVE' using errcode = '22023';
  end if;
  if not public.thimar_v2_username_available(v_username) then
    raise exception 'USERNAME_TAKEN' using errcode = '23505';
  end if;

  select * into v_profile from public.thimar_profiles where id = v_uid;
  if v_profile.id is null then
    raise exception 'PROFILE_MISSING' using errcode = 'P0002';
  end if;

  -- الصفة تُمنح فورًا لصاحب الحساب.
  insert into public.thimar_account_roles (profile_id, role, status, granted_by)
  values (v_uid, v_role, 'active', v_uid)
  on conflict (profile_id, role)
  do update set status = 'active', granted_by = v_uid, updated_at = now();

  update public.thimar_profiles
     set display_name = v_name,
         username = v_username,
         phone = coalesce(v_phone, phone),
         birth_date = coalesce(p_birth_date, birth_date),
         avatar_url = coalesce(v_avatar, avatar_url)
   where id = v_uid;

  -- الحساب القديم المرتبط يتبع الصفة الجديدة حتى يتغيّر شريط التنقل.
  v_type := case when v_role = 'teacher' then 'teacher' else 'guardian' end;
  if v_profile.legacy_account_id is not null then
    update public.thimar_accounts
       set type = v_type,
           full_name = v_name,
           phone = coalesce(v_phone, phone)
     where id = v_profile.legacy_account_id
       and type <> 'admin';
  end if;

  -- أي طلب قديم معلّق يُغلق كمعتمد حتى لا يبقى في قائمة المسؤول.
  update public.thimar_role_requests
     set status = 'approved',
         decided_at = now(),
         decision_note = 'ترقية ذاتية — إشعار للمسؤول'
   where profile_id = v_uid and role = v_role and status = 'pending';

  -- إشعار المسؤولين فقط ببيانات المعلم/ولي الأمر.
  insert into public.thimar_account_notifications (profile_id, kind, title, body, payload)
  select a.profile_id,
         'role_upgrade',
         'ترقية حساب إلى ' || case when v_role = 'teacher' then 'معلم' else 'ولي أمر' end,
         v_name || ' (@' || v_username || ')' ||
           coalesce(' — ' || v_phone, '') ||
           ' رقّى حسابه بنفسه. يمكنك عرض بياناته من هنا.',
         jsonb_build_object(
           'profileId', v_uid,
           'role', v_role,
           'username', v_username,
           'fullName', v_name,
           'phone', v_phone,
           'note', nullif(btrim(coalesce(p_note, '')), ''),
           'selfService', true)
    from public.thimar_account_roles a
   where a.role = 'admin' and a.status = 'active';

  perform public.thimar_v2_log('role_approved',
    jsonb_build_object('role', v_role, 'profileId', v_uid, 'selfService', true));

  return jsonb_build_object(
    'ok', true,
    'role', v_role,
    'username', v_username,
    'status', 'approved');
end;
$$;

revoke all on function public.thimar_v2_role_upgrade_self(text, text, text, text, date, text, text) from public, anon;
grant execute on function public.thimar_v2_role_upgrade_self(text, text, text, text, date, text, text) to authenticated, service_role;

commit;
