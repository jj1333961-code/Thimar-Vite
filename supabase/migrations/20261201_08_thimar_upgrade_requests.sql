-- ============================================================================
-- ثمار — نظام الحسابات v2 (المرحلة 8: طلبات الترقية والاعتماد والإشعارات)
--
-- إضافي بالكامل: لا يحذف أي جدول أو صف. يضيف:
--   • اسم مستخدم وتاريخ ميلاد للملف الشخصي (للدخول باسم المستخدم بعد الترقية).
--   • طلبات ترقية إلى معلم/ولي أمر يوافق عليها المسؤول أو يرفضها.
--   • إشعارات داخل التطبيق لكل مستخدم (وصول الطلب للمسؤول ونتيجة القرار).
--   • ملخص نشاط الطالب لولي الأمر/المعلم (هل دخل التطبيق ومتى).
-- ============================================================================

begin;

-- ---------- 1) حقول الملف -----------------------------------------------------

alter table public.thimar_profiles add column if not exists username text;
alter table public.thimar_profiles add column if not exists birth_date date;

create unique index if not exists thimar_profiles_username_key
  on public.thimar_profiles (lower(username))
  where username is not null;

-- أنواع أحداث النشاط الجديدة (القيود القديمة تبقى كما هي).
alter table public.thimar_account_activity
  drop constraint if exists thimar_account_activity_kind_check;
alter table public.thimar_account_activity
  add constraint thimar_account_activity_kind_check check (kind in (
    'login', 'logout', 'device_added', 'role_added', 'student_created',
    'student_updated', 'relationship_linked', 'relationship_revoked',
    'student_transferred', 'qr_issued', 'qr_revoked', 'progress_recorded',
    'invitation_created', 'invitation_accepted', 'legacy_linked',
    'role_requested', 'role_approved', 'role_rejected', 'username_login'));

-- ---------- 2) طلبات الترقية --------------------------------------------------

create table if not exists public.thimar_role_requests (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid not null references public.thimar_profiles(id) on delete cascade,
  role          text not null check (role in ('teacher', 'guardian')),
  full_name     text not null,
  username      text not null check (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  phone         text,
  birth_date    date,
  note          text,
  status        text not null default 'pending'
                check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by    uuid references public.thimar_profiles(id) on delete set null,
  decided_at    timestamptz,
  decision_note text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create unique index if not exists thimar_role_requests_pending_key
  on public.thimar_role_requests (profile_id, role)
  where status = 'pending';
create index if not exists thimar_role_requests_status_idx
  on public.thimar_role_requests (status, created_at desc);

drop trigger if exists thimar_role_requests_touch on public.thimar_role_requests;
create trigger thimar_role_requests_touch
  before update on public.thimar_role_requests
  for each row execute function public.thimar_v2_touch_updated_at();

-- ---------- 3) إشعارات v2 ------------------------------------------------------

create table if not exists public.thimar_account_notifications (
  id         uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.thimar_profiles(id) on delete cascade,
  kind       text not null default 'system',
  title      text not null,
  body       text,
  payload    jsonb not null default '{}'::jsonb,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists thimar_account_notifications_profile_idx
  on public.thimar_account_notifications (profile_id, created_at desc);

alter table public.thimar_role_requests enable row level security;
alter table public.thimar_account_notifications enable row level security;

revoke all on table public.thimar_role_requests from anon, authenticated;
revoke all on table public.thimar_account_notifications from anon, authenticated;
grant select on public.thimar_role_requests to authenticated;
grant select on public.thimar_account_notifications to authenticated;

drop policy if exists thimar_role_requests_read on public.thimar_role_requests;
create policy thimar_role_requests_read on public.thimar_role_requests
  for select to authenticated
  using (profile_id = public.thimar_v2_uid() or public.thimar_v2_has_role('admin'));

drop policy if exists thimar_account_notifications_read on public.thimar_account_notifications;
create policy thimar_account_notifications_read on public.thimar_account_notifications
  for select to authenticated
  using (profile_id = public.thimar_v2_uid());

-- ---------- 4) توفر اسم المستخدم ----------------------------------------------

create or replace function public.thimar_v2_username_available(p_username text)
returns boolean language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_uid();
  v_name text := lower(btrim(coalesce(p_username, '')));
begin
  if v_name !~ '^[a-z0-9][a-z0-9._-]{2,31}$' then return false; end if;
  if exists (select 1 from public.thimar_students where lower(username) = v_name) then
    return false;
  end if;
  return not exists (
    select 1 from public.thimar_profiles
     where lower(username) = v_name and id is distinct from v_uid
  );
end;
$$;

-- ---------- 5) طلب ترقية -------------------------------------------------------

