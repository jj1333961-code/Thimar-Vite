-- ============================================================================
-- ثمار — نظام الحسابات v2 (المرحلة 4: إدارة العلاقات والصلاحيات من الواجهة)
-- إضافي غير هدّام. يعيد بيانات العلاقات مع أسماء الأطراف (الملفات غير مقروءة
-- مباشرة لغير صاحبها) ويسمح للمالك/المعلم المدير بضبط صلاحيات ولي الأمر.
-- ============================================================================

create or replace function public.thimar_v2_student_relationships(p_student uuid)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if not (public.thimar_v2_can_view_student(p_student) or public.thimar_v2_is_student_self(p_student)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id,
      'profileId', r.profile_id,
      'name', coalesce(nullif(p.display_name, ''), split_part(coalesce(p.email, ''), '@', 1)),
      'role', r.role,
      'status', r.status,
      'permissions', r.permissions,
      'createdAt', r.created_at,
      'acceptedAt', r.accepted_at,
      'revokedAt', r.revoked_at
    ) order by r.created_at desc)
    from public.thimar_account_relationships r
    join public.thimar_profiles p on p.id = r.profile_id
    where r.student_id = p_student
  ), '[]'::jsonb);
end;
$$;

create or replace function public.thimar_v2_relationship_permissions(
  p_id uuid,
  p_permissions jsonb
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
  v_row public.thimar_account_relationships;
  v_clean jsonb;
begin
  select * into v_row from public.thimar_account_relationships where id = p_id;
  if v_row.id is null then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if not public.thimar_v2_can_manage_student(v_row.student_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  v_clean := jsonb_build_object(
    'view_progress', coalesce((p_permissions->>'view_progress')::boolean, true),
    'edit_progress', coalesce((p_permissions->>'edit_progress')::boolean, false)
  );

  update public.thimar_account_relationships
     set permissions = v_clean
   where id = p_id;

  perform public.thimar_v2_log('relationship_linked',
    jsonb_build_object('relationshipId', p_id, 'permissions', v_clean));
  return jsonb_build_object('ok', true, 'permissions', v_clean);
end;
$$;

revoke all on function public.thimar_v2_student_relationships(uuid) from public, anon;
revoke all on function public.thimar_v2_relationship_permissions(uuid, jsonb) from public, anon;
grant execute on function public.thimar_v2_student_relationships(uuid) to authenticated, service_role;
grant execute on function public.thimar_v2_relationship_permissions(uuid, jsonb) to authenticated, service_role;
