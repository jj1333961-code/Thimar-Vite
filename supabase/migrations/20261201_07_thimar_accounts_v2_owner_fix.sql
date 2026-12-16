-- ============================================================================
-- ثمار — إصلاح مُثبت بالاختبار الحيّ: بعد نقل الطالب إلى معلم آخر، بقي المعلم
-- القديم يرى الطالب لأن الشرط كان يقبل `created_by`. الآن الملكية (أو العلاقة
-- النشطة) هي المصدر الوحيد، مع قبول created_by فقط للصفوف القديمة بلا مالك.
-- إضافي غير هدّام.
-- ============================================================================

create or replace function public.thimar_v2_can_view_student(p_student uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.thimar_students s
     where s.id = p_student
       and (s.owner_profile_id = public.thimar_v2_uid()
            or (s.owner_profile_id is null and s.created_by = public.thimar_v2_uid()))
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
            or (s.owner_profile_id is null and s.created_by = public.thimar_v2_uid()))
  ) or exists (
    select 1 from public.thimar_account_relationships r
     where r.student_id = p_student
       and r.profile_id = public.thimar_v2_uid()
       and r.role = 'teacher'
       and r.status = 'active'
  );
$$;
