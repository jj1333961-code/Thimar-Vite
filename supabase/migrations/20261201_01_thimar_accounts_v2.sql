-- ============================================================================
-- ثمار — نظام الحسابات v2 (المرحلة 1: البنية + الصلاحيات)
--
-- إضافي بالكامل: لا يحذف ولا يعدّل أي جدول قائم، ولا يلمس thimar_accounts.
-- الهوية تأتي من Supabase Auth (auth.uid()) لا من p_token ولا من user_metadata.
--
-- الأسماء الجديدة مسبوقة بـthimar_ لتجنّب التصادم مع الجداول القديمة
-- (profiles/students/admins الموجودة في نفس المشروع من تطبيق سابق).
--
-- خريطة الأسماء المطلوبة -> المنفّذة:
--   profiles              -> public.thimar_profiles
--   account_roles         -> public.thimar_account_roles
--   student_profiles      -> public.thimar_students
--   student_credentials   -> public.thimar_student_credentials
--   account_relationships -> public.thimar_account_relationships
--   account_devices       -> public.thimar_account_devices
--   account_activity      -> public.thimar_account_activity
--   student_qr_tokens     -> public.thimar_student_qr_tokens
--   account_invitations   -> public.thimar_account_invitations
--   student_progress      -> public.thimar_student_progress
-- ============================================================================

-- ---------- 0) أدوات مساعدة -------------------------------------------------

create or replace function public.thimar_v2_uid()
returns uuid language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub'
  )::uuid
$$;

comment on function public.thimar_v2_uid() is
  'هوية المستخدم من JWT الخاص بـSupabase Auth. لا تُقرأ الصلاحيات من user_metadata.';

create or replace function public.thimar_v2_touch_updated_at()
returns trigger language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------- 1) الملف الشخصي ---------------------------------------------------

create table if not exists public.thimar_profiles (
  id                uuid primary key references auth.users(id) on delete cascade,
  display_name      text not null default '',
  avatar_url        text,
  locale            text not null default 'ar',
  phone             text,
  email             text,
  status            text not null default 'active'
                    check (status in ('active', 'suspended')),
  legacy_account_id text unique references public.thimar_accounts(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  last_seen_at      timestamptz,
  last_active_at    timestamptz
);

comment on column public.thimar_profiles.legacy_account_id is
  'ربط اختياري بحساب Thimar القديم بعد إثبات كلمة المرور — لا يُملأ تلقائيًا بالبريد.';

create index if not exists thimar_profiles_legacy_idx
  on public.thimar_profiles (legacy_account_id) where legacy_account_id is not null;

drop trigger if exists thimar_profiles_touch on public.thimar_profiles;
create trigger thimar_profiles_touch
  before update on public.thimar_profiles
  for each row execute function public.thimar_v2_touch_updated_at();

-- ---------- 2) الصفات ---------------------------------------------------------

create table if not exists public.thimar_account_roles (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.thimar_profiles(id) on delete cascade,
  role        text not null check (role in ('student', 'guardian', 'teacher', 'admin')),
  status      text not null default 'active'
              check (status in ('active', 'pending', 'suspended')),
  granted_by  uuid references public.thimar_profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (profile_id, role)
);

create index if not exists thimar_account_roles_role_idx
  on public.thimar_account_roles (role, status);

-- ---------- 3) الطلاب ---------------------------------------------------------

