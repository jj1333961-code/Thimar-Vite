-- ============================================================================
-- ثمار — نظام الحسابات v2 (المرحلة 3: الترحيل غير الهدّام + التخزين)
--
-- هذا الملف لا يحذف شيئًا ولا يغيّر معرّفات:
--   * يملأ thimar_profiles للمستخدمين الموجودين في auth.users قبل إضافة المشغّل.
--   * لا يربط حسابًا قديمًا بالبريد تلقائيًا (الربط يتطلب كلمة المرور).
--   * يهيّئ حاوية صور الطلاب الخاصة وسياساتها.
--   * يوفّر تقرير ترحيل للتحقق قبل/بعد.
-- ============================================================================

-- ---------- 1) تعبئة الملفات للمستخدمين الحاليين -------------------------------
insert into public.thimar_profiles (id, display_name, email, avatar_url, locale, created_at)
select
  u.id,
  coalesce(nullif(u.raw_user_meta_data->>'full_name', ''),
           nullif(u.raw_user_meta_data->>'name', ''),
           split_part(coalesce(u.email, ''), '@', 1)),
  u.email,
  u.raw_user_meta_data->>'avatar_url',
  coalesce(nullif(u.raw_user_meta_data->>'locale', ''), 'ar'),
  coalesce(u.created_at, now())
from auth.users u
on conflict (id) do nothing;

-- ---------- 2) تقرير الترحيل ---------------------------------------------------

create or replace function public.thimar_v2_migration_report()
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'legacyAccounts', (select count(*) from public.thimar_accounts),
    'legacyStudents', (select count(*) from public.thimar_accounts where type = 'student'),
    'legacyTeachers', (select count(*) from public.thimar_accounts where type = 'teacher'),
    'legacyGuardians', (select count(*) from public.thimar_accounts where type = 'guardian'),
    'legacyTasmeeSessions', (select count(*) from public.thimar_tasmee_sessions),
    'authUsers', (select count(*) from auth.users),
    'profiles', (select count(*) from public.thimar_profiles),
    'linkedLegacy', (select count(*) from public.thimar_profiles where legacy_account_id is not null),
    'studentsV2', (select count(*) from public.thimar_students),
    'credentials', (select count(*) from public.thimar_student_credentials),
    'relationships', (select count(*) from public.thimar_account_relationships),
    'progressRows', (select count(*) from public.thimar_student_progress)
  );
$$;

revoke all on function public.thimar_v2_migration_report() from public, anon;
grant execute on function public.thimar_v2_migration_report() to service_role;

-- ---------- 3) حاوية صور الطلاب (خاصة) -----------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('student-photos', 'student-photos', false, 2097152,
            array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do update
      set public = false,
          file_size_limit = 2097152,
          allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];
  end if;
end $$;

do $$
begin
  if to_regclass('storage.objects') is not null then
    -- المسار: <auth.uid()>/<student-id>.jpg — كل مستخدم يكتب في مجلده فقط.
    execute 'drop policy if exists thimar_student_photos_read on storage.objects';
    execute $p$
      create policy thimar_student_photos_read on storage.objects
        for select to authenticated
        using (
          bucket_id = 'student-photos'
          and exists (
            select 1 from public.thimar_students s
             where s.id::text = split_part(storage.objects.name, '/', 2)
               and public.thimar_v2_can_view_student(s.id)
          )
        )
    $p$;

    execute 'drop policy if exists thimar_student_photos_write on storage.objects';
    execute $p$
      create policy thimar_student_photos_write on storage.objects
        for insert to authenticated
        with check (
          bucket_id = 'student-photos'
          and split_part(storage.objects.name, '/', 1) = auth.uid()::text
        )
    $p$;

    execute 'drop policy if exists thimar_student_photos_delete on storage.objects';
    execute $p$
      create policy thimar_student_photos_delete on storage.objects
        for delete to authenticated
        using (
          bucket_id = 'student-photos'
          and split_part(storage.objects.name, '/', 1) = auth.uid()::text
        )
    $p$;
  end if;
end $$;

-- ---------- 4) تحقق نهائي ------------------------------------------------------
-- بعد التطبيق يجب أن يكون:
--   profiles = authUsers  (ما لم تكن هناك صفوف تعذّر إنشاؤها)
--   linkedLegacy = 0       (لا ربط تلقائي)
--   legacyAccounts كما هي   (لا حذف)