create or replace function public.thimar_v2_role_request(
  p_role text,
  p_full_name text,
  p_username text,
  p_phone text default null,
  p_birth_date date default null,
  p_note text default null
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_role text := lower(btrim(coalesce(p_role, '')));
  v_name text := btrim(coalesce(p_full_name, ''));
  v_username text := lower(btrim(coalesce(p_username, '')));
  v_row public.thimar_role_requests;
  v_profile public.thimar_profiles;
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
  if not public.thimar_v2_username_available(v_username) then
    raise exception 'USERNAME_TAKEN' using errcode = '23505';
  end if;
  if public.thimar_v2_has_role(v_role) then
    raise exception 'ROLE_ALREADY_ACTIVE' using errcode = '22023';
  end if;

  select * into v_profile from public.thimar_profiles where id = v_uid;

  insert into public.thimar_role_requests as r
    (profile_id, role, full_name, username, phone, birth_date, note)
  values
    (v_uid, v_role, v_name, v_username,
     coalesce(nullif(btrim(coalesce(p_phone, '')), ''), v_profile.phone),
     p_birth_date, nullif(btrim(coalesce(p_note, '')), ''))
  on conflict (profile_id, role) where status = 'pending'
  do update set full_name = excluded.full_name,
                username = excluded.username,
                phone = excluded.phone,
                birth_date = excluded.birth_date,
                note = excluded.note,
                created_at = now(),
                updated_at = now()
  returning * into v_row;

  -- إشعار كل المسؤولين بوصول الطلب.
  insert into public.thimar_account_notifications (profile_id, kind, title, body, payload)
  select a.profile_id,
         'role_request',
         'طلب ترقية جديد',
         v_name || ' (@' || v_username || ') يطلب الترقية إلى ' ||
           case when v_role = 'teacher' then 'معلم' else 'ولي أمر' end,
         jsonb_build_object('requestId', v_row.id, 'role', v_role, 'profileId', v_uid)
    from public.thimar_account_roles a
   where a.role = 'admin' and a.status = 'active';

  perform public.thimar_v2_log('role_requested',
    jsonb_build_object('role', v_role, 'requestId', v_row.id));

  return jsonb_build_object(
    'id', v_row.id, 'role', v_row.role, 'fullName', v_row.full_name,
    'username', v_row.username, 'status', v_row.status,
    'createdAt', v_row.created_at);
end;
$$;

create or replace function public.thimar_v2_my_role_requests()
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'role', r.role, 'fullName', r.full_name,
           'username', r.username, 'phone', r.phone, 'birthDate', r.birth_date,
           'status', r.status, 'decisionNote', r.decision_note,
           'createdAt', r.created_at, 'decidedAt', r.decided_at)
         order by r.created_at desc), '[]'::jsonb)
    from public.thimar_role_requests r
   where r.profile_id = public.thimar_v2_require_uid();
$$;

-- ---------- 6) لوحة المسؤول ---------------------------------------------------

create or replace function public.thimar_v2_role_requests_admin(p_status text default 'pending')
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_status text := nullif(btrim(coalesce(p_status, '')), '');
begin
  if not public.thimar_v2_has_role('admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id, 'role', r.role, 'fullName', r.full_name,
             'username', r.username, 'phone', r.phone, 'birthDate', r.birth_date,
             'note', r.note, 'status', r.status,
             'decisionNote', r.decision_note,
             'createdAt', r.created_at, 'decidedAt', r.decided_at,
             'profile', jsonb_build_object(
               'id', p.id, 'displayName', p.display_name, 'email', p.email,
               'avatarUrl', p.avatar_url, 'phone', p.phone,
               'birthDate', p.birth_date, 'status', p.status,
               'createdAt', p.created_at, 'lastSeenAt', p.last_seen_at,
               'username', p.username))
           order by r.created_at desc)
      from public.thimar_role_requests r
      join public.thimar_profiles p on p.id = r.profile_id
     where v_status is null or r.status = v_status
  ), '[]'::jsonb);
end;
$$;