create table if not exists public.thimar_students (
  id                uuid primary key default gen_random_uuid(),
  owner_profile_id  uuid references public.thimar_profiles(id) on delete set null,
  full_name         text not null,
  photo_url         text,
  username          text not null,
  birth_date        date,
  contact           text,
  current_surah     integer,
  current_juz       integer,
  tuhfa_enabled     boolean not null default false,
  tuhfa_verse       integer,
  paragraph         text,
  memorized_amount  text,
  level             text,
  started_at        date,
  last_progress_at  timestamptz,
  legacy_account_id text unique references public.thimar_accounts(id) on delete set null,
  created_by        uuid references public.thimar_profiles(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint thimar_students_username_format
    check (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  constraint thimar_students_surah_range
    check (current_surah is null or current_surah between 1 and 114),
  constraint thimar_students_juz_range
    check (current_juz is null or current_juz between 1 and 30)
);

create unique index if not exists thimar_students_username_key
  on public.thimar_students (lower(username));
create index if not exists thimar_students_owner_idx
  on public.thimar_students (owner_profile_id);
create index if not exists thimar_students_name_idx
  on public.thimar_students (lower(full_name));

drop trigger if exists thimar_students_touch on public.thimar_students;
create trigger thimar_students_touch
  before update on public.thimar_students
  for each row execute function public.thimar_v2_touch_updated_at();

-- بيانات دخول الطالب المستقلة: لا كلمة مرور هنا إطلاقًا.
-- كلمة المرور تُدار بواسطة Supabase Auth (GoTrue) في auth.users.
create table if not exists public.thimar_student_credentials (
  student_id   uuid primary key references public.thimar_students(id) on delete cascade,
  auth_user_id uuid not null unique references auth.users(id) on delete cascade,
  username     text not null,
  created_at   timestamptz not null default now(),
  last_login_at timestamptz
);

create unique index if not exists thimar_student_credentials_username_key
  on public.thimar_student_credentials (lower(username));

-- ---------- 4) العلاقات -------------------------------------------------------

create table if not exists public.thimar_account_relationships (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references public.thimar_students(id) on delete cascade,
  profile_id  uuid not null references public.thimar_profiles(id) on delete cascade,
  role        text not null check (role in ('guardian', 'teacher')),
  status      text not null default 'active'
              check (status in ('invited', 'active', 'revoked')),
  permissions jsonb not null default '{"view_progress": true, "edit_progress": false}'::jsonb,
  invited_by  uuid references public.thimar_profiles(id) on delete set null,
  granted_by  uuid references public.thimar_profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  accepted_at timestamptz,
  revoked_at  timestamptz,
  revoked_by  uuid references public.thimar_profiles(id) on delete set null
);

-- علاقة نشطة واحدة لكل (طالب، حساب، صفة)؛ السجل التاريخي يبقى بعد الإلغاء.
create unique index if not exists thimar_relationships_active_key
  on public.thimar_account_relationships (student_id, profile_id, role)
  where status = 'active';
create index if not exists thimar_relationships_profile_idx
  on public.thimar_account_relationships (profile_id, status);
create index if not exists thimar_relationships_student_idx
  on public.thimar_account_relationships (student_id, status);

-- ---------- 5) الأجهزة والنشاط ------------------------------------------------

create table if not exists public.thimar_account_devices (
  id           uuid primary key default gen_random_uuid(),
  profile_id   uuid not null references public.thimar_profiles(id) on delete cascade,
  device_id    text not null,
  platform     text not null default 'web',
  label        text,
  last_seen_at timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz,
  unique (profile_id, device_id)
);

create table if not exists public.thimar_account_activity (
  id         bigserial primary key,
  profile_id uuid not null references public.thimar_profiles(id) on delete cascade,
  kind       text not null check (kind in (
               'login', 'logout', 'device_added', 'role_added', 'student_created',
               'student_updated', 'relationship_linked', 'relationship_revoked',
               'student_transferred', 'qr_issued', 'qr_revoked', 'progress_recorded',
               'invitation_created', 'invitation_accepted', 'legacy_linked')),
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists thimar_activity_profile_idx
  on public.thimar_account_activity (profile_id, created_at desc);
create index if not exists thimar_activity_kind_idx
  on public.thimar_account_activity (kind, created_at desc);

-- ---------- 6) بطاقات QR ------------------------------------------------------

-- يُخزَّن هاش الرمز فقط. الرمز الخام يُعرض مرة واحدة عند الإصدار.
create table if not exists public.thimar_student_qr_tokens (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references public.thimar_students(id) on delete cascade,
  token_hash     text not null unique,
  visible_fields jsonb not null default '{"name": true, "level": true, "surah": true, "juz": true, "teacher": true}'::jsonb,
  created_by     uuid not null references public.thimar_profiles(id) on delete cascade,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz,
  revoked_at     timestamptz,
  revoked_by     uuid references public.thimar_profiles(id) on delete set null
);

create index if not exists thimar_qr_student_idx
  on public.thimar_student_qr_tokens (student_id) where revoked_at is null;

-- ---------- 7) الدعوات ورموز الربط -------------------------------------------

create table if not exists public.thimar_account_invitations (
  id                uuid primary key default gen_random_uuid(),
  code              text not null unique,
  kind              text not null check (kind in ('teacher_invite', 'guardian_invite', 'student_link')),
  inviter_profile_id uuid not null references public.thimar_profiles(id) on delete cascade,
  student_id        uuid references public.thimar_students(id) on delete cascade,
  target_role       text check (target_role in ('guardian', 'teacher', 'student')),
  status            text not null default 'pending'
                    check (status in ('pending', 'accepted', 'revoked', 'expired')),
  max_uses          integer not null default 1 check (max_uses between 1 and 100),
  uses              integer not null default 0,
  accepted_by       uuid references public.thimar_profiles(id) on delete set null,
  accepted_at       timestamptz,
  expires_at        timestamptz not null default now() + interval '7 days',
  created_at        timestamptz not null default now()
);

