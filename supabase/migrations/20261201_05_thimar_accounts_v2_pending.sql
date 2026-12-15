-- ============================================================================
-- ثمار — نظام الحسابات v2 (المرحلة 5: طلبات الربط الواردة للمستخدم)
-- يعرض للمستخدم العلاقات التي أُرسلت إليه وتنتظر موافقته، مع اسم الطالب فقط.
-- إضافي غير هدّام.
-- ============================================================================

create or replace function public.thimar_v2_pending_relationships()
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.thimar_v2_require_uid();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id,
      'studentId', r.student_id,
      'studentName', s.full_name,
      'role', r.role,
      'createdAt', r.created_at
    ) order by r.created_at desc)
    from public.thimar_account_relationships r
    join public.thimar_students s on s.id = r.student_id
    where r.profile_id = v_uid and r.status = 'invited'
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.thimar_v2_pending_relationships() from public, anon;
grant execute on function public.thimar_v2_pending_relationships() to authenticated, service_role;