create or replace function public.thimar_v2_role_request_decide(
  p_id uuid,
  p_approve boolean,
  p_note text default null
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_row public.thimar_role_requests;
  v_profile public.thimar_profiles;
  v_type text;
begin
  if not public.thimar_v2_has_role('admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_row from public.thimar_role_requests where id = p_id for update;
  if v_row.id is null then
    raise exception 'REQUEST_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'REQUEST_ALREADY_DECIDED' using errcode = '22023';
  end if;

  select * into v_profile from public.thimar_profiles where id = v_row.profile_id;
  if v_profile.id is null then
    raise exception 'PROFILE_MISSING' using errcode = 'P0002';
  end if;

  if p_approve then
    if exists (
      select 1 from public.thimar_students where lower(username) = lower(v_row.username)
    ) or exists (
      select 1 from public.thimar_profiles
       where lower(username) = lower(v_row.username) and id <> v_row.profile_id
    ) then
      raise exception 'USERNAME_TAKEN' using errcode = '23505';
    end if;

    insert into public.thimar_account_roles (profile_id, role, status, granted_by)
    values (v_row.profile_id, v_row.role, 'active', v_uid)
    on conflict (profile_id, role)
    do update set status = 'active', granted_by = v_uid, updated_at = now();

    update public.thimar_profiles
       set display_name = v_row.full_name,
           username = v_row.username,
           phone = coalesce(v_row.phone, phone),
           birth_date = coalesce(v_row.birth_date, birth_date)
     where id = v_row.profile_id;

    -- الحساب القديم المرتبط يتبع الصفة الجديدة حتى يتغيّر شريط التنقل
    -- (المهمات والتسميع للمعلم، ومتابعة الأبناء لولي الأمر) دون حذف أي بيانات.
    v_type := case
      when v_row.role = 'teacher' then 'teacher'
      when v_row.role = 'guardian' then 'guardian'
      else 'student'
    end;
    if v_profile.legacy_account_id is not null then
      update public.thimar_accounts
         set type = v_type,
             full_name = v_row.full_name,
             phone = coalesce(v_row.phone, phone),
             email = coalesce(nullif(email, ''), v_profile.email)
       where id = v_profile.legacy_account_id
         and type <> 'admin';
    end if;
  end if;

  update public.thimar_role_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = v_uid,
         decided_at = now(),
         decision_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = v_row.id
  returning * into v_row;

  insert into public.thimar_account_notifications (profile_id, kind, title, body, payload)
  values (
    v_row.profile_id,
    'role_decision',
    case when p_approve then 'تمت الموافقة على ترقية حسابك'
         else 'تم رفض طلب الترقية' end,
    case when p_approve
      then 'أصبح حسابك ' || case when v_row.role = 'teacher' then 'معلمًا' else 'ولي أمر' end ||
           '، وأُضيفت أدوات المتابعة إلى شريط التطبيق. اسم المستخدم: @' || v_row.username
      else coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'راجع بياناتك ثم أعد إرسال الطلب.')
    end,
    jsonb_build_object('requestId', v_row.id, 'role', v_row.role,
                       'approved', p_approve));

  perform public.thimar_v2_log(
    case when p_approve then 'role_approved' else 'role_rejected' end,
    jsonb_build_object('role', v_row.role, 'requestId', v_row.id,
                       'profileId', v_row.profile_id));

  return jsonb_build_object('ok', true, 'status', v_row.status);
end;
$$;

-- ---------- 7) الإشعارات -------------------------------------------------------

create or replace function public.thimar_v2_notifications_list(p_limit integer default 50)
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body,
           'payload', n.payload, 'read', n.read_at is not null,
           'createdAt', n.created_at)
         order by n.created_at desc), '[]'::jsonb)
    from (
      select * from public.thimar_account_notifications
       where profile_id = public.thimar_v2_require_uid()
       order by created_at desc
       limit greatest(1, least(coalesce(p_limit, 50), 200))
    ) n;
$$;

create or replace function public.thimar_v2_notification_read(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
begin
  update public.thimar_account_notifications
     set read_at = coalesce(read_at, now())
   where id = p_id and profile_id = v_uid;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------- 8) نشاط الطالب لولي الأمر/المعلم ----------------------------------

create or replace function public.thimar_v2_student_activity(p_student uuid)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_auth uuid;
  v_result jsonb;