create index if not exists thimar_invitations_inviter_idx
  on public.thimar_account_invitations (inviter_profile_id, status);

-- ---------- 8) سجل الحفظ والتسميع ---------------------------------------------

create table if not exists public.thimar_student_progress (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references public.thimar_students(id) on delete cascade,
  kind           text not null default 'memorization'
                 check (kind in ('memorization', 'revision', 'tasmee', 'tuhfa')),
  surah          integer check (surah between 1 and 114),
  ayah_from      integer,
  ayah_to        integer,
  juz            integer check (juz between 1 and 30),
  tuhfa_verse    integer,
  grade          integer,
  notes          text,
  recorded_by    uuid not null references public.thimar_profiles(id) on delete restrict,
  recorded_at    timestamptz not null default now(),
  legacy_ref     text unique,
  created_at     timestamptz not null default now()
);

create index if not exists thimar_student_progress_idx
  on public.thimar_student_progress (student_id, recorded_at desc);

-- ---------- 9) دوال الصلاحيات -------------------------------------------------

create or replace function public.thimar_v2_has_role(p_role text)
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.thimar_account_roles r
     where r.profile_id = public.thimar_v2_uid()
       and r.role = lower(p_role)
       and r.status = 'active'
  );
$$;

create or replace function public.thimar_v2_can_view_student(p_student uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.thimar_students s
     where s.id = p_student
       and (s.owner_profile_id = public.thimar_v2_uid()
            or s.created_by = public.thimar_v2_uid())
  ) or exists (
    select 1 from public.thimar_account_relationships r
     where r.student_id = p_student
       and r.profile_id = public.thimar_v2_uid()
       and r.status = 'active'
  );
$$;

create or replace function public.thimar_v2_can_manage_student(p_student uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.thimar_students s
     where s.id = p_student
       and (s.owner_profile_id = public.thimar_v2_uid()
            or s.created_by = public.thimar_v2_uid())
  ) or exists (
    select 1 from public.thimar_account_relationships r
     where r.student_id = p_student
       and r.profile_id = public.thimar_v2_uid()
       and r.status = 'active'
       and r.role = 'teacher'
       and coalesce((r.permissions->>'edit_progress')::boolean, false)
  );
$$;

create or replace function public.thimar_v2_is_student_self(p_student uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
      from public.thimar_student_credentials c
      join public.thimar_students s on s.id = c.student_id
     where c.student_id = p_student
       and c.auth_user_id = public.thimar_v2_uid()
  ) or exists (
    select 1 from public.thimar_students s
     where s.id = p_student
       and s.owner_profile_id = public.thimar_v2_uid()
  );
$$;

-- حالة الحساب محسوبة بفترة قابلة للضبط، لا تخمينًا.
create or replace function public.thimar_v2_account_status(
  p_profile uuid,
  p_inactive_days integer default 30
) returns text language sql stable security definer
set search_path = public, pg_temp
as $$
  select case
    when p.status = 'suspended' then 'suspended'
    when p.last_seen_at is null then 'never_logged_in'
    when p.last_seen_at < now() - make_interval(days => greatest(coalesce(p_inactive_days, 30), 1))
      then 'inactive'
    else 'active'
  end
  from public.thimar_profiles p
  where p.id = p_profile;
$$;

-- ---------- 10) إنشاء الملف تلقائيًا عند إنشاء مستخدم Auth ---------------------

create or replace function public.thimar_v2_on_auth_user_created()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.thimar_profiles (id, display_name, email, avatar_url, locale)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), nullif(new.raw_user_meta_data->>'name', ''), split_part(coalesce(new.email, ''), '@', 1)),
    new.email,
    new.raw_user_meta_data->>'avatar_url',
    coalesce(nullif(new.raw_user_meta_data->>'locale', ''), 'ar')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists thimar_v2_auth_user_created on auth.users;
create trigger thimar_v2_auth_user_created
  after insert on auth.users
  for each row execute function public.thimar_v2_on_auth_user_created();

-- ---------- 11) RLS -----------------------------------------------------------

alter table public.thimar_profiles enable row level security;
alter table public.thimar_account_roles enable row level security;
alter table public.thimar_students enable row level security;
alter table public.thimar_student_credentials enable row level security;
alter table public.thimar_account_relationships enable row level security;
alter table public.thimar_account_devices enable row level security;
alter table public.thimar_account_activity enable row level security;
alter table public.thimar_student_qr_tokens enable row level security;
alter table public.thimar_account_invitations enable row level security;
alter table public.thimar_student_progress enable row level security;

