-- ============================================================================
-- ثمار — إصلاحات مُثبتة بالاختبار الحيّ:
-- 1) مسح QR لا يُظهر حقولًا غير مسموح بها كقيم null (حذف المفاتيح الممنوعة).
-- 2) نقل الطالب بين المعلمين يُنفَّذ فعليًا: إغلاق العلاقات السابقة (تاريخ محفوظ)،
--    نقل الملكية، وتفعيل علاقة المعلم الجديد. ولي الأمر يبقى مرتبطًا بالطالب.
-- إضافي غير هدّام.
-- ============================================================================

create or replace function public.thimar_v2_qr_resolve(p_token text)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.thimar_student_qr_tokens;
  v_student public.thimar_students;
  v_fields jsonb;
  v_show_name boolean;
begin
  select * into v_row from public.thimar_student_qr_tokens
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
     and revoked_at is null
     and (expires_at is null or expires_at > now())
   limit 1;
  if v_row.id is null then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_TOKEN');
  end if;
  if not (public.thimar_v2_can_view_student(v_row.student_id) or public.thimar_v2_is_student_self(v_row.student_id)) then
    return jsonb_build_object('ok', false, 'reason', 'FORBIDDEN');
  end if;

  select * into v_student from public.thimar_students where id = v_row.student_id;
  v_fields := coalesce(v_row.visible_fields, '{}'::jsonb);
  v_show_name := coalesce((v_fields->>'name')::boolean, true);

  return jsonb_build_object(
    'ok', true,
    'student', jsonb_strip_nulls(jsonb_build_object(
      'id', v_student.id,
      'fullName', case when v_show_name then v_student.full_name end,
      'username', case when v_show_name then v_student.username end,
      'level', case when coalesce((v_fields->>'level')::boolean, true) then v_student.level end,
      'currentSurah', case when coalesce((v_fields->>'surah')::boolean, true) then v_student.current_surah end,
      'currentJuz', case when coalesce((v_fields->>'juz')::boolean, true) then v_student.current_juz end,
      'photoUrl', case when coalesce((v_fields->>'photo')::boolean, false) then v_student.photo_url end
    )));
end;
$$;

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
     and p.id <> v_uid
   limit 1;
  if v_to is null then raise exception 'ACCOUNT_NOT_FOUND' using errcode = 'P0002'; end if;

  -- إغلاق علاقات المعلمين السابقة (يبقى تاريخها في الجدول).
  update public.thimar_account_relationships
     set status = 'revoked', revoked_at = now(), revoked_by = v_uid
   where student_id = p_student
     and role = 'teacher'
     and status in ('active', 'invited')
     and profile_id <> v_to;

  update public.thimar_students
     set owner_profile_id = v_to, updated_at = now()
   where id = p_student;

  insert into public.thimar_account_relationships
    (student_id, profile_id, role, status, invited_by, granted_by, accepted_at)
  values (p_student, v_to, 'teacher', 'active', v_uid, v_uid, now())
  on conflict (student_id, profile_id, role) where status = 'active'
  do update set accepted_at = coalesce(public.thimar_account_relationships.accepted_at, now());

  perform public.thimar_v2_log('student_transferred',
    jsonb_build_object('studentId', p_student, 'toProfile', v_to));
  return jsonb_build_object('ok', true, 'toProfile', v_to);
end;
$$;
