-- ============================================================================
-- ثمار — نظام الحسابات v2 (المرحلة 2: واجهة الدوال)
--
-- كل الدوال SECURITY DEFINER بـsearch_path مثبّت، وتشتق الهوية من Supabase
-- Auth (auth.uid()) فقط. لا يقبل أي منها معرّف مالك أو طالب من العميل،
-- ولا يمنح صفة admin إطلاقًا.
--
-- الصلاحيات: execute لـauthenticated فقط، ومسحوبة من anon.
-- ============================================================================

-- ---------- 0) أدوات ---------------------------------------------------------

create or replace function public.thimar_v2_uid()
returns uuid language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub'
  )::uuid
$$;

create or replace function public.thimar_v2_require_uid()
returns uuid language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare v uuid := public.thimar_v2_uid();
begin
  if v is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  return v;
end;
$$;

create or replace function public.thimar_v2_log(p_kind text, p_detail jsonb default '{}'::jsonb)
returns void language sql security definer
set search_path = public, pg_temp
as $$
  insert into public.thimar_account_activity (profile_id, kind, detail)
  values (public.thimar_v2_uid(), p_kind, coalesce(p_detail, '{}'::jsonb));
$$;

create or replace function public.thimar_v2_role_labels(p_type text)
returns text[] language sql immutable
as $$
  select case lower(coalesce(p_type, ''))
    when 'teacher' then array['teacher']
    when 'guardian' then array['guardian']
    when 'student' then array['student']
    else array[]::text[]
  end;
$$;

-- ---------- 1) التمهيد --------------------------------------------------------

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

-- ---------- 2) الملف والصفات --------------------------------------------------