begin
  if not (public.thimar_v2_can_view_student(p_student) or public.thimar_v2_is_student_self(p_student)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select auth_user_id into v_auth
    from public.thimar_student_credentials where student_id = p_student;

  if v_auth is null then
    return jsonb_build_object(
      'hasLogin', false, 'status', 'never_logged_in',
      'lastLoginAt', null, 'lastSeenAt', null, 'loginCount', 0,
      'lastProgressAt', (select last_progress_at from public.thimar_students where id = p_student));
  end if;

  select jsonb_build_object(
           'hasLogin', true,
           'status', public.thimar_v2_account_status(v_auth, 30),
           'lastLoginAt', (select max(created_at) from public.thimar_account_activity
                            where profile_id = v_auth and kind = 'login'),
           'lastSeenAt', p.last_seen_at,
           'lastActiveAt', p.last_active_at,
           'loginCount', (select count(*) from public.thimar_account_activity
                           where profile_id = v_auth and kind = 'login'),
           'lastProgressAt', (select last_progress_at from public.thimar_students where id = p_student))
    into v_result
    from public.thimar_profiles p
   where p.id = v_auth;

  return coalesce(v_result, jsonb_build_object('hasLogin', false, 'status', 'never_logged_in'));
end;
$$;

-- ---------- 9) اسم مستخدم الملف (بعد تعيين كلمة المرور في العامل) -------------

create or replace function public.thimar_v2_profile_username_set(p_username text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_username text := lower(btrim(coalesce(p_username, '')));
begin
  if v_username !~ '^[a-z0-9][a-z0-9._-]{2,31}$' then
    raise exception 'INVALID_USERNAME' using errcode = '22023';
  end if;
  if not public.thimar_v2_username_available(v_username) then
    raise exception 'USERNAME_TAKEN' using errcode = '23505';
  end if;
  update public.thimar_profiles set username = v_username where id = v_uid;
  perform public.thimar_v2_log('username_login', jsonb_build_object('username', v_username));
  return jsonb_build_object('ok', true, 'username', v_username);
end;
$$;

-- ---------- 10) التمهيد: حقول الملف الجديدة -----------------------------------

create or replace function public.thimar_v2_bootstrap()
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_profile public.thimar_profiles;
  v_roles jsonb;
  v_students jsonb;
  v_teacher_count integer := 0;
begin
  select * into v_profile from public.thimar_profiles where id = v_uid;
  if v_profile.id is null then
    raise exception 'PROFILE_MISSING' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('role', r.role, 'status', r.status)), '[]'::jsonb)
    into v_roles
    from public.thimar_account_roles r
   where r.profile_id = v_uid;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'fullName', s.full_name, 'username', s.username,
           'photoUrl', s.photo_url, 'level', s.level,
           'currentSurah', s.current_surah, 'currentJuz', s.current_juz,
           'tuhfaEnabled', s.tuhfa_enabled, 'tuhfaVerse', s.tuhfa_verse,
           'paragraph', s.paragraph, 'memorizedAmount', s.memorized_amount,
           'birthDate', s.birth_date, 'contact', s.contact,
           'startedAt', s.started_at, 'lastProgressAt', s.last_progress_at,
           'owner', (s.owner_profile_id = v_uid)
         ) order by s.full_name), '[]'::jsonb)
    into v_students
    from public.thimar_students s
   where public.thimar_v2_can_view_student(s.id);

  select count(*) into v_teacher_count
    from public.thimar_account_relationships r
   where r.profile_id = v_uid and r.role = 'teacher' and r.status = 'active';

  return jsonb_build_object(
    'profile', jsonb_build_object(
      'id', v_profile.id,
      'displayName', v_profile.display_name,
      'email', v_profile.email,
      'avatarUrl', v_profile.avatar_url,
      'locale', v_profile.locale,
      'phone', v_profile.phone,
      'username', v_profile.username,
      'birthDate', v_profile.birth_date,
      'legacyAccountId', v_profile.legacy_account_id,
      'status', public.thimar_v2_account_status(v_uid, 30),
      'lastSeenAt', v_profile.last_seen_at,
      'createdAt', v_profile.created_at
    ),
    'roles', v_roles,
    'students', v_students,
    'teacherStudentCount', v_teacher_count
  );
end;
$$;

-- ---------- 11) الصلاحيات على الدوال الجديدة ----------------------------------

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (
         'thimar_v2_username_available', 'thimar_v2_role_request',
         'thimar_v2_my_role_requests', 'thimar_v2_role_requests_admin',
         'thimar_v2_role_request_decide', 'thimar_v2_notifications_list',
         'thimar_v2_notification_read', 'thimar_v2_student_activity',
         'thimar_v2_profile_username_set')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

-- المسؤول الحالي (حساب إداري قديم مرتبط بملف) يحصل على صفة admin حتى يستطيع
-- اعتماد الطلبات. لا يُنشأ أي حساب جديد ولا يُحذف أي شيء.
insert into public.thimar_account_roles (profile_id, role, status, granted_by)
select p.id, 'admin', 'active', p.id
  from public.thimar_profiles p
  join public.thimar_accounts a on a.id = p.legacy_account_id
 where a.type = 'admin'
on conflict (profile_id, role) do nothing;

commit;