-- لا وصول مباشر من anon/authenticated للجداول الحساسة؛ الكتابة عبر الدوال فقط.
revoke all on table public.thimar_profiles from anon;
revoke all on table public.thimar_account_roles from anon;
revoke all on table public.thimar_students from anon;
revoke all on table public.thimar_student_credentials from anon, authenticated;
revoke all on table public.thimar_account_relationships from anon;
revoke all on table public.thimar_account_devices from anon;
revoke all on table public.thimar_account_activity from anon;
revoke all on table public.thimar_student_qr_tokens from anon, authenticated;
revoke all on table public.thimar_account_invitations from anon;
revoke all on table public.thimar_student_progress from anon;

grant select on public.thimar_profiles to authenticated;
-- منح على مستوى الأعمدة: لا يمكن تعديل الحالة أو ربط الحساب القديم مباشرةً.
revoke update on public.thimar_profiles from authenticated;
grant update (display_name, avatar_url, locale) on public.thimar_profiles to authenticated;

grant select on public.thimar_account_roles to authenticated;

grant select on public.thimar_students to authenticated;
-- لا يمكن تعديل المالك أو المعرّفات القديمة من PostgREST مباشرةً.
revoke update on public.thimar_students from authenticated;
grant update (full_name, photo_url, birth_date, contact, current_surah, current_juz,
             tuhfa_enabled, tuhfa_verse, paragraph, memorized_amount, level,
             started_at, last_progress_at)
  on public.thimar_students to authenticated;
grant select on public.thimar_account_relationships to authenticated;
grant select on public.thimar_account_devices to authenticated;
grant select on public.thimar_account_activity to authenticated;
grant select on public.thimar_account_invitations to authenticated;
grant select on public.thimar_student_progress to authenticated;
grant all on table public.thimar_student_credentials to service_role;
grant all on table public.thimar_student_qr_tokens to service_role;

-- الملف الشخصي: المستخدم يرى ويعدّل ملفه فقط.
drop policy if exists thimar_profiles_self_select on public.thimar_profiles;
create policy thimar_profiles_self_select on public.thimar_profiles
  for select to authenticated
  using (id = public.thimar_v2_uid());

drop policy if exists thimar_profiles_self_update on public.thimar_profiles;
create policy thimar_profiles_self_update on public.thimar_profiles
  for update to authenticated
  using (id = public.thimar_v2_uid())
  with check (id = public.thimar_v2_uid());

drop policy if exists thimar_roles_self_select on public.thimar_account_roles;
create policy thimar_roles_self_select on public.thimar_account_roles
  for select to authenticated
  using (profile_id = public.thimar_v2_uid());

-- الطلاب: المالك/المنشئ أو علاقة نشطة فقط.
drop policy if exists thimar_students_read on public.thimar_students;
create policy thimar_students_read on public.thimar_students
  for select to authenticated
  using (public.thimar_v2_can_view_student(id) or public.thimar_v2_is_student_self(id));

drop policy if exists thimar_students_update on public.thimar_students;
create policy thimar_students_update on public.thimar_students
  for update to authenticated
  using (public.thimar_v2_can_manage_student(id))
  with check (public.thimar_v2_can_manage_student(id));

drop policy if exists thimar_relationships_read on public.thimar_account_relationships;
create policy thimar_relationships_read on public.thimar_account_relationships
  for select to authenticated
  using (
    profile_id = public.thimar_v2_uid()
    or public.thimar_v2_can_view_student(student_id)
  );

drop policy if exists thimar_devices_self on public.thimar_account_devices;
create policy thimar_devices_self on public.thimar_account_devices
  for select to authenticated
  using (profile_id = public.thimar_v2_uid());

drop policy if exists thimar_activity_self on public.thimar_account_activity;
create policy thimar_activity_self on public.thimar_account_activity
  for select to authenticated
  using (profile_id = public.thimar_v2_uid());

drop policy if exists thimar_invitations_read on public.thimar_account_invitations;
create policy thimar_invitations_read on public.thimar_account_invitations
  for select to authenticated
  using (
    inviter_profile_id = public.thimar_v2_uid()
    or accepted_by = public.thimar_v2_uid()
  );

drop policy if exists thimar_progress_read on public.thimar_student_progress;
create policy thimar_progress_read on public.thimar_student_progress
  for select to authenticated
  using (
    public.thimar_v2_can_view_student(student_id)
    or public.thimar_v2_is_student_self(student_id)
  );

-- لا سياسات INSERT/UPDATE/DELETE على الجداول أعلاه: كل الكتابة عبر دوال
-- SECURITY DEFINER تتحقق من العلاقة والصفة، فلا يمكن تعديل owner_profile_id
-- أو student_id من العميل.