create or replace function public.thimar_v2_profile_update(
  p_display_name text default null,
  p_avatar_url text default null,
  p_locale text default null
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := public.thimar_v2_require_uid();
begin
  update public.thimar_profiles
     set display_name = coalesce(nullif(btrim(p_display_name), ''), display_name),
         avatar_url = coalesce(nullif(p_avatar_url, ''), avatar_url),
         locale = coalesce(nullif(p_locale, ''), locale)
   where id = v_uid;
  return public.thimar_v2_bootstrap();
end;
$$;

-- إضافة صفة فورًا: معلم/ولي أمر/طالب. admin غير مسموح إطلاقًا.
create or replace function public.thimar_v2_add_role(
  p_role text,
  p_username text default null,
  p_full_name text default null
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_role text := lower(btrim(coalesce(p_role, '')));
  v_student public.thimar_students;
  v_username text := lower(btrim(coalesce(p_username, '')));
begin
  if v_role not in ('student', 'guardian', 'teacher') then
    raise exception 'INVALID_ROLE' using errcode = '22023';
  end if;

  insert into public.thimar_account_roles (profile_id, role, status, granted_by)
  values (v_uid, v_role, 'active', v_uid)
  on conflict (profile_id, role) do update set status = 'active', updated_at = now();

  if v_role = 'student' then
    select * into v_student from public.thimar_students
     where owner_profile_id = v_uid order by created_at limit 1;
    if v_student.id is null then
      if v_username = '' then
        v_username := 'u-' || substr(replace(v_uid::text, '-', ''), 1, 10);
      end if;
      insert into public.thimar_students
        (owner_profile_id, full_name, username, created_by, started_at)
      values (
        v_uid,
        coalesce(nullif(btrim(p_full_name), ''), (select display_name from public.thimar_profiles where id = v_uid), 'طالب'),
        v_username, v_uid, current_date)
      returning * into v_student;
    end if;
  end if;

  perform public.thimar_v2_log('role_added', jsonb_build_object('role', v_role));
  return public.thimar_v2_bootstrap();
end;
$$;

-- ---------- 3) الطلاب ---------------------------------------------------------

create or replace function public.thimar_v2_student_upsert(p_data jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_id uuid := nullif(p_data->>'id', '')::uuid;
  v_student public.thimar_students;
  v_username text := lower(btrim(coalesce(p_data->>'username', '')));
  v_name text := btrim(coalesce(p_data->>'fullName', ''));
begin
  if v_id is null then
    if not (public.thimar_v2_has_role('guardian') or public.thimar_v2_has_role('teacher')
            or public.thimar_v2_has_role('student')) then
      raise exception 'ROLE_REQUIRED' using errcode = '42501';
    end if;
    if v_name = '' then raise exception 'NAME_REQUIRED' using errcode = '22023'; end if;
    if v_username !~ '^[a-z0-9][a-z0-9._-]{2,31}$' then
      raise exception 'INVALID_USERNAME' using errcode = '22023';
    end if;
    if exists (select 1 from public.thimar_students where lower(username) = v_username) then
      raise exception 'USERNAME_TAKEN' using errcode = '23505';
    end if;

    insert into public.thimar_students (
      owner_profile_id, full_name, photo_url, username, birth_date, contact,
      current_surah, current_juz, tuhfa_enabled, tuhfa_verse, paragraph,
      memorized_amount, level, started_at, created_by)
    values (
      v_uid, v_name, nullif(p_data->>'photoUrl', ''), v_username,
      nullif(p_data->>'birthDate', '')::date, nullif(p_data->>'contact', ''),
      nullif(p_data->>'currentSurah', '')::int, nullif(p_data->>'currentJuz', '')::int,
      coalesce((p_data->>'tuhfaEnabled')::boolean, false),
      nullif(p_data->>'tuhfaVerse', '')::int, nullif(p_data->>'paragraph', ''),
      nullif(p_data->>'memorizedAmount', ''), nullif(p_data->>'level', ''),
      coalesce(nullif(p_data->>'startedAt', '')::date, current_date), v_uid)
    returning * into v_student;

    -- ربط تلقائي بمنشئه حسب صفته، دون منح وصول لأي حساب آخر.
    if public.thimar_v2_has_role('teacher') then
      insert into public.thimar_account_relationships
        (student_id, profile_id, role, status, granted_by, accepted_at)
      values (v_student.id, v_uid, 'teacher', 'active', v_uid, now())
      on conflict do nothing;
    end if;
    if public.thimar_v2_has_role('guardian') then
      insert into public.thimar_account_relationships
        (student_id, profile_id, role, status, granted_by, accepted_at)
      values (v_student.id, v_uid, 'guardian', 'active', v_uid, now())
      on conflict do nothing;
    end if;

    perform public.thimar_v2_log('student_created', jsonb_build_object('studentId', v_student.id));
  else
    if not public.thimar_v2_can_manage_student(v_id) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;

    update public.thimar_students set
      full_name = coalesce(nullif(v_name, ''), full_name),
      photo_url = coalesce(nullif(p_data->>'photoUrl', ''), photo_url),
      birth_date = coalesce(nullif(p_data->>'birthDate', '')::date, birth_date),
      contact = coalesce(nullif(p_data->>'contact', ''), contact),
      current_surah = coalesce(nullif(p_data->>'currentSurah', '')::int, current_surah),
      current_juz = coalesce(nullif(p_data->>'currentJuz', '')::int, current_juz),
      tuhfa_enabled = coalesce((p_data->>'tuhfaEnabled')::boolean, tuhfa_enabled),
      tuhfa_verse = coalesce(nullif(p_data->>'tuhfaVerse', '')::int, tuhfa_verse),
      paragraph = coalesce(nullif(p_data->>'paragraph', ''), paragraph),
      memorized_amount = coalesce(nullif(p_data->>'memorizedAmount', ''), memorized_amount),
      level = coalesce(nullif(p_data->>'level', ''), level),
      last_progress_at = now()
     where id = v_id
    returning * into v_student;

    perform public.thimar_v2_log('student_updated', jsonb_build_object('studentId', v_id));
  end if;

  return jsonb_build_object('ok', true, 'student', jsonb_build_object(
    'id', v_student.id, 'fullName', v_student.full_name, 'username', v_student.username));
end;
$$;

-- ---------- 4) الدعوات والربط -------------------------------------------------

create or replace function public.thimar_v2_invite_create(
  p_kind text,
  p_student uuid default null,
  p_role text default null
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_kind text := lower(coalesce(p_kind, ''));
  v_role text := lower(coalesce(p_role, ''));
  v_code text := upper(substr(encode(extensions.gen_random_bytes(9), 'hex'), 1, 10));
  v_id uuid;
begin
  if v_kind not in ('teacher_invite', 'guardian_invite', 'student_link') then
    raise exception 'INVALID_KIND' using errcode = '22023';
  end if;
  if v_kind = 'guardian_invite' and not public.thimar_v2_has_role('guardian') then
    raise exception 'ROLE_REQUIRED' using errcode = '42501';
  end if;
  if v_kind = 'teacher_invite' and not public.thimar_v2_has_role('teacher') then
    raise exception 'ROLE_REQUIRED' using errcode = '42501';
  end if;
  if p_student is not null and not public.thimar_v2_can_view_student(p_student) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  insert into public.thimar_account_invitations
    (code, kind, inviter_profile_id, student_id, target_role)
  values (
    v_code, v_kind, v_uid, p_student,
    case when v_role in ('guardian', 'teacher', 'student') then v_role else null end)
  returning id into v_id;

  perform public.thimar_v2_log('invitation_created', jsonb_build_object('invitationId', v_id));
  return jsonb_build_object('code', v_code, 'expiresAt', now() + interval '7 days');
end;
$$;

-- قبول دعوة/رمز ربط: ينشئ علاقة مع الطالب المحدد في الدعوة فقط.
create or replace function public.thimar_v2_invite_accept(p_code text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_inv public.thimar_account_invitations;
  v_role text;
begin
  select * into v_inv from public.thimar_account_invitations
   where upper(code) = upper(btrim(coalesce(p_code, '')))
   for update;
  if v_inv.id is null then raise exception 'CODE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_inv.status <> 'pending' then raise exception 'CODE_USED' using errcode = '22023'; end if;
  if v_inv.expires_at < now() then raise exception 'CODE_EXPIRED' using errcode = '22023'; end if;
  if v_inv.inviter_profile_id = v_uid then raise exception 'OWN_INVITE' using errcode = '22023'; end if;

  v_role := coalesce(v_inv.target_role, case when v_inv.kind = 'teacher_invite' then 'teacher' else 'guardian' end);
  if v_role not in ('guardian', 'teacher') then
    raise exception 'INVALID_ROLE' using errcode = '22023';
  end if;
  if v_inv.student_id is null then
    raise exception 'STUDENT_REQUIRED' using errcode = '22023';
  end if;

  insert into public.thimar_account_roles (profile_id, role, status, granted_by)
  values (v_uid, v_role, 'active', v_inv.inviter_profile_id)
  on conflict (profile_id, role) do update set status = 'active';

  insert into public.thimar_account_relationships
    (student_id, profile_id, role, status, invited_by, granted_by, accepted_at)
  values (v_inv.student_id, v_uid, v_role, 'active', v_inv.inviter_profile_id, v_inv.inviter_profile_id, now())
  on conflict (student_id, profile_id, role) where status = 'active' do nothing;

  update public.thimar_account_invitations
     set status = case when uses + 1 >= max_uses then 'accepted' else 'pending' end,
         uses = uses + 1, accepted_by = v_uid, accepted_at = now()
   where id = v_inv.id;

  perform public.thimar_v2_log('invitation_accepted', jsonb_build_object('invitationId', v_inv.id));
  return public.thimar_v2_bootstrap();
end;
$$;

-- ربط مباشر بالاسم: يُنشأ كـ"invited" حتى يوافق الطرف المخوّل.
create or replace function public.thimar_v2_link_by_username(
  p_student uuid,
  p_username text,
  p_role text default 'teacher'
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_role text := lower(coalesce(p_role, 'teacher'));
  v_target uuid;
begin
  if not public.thimar_v2_can_view_student(p_student) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_role not in ('guardian', 'teacher') then
    raise exception 'INVALID_ROLE' using errcode = '22023';
  end if;

  select p.id into v_target
    from public.thimar_profiles p
    join public.thimar_account_roles r on r.profile_id = p.id and r.role = v_role
   where lower(coalesce(p.email, '')) = lower(btrim(coalesce(p_username, '')))
      or lower(coalesce(p.display_name, '')) = lower(btrim(coalesce(p_username, '')))
   limit 1;

  if v_target is null then raise exception 'ACCOUNT_NOT_FOUND' using errcode = 'P0002'; end if;

  insert into public.thimar_account_relationships
    (student_id, profile_id, role, status, invited_by, granted_by)
  values (p_student, v_target, v_role, 'invited', v_uid, v_uid)
  on conflict (student_id, profile_id, role) where status = 'active' do nothing;

  perform public.thimar_v2_log('relationship_linked',
    jsonb_build_object('studentId', p_student, 'role', v_role, 'status', 'invited'));
  return jsonb_build_object('ok', true, 'status', 'invited');
end;
$$;

create or replace function public.thimar_v2_relationship_accept(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := public.thimar_v2_require_uid();
begin
  update public.thimar_account_relationships
     set status = 'active', accepted_at = now()
   where id = p_id and profile_id = v_uid and status = 'invited';
  if not found then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  perform public.thimar_v2_log('relationship_linked', jsonb_build_object('relationshipId', p_id));
  return public.thimar_v2_bootstrap();
end;
$$;

-- إلغاء العلاقة لا يحذف سجل الطالب ولا تاريخ العلاقات.
create or replace function public.thimar_v2_relationship_revoke(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_row public.thimar_account_relationships;
begin
  select * into v_row from public.thimar_account_relationships where id = p_id;
  if v_row.id is null then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if not (v_row.profile_id = v_uid
          or public.thimar_v2_can_manage_student(v_row.student_id)
          or exists (select 1 from public.thimar_students s
                      where s.id = v_row.student_id and s.owner_profile_id = v_uid)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  update public.thimar_account_relationships
     set status = 'revoked', revoked_at = now(), revoked_by = v_uid
   where id = p_id and status in ('active', 'invited');

  perform public.thimar_v2_log('relationship_revoked', jsonb_build_object('relationshipId', p_id));
  return jsonb_build_object('ok', true);
end;
$$;

-- نقل الطالب بين المعلمين: يُلغي علاقة المعلم الحالي ويُنشئ دعوة للمعلم الجديد.
create or replace function public.thimar_v2_student_transfer(
  p_student uuid,
  p_from_profile uuid,
  p_to_email text
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_to uuid;
begin
  if not public.thimar_v2_can_manage_student(p_student) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select p.id into v_to
    from public.thimar_profiles p
    join public.thimar_account_roles r on r.profile_id = p.id and r.role = 'teacher'
   where lower(coalesce(p.email, '')) = lower(btrim(coalesce(p_to_email, '')))
   limit 1;
  if v_to is null then raise exception 'ACCOUNT_NOT_FOUND' using errcode = 'P0002'; end if;

  update public.thimar_account_relationships
     set status = 'revoked', revoked_at = now(), revoked_by = v_uid
   where student_id = p_student and profile_id = p_from_profile
     and role = 'teacher' and status = 'active';

  insert into public.thimar_account_relationships
    (student_id, profile_id, role, status, invited_by, granted_by)
  values (p_student, v_to, 'teacher', 'invited', v_uid, v_uid)
  on conflict (student_id, profile_id, role) where status = 'active' do nothing;

  perform public.thimar_v2_log('student_transferred',
    jsonb_build_object('studentId', p_student, 'toProfile', v_to));
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------- 5) QR -------------------------------------------------------------

create or replace function public.thimar_v2_qr_issue(
  p_student uuid,
  p_fields jsonb default null,
  p_ttl_days integer default 365
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_token text := 'tq_' || encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not public.thimar_v2_can_view_student(p_student) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  update public.thimar_student_qr_tokens
     set revoked_at = now(), revoked_by = v_uid
   where student_id = p_student and revoked_at is null;

  insert into public.thimar_student_qr_tokens
    (student_id, token_hash, visible_fields, created_by, expires_at)
  values (
    p_student,
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    coalesce(p_fields, '{"name": true, "level": true, "surah": true, "juz": true, "teacher": true}'::jsonb),
    v_uid,
    now() + make_interval(days => greatest(coalesce(p_ttl_days, 365), 1)));

  perform public.thimar_v2_log('qr_issued', jsonb_build_object('studentId', p_student));
  return jsonb_build_object('token', v_token);
end;
$$;

create or replace function public.thimar_v2_qr_revoke(p_student uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := public.thimar_v2_require_uid();
begin
  if not public.thimar_v2_can_view_student(p_student) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  update public.thimar_student_qr_tokens
     set revoked_at = now(), revoked_by = v_uid
   where student_id = p_student and revoked_at is null;
  perform public.thimar_v2_log('qr_revoked', jsonb_build_object('studentId', p_student));
  return jsonb_build_object('ok', true);
end;
$$;

-- لا يُعيد أي بيانات لغير المصرح لهم، ويحترم الحقول المسموح عرضها.
create or replace function public.thimar_v2_qr_resolve(p_token text)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_row public.thimar_student_qr_tokens;
  v_student public.thimar_students;
  v_fields jsonb;
begin
  select * into v_row from public.thimar_student_qr_tokens
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
     and revoked_at is null
     and (expires_at is null or expires_at > now())
   limit 1;
  if v_row.id is null then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_TOKEN');
  end if;
  if not public.thimar_v2_can_view_student(v_row.student_id) then
    return jsonb_build_object('ok', false, 'reason', 'FORBIDDEN');
  end if;

  select * into v_student from public.thimar_students where id = v_row.student_id;
  v_fields := coalesce(v_row.visible_fields, '{}'::jsonb);

  return jsonb_build_object(
    'ok', true,
    'student', jsonb_build_object(
      'id', v_student.id,
      'fullName', case when coalesce((v_fields->>'name')::boolean, true) then v_student.full_name end,
      'username', case when coalesce((v_fields->>'name')::boolean, true) then v_student.username end,
      'level', case when coalesce((v_fields->>'level')::boolean, true) then v_student.level end,
      'currentSurah', case when coalesce((v_fields->>'surah')::boolean, true) then v_student.current_surah end,
      'currentJuz', case when coalesce((v_fields->>'juz')::boolean, true) then v_student.current_juz end,
      'photoUrl', case when coalesce((v_fields->>'photo')::boolean, false) then v_student.photo_url end
    ));
end;
$$;

-- ---------- 6) النشاط والأجهزة ------------------------------------------------

create or replace function public.thimar_v2_activity_touch(
  p_kind text default 'login',
  p_platform text default 'web'
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := public.thimar_v2_require_uid();
begin
  update public.thimar_profiles
     set last_seen_at = now(),
         last_active_at = case when p_kind in ('student_updated', 'progress_recorded') then now() else last_active_at end
   where id = v_uid;
  if p_kind in ('login', 'logout') then
    perform public.thimar_v2_log(p_kind, jsonb_build_object('platform', p_platform));
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.thimar_v2_activity_summary(p_inactive_days integer default 30)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_profile public.thimar_profiles;
  v_logins integer;
  v_last_tasmee jsonb;
  v_last_progress jsonb;
  v_events jsonb;
begin
  select * into v_profile from public.thimar_profiles where id = v_uid;

  select count(*) into v_logins
    from public.thimar_account_activity
   where profile_id = v_uid and kind = 'login';

  select to_jsonb(t) into v_last_tasmee
    from (select session_id as id, created_at from public.thimar_tasmee_sessions
           where account_id = v_profile.legacy_account_id
           order by created_at desc limit 1) t;

  select to_jsonb(p) into v_last_progress
    from (select sp.* from public.thimar_student_progress sp
           where public.thimar_v2_can_view_student(sp.student_id)
           order by sp.recorded_at desc limit 1) p;

  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', a.kind, 'detail', a.detail, 'createdAt', a.created_at) order by a.created_at desc), '[]'::jsonb)
    into v_events
    from (select * from public.thimar_account_activity
           where profile_id = v_uid order by created_at desc limit 50) a;

  return jsonb_build_object(
    'status', public.thimar_v2_account_status(v_uid, p_inactive_days),
    'inactiveDays', greatest(coalesce(p_inactive_days, 30), 1),
    'lastLoginAt', (select max(created_at) from public.thimar_account_activity
                     where profile_id = v_uid and kind = 'login'),
    'lastSeenAt', v_profile.last_seen_at,
    'lastActiveAt', v_profile.last_active_at,
    'loginCount', v_logins,
    'lastTasmee', v_last_tasmee,
    'lastProgress', v_last_progress,
    'events', v_events,
    'devices', (select coalesce(jsonb_agg(jsonb_build_object(
                  'deviceId', d.device_id, 'platform', d.platform, 'label', d.label,
                  'lastSeenAt', d.last_seen_at, 'revokedAt', d.revoked_at) order by d.last_seen_at desc), '[]'::jsonb)
                from public.thimar_account_devices d where d.profile_id = v_uid));
end;
$$;

create or replace function public.thimar_v2_device_register(
  p_device_id text,
  p_platform text default 'web',
  p_label text default null
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := public.thimar_v2_require_uid();
begin
  insert into public.thimar_account_devices (profile_id, device_id, platform, label)
  values (v_uid, btrim(p_device_id), coalesce(nullif(p_platform, ''), 'web'), p_label)
  on conflict (profile_id, device_id)
  do update set last_seen_at = now(), platform = excluded.platform,
                label = coalesce(excluded.label, public.thimar_account_devices.label),
                revoked_at = null;
  perform public.thimar_v2_log('device_added', jsonb_build_object('deviceId', p_device_id));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.thimar_v2_device_revoke(p_device_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := public.thimar_v2_require_uid();
begin
  update public.thimar_account_devices
     set revoked_at = now()
   where profile_id = v_uid and device_id = p_device_id and revoked_at is null;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------- 7) سجل التقدم ------------------------------------------------------

create or replace function public.thimar_v2_progress_record(p_data jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_student uuid := nullif(p_data->>'studentId', '')::uuid;
begin
  if v_student is null then raise exception 'STUDENT_REQUIRED' using errcode = '22023'; end if;
  if not (public.thimar_v2_can_manage_student(v_student) or public.thimar_v2_is_student_self(v_student)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  insert into public.thimar_student_progress
    (student_id, kind, surah, ayah_from, ayah_to, juz, tuhfa_verse, grade, notes, recorded_by)
  values (
    v_student, coalesce(nullif(p_data->>'kind', ''), 'memorization'),
    nullif(p_data->>'surah', '')::int, nullif(p_data->>'ayahFrom', '')::int,
    nullif(p_data->>'ayahTo', '')::int, nullif(p_data->>'juz', '')::int,
    nullif(p_data->>'tuhfaVerse', '')::int, nullif(p_data->>'grade', '')::int,
    nullif(p_data->>'notes', ''), v_uid);

  update public.thimar_students
     set last_progress_at = now(),
         current_surah = coalesce(nullif(p_data->>'surah', '')::int, current_surah),
         current_juz = coalesce(nullif(p_data->>'juz', '')::int, current_juz)
   where id = v_student;

  perform public.thimar_v2_log('progress_recorded', jsonb_build_object('studentId', v_student));
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------- 8) ربط الحساب القديم ----------------------------------------------

-- لا دمج تلقائي بالبريد: الربط يتطلب إثبات كلمة مرور الحساب القديم.
create or replace function public.thimar_v2_claim_legacy(
  p_username text,
  p_password text
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_legacy public.thimar_accounts;
  v_profile public.thimar_profiles;
  v_student public.thimar_students;
  v_role text;
begin
  select * into v_profile from public.thimar_profiles where id = v_uid;
  if v_profile.id is null then raise exception 'PROFILE_MISSING' using errcode = 'P0002'; end if;
  if v_profile.legacy_account_id is not null then
    raise exception 'ALREADY_LINKED' using errcode = '22023';
  end if;

  select * into v_legacy from public.thimar_accounts
   where lower(username) = lower(btrim(coalesce(p_username, ''))) limit 1;
  if v_legacy.id is null then
    raise exception 'INVALID_CREDENTIALS' using errcode = '28P01';
  end if;
  if not public.thimar_pw_verify(p_password, v_legacy.password_hash, v_legacy.password_salt,
                                 coalesce(v_legacy.password_algo, 'sha256')) then
    raise exception 'INVALID_CREDENTIALS' using errcode = '28P01';
  end if;
  if exists (select 1 from public.thimar_profiles where legacy_account_id = v_legacy.id) then
    raise exception 'LEGACY_ALREADY_CLAIMED' using errcode = '23505';
  end if;

  update public.thimar_profiles
     set legacy_account_id = v_legacy.id,
         display_name = case when display_name = '' then v_legacy.full_name else display_name end,
         email = coalesce(email, nullif(v_legacy.email, '')),
         phone = coalesce(phone, nullif(v_legacy.phone, ''))
   where id = v_uid;

  foreach v_role in array public.thimar_v2_role_labels(v_legacy.type) loop
    insert into public.thimar_account_roles (profile_id, role, status, granted_by)
    values (v_uid, v_role, 'active', v_uid)
    on conflict (profile_id, role) do nothing;
  end loop;

  -- ملف الطالب القديم يُنقل إلى الجدول الجديد مع كل حقوله، دون حذف الأصل.
  if v_legacy.type = 'student' then
    select * into v_student from public.thimar_students where legacy_account_id = v_legacy.id;
    if v_student.id is null and v_legacy.student is not null then
      insert into public.thimar_students (
        owner_profile_id, full_name, username, birth_date, level,
        tuhfa_verse, legacy_account_id, created_by, started_at)
      values (
        v_uid, v_legacy.full_name, lower(v_legacy.username),
        nullif(v_legacy.student->>'birthDate', '')::date,
        nullif(v_legacy.student->>'level', ''),
        nullif(v_legacy.student->>'tuhfaLastVerse', '')::int,
        v_legacy.id, v_uid, current_date)
      returning * into v_student;
    end if;
  end if;

  perform public.thimar_v2_log('legacy_linked', jsonb_build_object('legacyAccountId', v_legacy.id));
  return public.thimar_v2_bootstrap();
end;
$$;

-- ---------- 9) جسر الجلسة إلى واجهة التطبيق القديمة ---------------------------
-- يُنشئ/يعيد حساب thimar_accounts مرتبطًا بالملف، دون دمج بالبريد.
-- يُستدعى من Edge Function بمفتاح الخدمة فقط، بعد التحقق من JWT المستخدم.
create or replace function public.thimar_v2_ensure_legacy_account(p_profile_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_profile public.thimar_profiles;
  v_row public.thimar_accounts;
  v_type text;
  v_id text;
begin
  select * into v_profile from public.thimar_profiles where id = p_profile_id;
  if v_profile.id is null then raise exception 'PROFILE_MISSING' using errcode = 'P0002'; end if;

  if v_profile.legacy_account_id is not null then
    select * into v_row from public.thimar_accounts where id = v_profile.legacy_account_id;
    if v_row.id is not null then
      return public.thimar_account_json(v_row);
    end if;
  end if;

  v_type := case
    when public.thimar_v2_has_role_for(p_profile_id, 'teacher') then 'teacher'
    when public.thimar_v2_has_role_for(p_profile_id, 'guardian') then 'guardian'
    else 'student'
  end;

  v_id := 'acc-v2-' || replace(p_profile_id::text, '-', '');

  begin
  insert into public.thimar_accounts as a (
    id, type, full_name, country_code, phone, email, username, created_at,
    status, student, teacher, guardian, banned, password_hash, password_salt, password_algo)
  values (
    v_id, v_type,
    coalesce(nullif(v_profile.display_name, ''), 'مستخدم ثمار'),
    'SA', coalesce(v_profile.phone, ''), coalesce(v_profile.email, ''),
    -- اسم مستخدم داخلي فريد لا يُستخدم للدخول (الدخول عبر Supabase Auth)
    'v2-' || substr(replace(p_profile_id::text, '-', ''), 1, 20),
    (extract(epoch from now()) * 1000)::bigint,
    'active',
    case when v_type = 'student' then jsonb_build_object(
      'track', 'quran', 'tuhfaLastVerse', null, 'surahs', '[]'::jsonb, 'juz', '[]'::jsonb,
      'level', 'A1', 'needsTeacher', false, 'teacherId', null,
      'teacherAccountId', null, 'birthDate', null) else null end,
    case when v_type = 'teacher' then jsonb_build_object(
      'juzMemorized', 0, 'mujawwad', false, 'qiraat', jsonb_build_array('حفص'),
      'hasIjazah', false, 'birthDate', null) else null end,
    case when v_type = 'guardian' then jsonb_build_object(
      'linkedStudent', '', 'studentUsernames', '[]'::jsonb, 'birthDate', null) else null end,
    false,
    -- كلمة مرور غير قابلة للاستخدام: الدخول لهذا الحساب عبر Supabase Auth فقط.
    public.thimar_pw_hash(encode(extensions.gen_random_bytes(32), 'hex')), null, 'bcrypt')
  returning * into v_row;
  exception when unique_violation then
    -- طلبان متزامنان لنفس الملف: نعيد الحساب الذي أُنشئ أولًا.
    select * into v_row from public.thimar_accounts where id = v_id;
  end;

  update public.thimar_profiles set legacy_account_id = v_row.id where id = p_profile_id;
  return public.thimar_account_json(v_row);
end;
$$;

create or replace function public.thimar_v2_has_role_for(p_profile_id uuid, p_role text)
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.thimar_account_roles r
                  where r.profile_id = p_profile_id and r.role = p_role and r.status = 'active');
$$;

-- ---------- 10) الصلاحيات على الدوال ------------------------------------------

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'thimar_v2_%'
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

-- جسر الحساب القديم داخلي فقط: لا يستدعيه العميل إطلاقًا.
revoke all on function public.thimar_v2_ensure_legacy_account(uuid) from public, anon, authenticated;
grant execute on function public.thimar_v2_ensure_legacy_account(uuid) to service_role;
