-- ثمار — حذف حساب المستخدم وبياناته المرتبطة (خدمة صفحة حذف البيانات).
-- الدالة تُستدعى من عامل الموقع بمفتاح الخدمة فقط بعد التحقق من جلسة Supabase Auth.
-- لا تحذف هذه الترحيلة أي بيانات موجودة؛ تضيف إيصال حذف بلا بيانات شخصية ودالة الحذف.

create table if not exists public.thimar_privacy_deletion_receipts (
  id uuid primary key default gen_random_uuid(),
  method text not null default 'self-service',
  completed_at timestamptz not null default now(),
  counts jsonb not null default '{}'::jsonb
);

alter table public.thimar_privacy_deletion_receipts enable row level security;
revoke all on public.thimar_privacy_deletion_receipts from anon, authenticated;
grant select, insert on public.thimar_privacy_deletion_receipts to service_role;

create or replace function public.thimar_privacy_delete_account(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions', 'pg_temp'
as $function$
declare
  v_profile public.thimar_profiles;
  v_legacy text;
  v_student_ids uuid[] := '{}';
  v_receipt uuid;
  v_counts jsonb := '{}'::jsonb;
  v_n integer := 0;
  v_total integer := 0;
begin
  if p_user_id is null then
    raise exception 'USER_REQUIRED' using errcode = '22023';
  end if;

  select * into v_profile from public.thimar_profiles where id = p_user_id for update;
  if v_profile.id is null then
    return jsonb_build_object('ok', true, 'alreadyDeleted', true);
  end if;

  v_legacy := coalesce(v_profile.legacy_account_id, 'acc-v2-' || replace(p_user_id::text, '-', ''));

  -- حسابات الطلاب التي يملكها صاحب الحساب (أو أنشأها) تُحذف مع بياناتها.
  select coalesce(array_agg(id), '{}')
    into v_student_ids
    from public.thimar_students
   where owner_profile_id = p_user_id
      or created_by = p_user_id
      or legacy_account_id = v_legacy;

  -- سجلات التقدم التي أدخلها المستخدم لطلاب آخرين: تُنسب لمالك الطالب إن وُجد،
  -- وإلا تُحذف، حتى لا يبقى معرّف المستخدم المحذوف في سجلات غيره.
  update public.thimar_student_progress sp
     set recorded_by = s.owner_profile_id
    from public.thimar_students s
   where sp.recorded_by = p_user_id
     and sp.student_id = s.id
     and s.owner_profile_id is not null
     and s.owner_profile_id <> p_user_id
     and not (sp.student_id = any(v_student_ids));
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('progressReassigned', v_n);

  delete from public.thimar_student_progress
   where recorded_by = p_user_id
     and not (student_id = any(v_student_ids));
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('progressDeleted', v_n);

  delete from public.thimar_student_progress where student_id = any(v_student_ids);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('studentProgressDeleted', v_n);

  delete from public.thimar_student_credentials
   where auth_user_id = p_user_id or student_id = any(v_student_ids);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('studentCredentialsDeleted', v_n);

  delete from public.thimar_student_qr_tokens
   where created_by = p_user_id or student_id = any(v_student_ids);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('qrTokensDeleted', v_n);

  delete from public.thimar_account_invitations
   where inviter_profile_id = p_user_id
      or accepted_by = p_user_id
      or student_id = any(v_student_ids);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('invitationsDeleted', v_n);

  delete from public.thimar_account_relationships
   where profile_id = p_user_id or student_id = any(v_student_ids);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('relationshipsDeleted', v_n);

  delete from public.thimar_students where id = any(v_student_ids);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('studentsDeleted', v_n);

  -- أي طالب آخر بقي مرتبطًا بالحساب تُزال صلته به فقط.
  update public.thimar_students set owner_profile_id = null where owner_profile_id = p_user_id;
  update public.thimar_students set created_by = null where created_by = p_user_id;
  update public.thimar_students set legacy_account_id = null where legacy_account_id = v_legacy;

  -- بيانات الحساب القديمة والجلسات والأجهزة والإشعارات.
  delete from public.thimar_notifications where recipient_id = v_legacy;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('notificationsDeleted', v_n);

  delete from public.thimar_account_notifications where profile_id = p_user_id;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('accountNotificationsDeleted', v_n);

  delete from public.thimar_reminders where account_id = v_legacy;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('remindersDeleted', v_n);

  delete from public.thimar_push_subscriptions where account_id = v_legacy;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('pushSubscriptionsDeleted', v_n);

  delete from public.thimar_fcm_tokens where account_id = v_legacy;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('fcmTokensDeleted', v_n);

  delete from public.thimar_binding_nonces where account_id = v_legacy;
  delete from public.thimar_device_authorizations where account_id = v_legacy;
  delete from public.thimar_api_sessions where account_id = v_legacy;
  delete from public.thimar_sessions where account_id = v_legacy;
  delete from public.thimar_password_resets where account_id = v_legacy;
  delete from public.thimar_memorization_plans where account_id = v_legacy;
  delete from public.thimar_tasmee_sessions where account_id = v_legacy;
  delete from public.thimar_client_errors where account_id = v_legacy;
  delete from public.thimar_complaints where account_id = v_legacy;
  delete from public.thimar_quran_user_seen where user_id = v_legacy;

  delete from public.thimar_link_requests
   where payload::text like '%' || v_legacy || '%'
      or payload::text like '%' || p_user_id::text || '%';
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('linkRequestsDeleted', v_n);

  -- الوسائط والرسائل والمحادثات: تُحذف رسائل المستخدم، وتُزال عضويته من محادثات الآخرين.
  delete from public.thimar_media where uploader_id = v_legacy;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('mediaDeleted', v_n);

  delete from public.thimar_chat_messages where sender_id = v_legacy;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('messagesDeleted', v_n);

  delete from public.thimar_conversations where created_by = v_legacy;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('conversationsDeleted', v_n);

  update public.thimar_conversations c
     set member_ids = coalesce((
           select jsonb_agg(value)
             from jsonb_array_elements(c.member_ids) value
            where value <> to_jsonb(v_legacy)
         ), '[]'::jsonb),
         admins = coalesce((
           select jsonb_agg(value)
             from jsonb_array_elements(c.admins) value
            where value <> to_jsonb(v_legacy)
         ), '[]'::jsonb)
   where c.member_ids @> jsonb_build_array(v_legacy)
      or c.admins @> jsonb_build_array(v_legacy);

  -- الواجبات والتسليمات والمكالمات والتحديات.
  delete from public.thimar_homework_submissions
   where student_id = v_legacy or teacher_id = v_legacy;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('homeworkSubmissionsDeleted', v_n);

  delete from public.thimar_homework
   where student_id = v_legacy or teacher_id = v_legacy;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('homeworkDeleted', v_n);

  delete from public.thimar_calls
   where caller_id = v_legacy or callee_id = v_legacy;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('callsDeleted', v_n);

  delete from public.thimar_arena_messages where user_id in (v_legacy, p_user_id::text);
  delete from public.thimar_arena_answers where user_id in (v_legacy, p_user_id::text);
  delete from public.thimar_arena_crafts where user_id in (v_legacy, p_user_id::text);
  delete from public.thimar_arena_players where user_id in (v_legacy, p_user_id::text);
  delete from public.thimar_arena_rooms where host_id in (v_legacy, p_user_id::text);
  delete from public.thimar_arena_guest_sessions where guest_id in (v_legacy, p_user_id::text);
  delete from public.thimar_arena_answer_attempts where guest_id in (v_legacy, p_user_id::text);
  delete from public.thimar_arena_admins where guest_id in (v_legacy, p_user_id::text);

  -- الأدوار والطلبات والملف الشخصي والحساب القديم.
  delete from public.thimar_account_roles where profile_id = p_user_id;
  update public.thimar_account_roles set granted_by = null where granted_by = p_user_id;

  delete from public.thimar_role_requests where profile_id = p_user_id;
  update public.thimar_role_requests set decided_by = null where decided_by = p_user_id;

  update public.thimar_account_relationships set invited_by = null where invited_by = p_user_id;
  update public.thimar_account_relationships set granted_by = null where granted_by = p_user_id;
  update public.thimar_account_relationships set revoked_by = null where revoked_by = p_user_id;

  update public.thimar_account_invitations set accepted_by = null where accepted_by = p_user_id;
  update public.thimar_student_qr_tokens set revoked_by = null where revoked_by = p_user_id;

  delete from public.thimar_account_devices where profile_id = p_user_id;
  delete from public.thimar_account_activity where profile_id = p_user_id;

  delete from public.thimar_profiles where id = p_user_id;
  delete from public.thimar_accounts where id = v_legacy;

  insert into public.thimar_privacy_deletion_receipts (method, counts)
  values ('self-service', v_counts)
  returning id into v_receipt;

  select coalesce(sum(value::text::int), 0)
    into v_total
    from jsonb_each_text(v_counts);

  return jsonb_build_object(
    'ok', true,
    'requestId', v_receipt,
    'deletedAt', now(),
    'legacyAccountId', v_legacy,
    'counts', v_counts,
    'totalRows', v_total
  );
end;
$function$;

revoke all on function public.thimar_privacy_delete_account(uuid) from public, anon, authenticated;
grant execute on function public.thimar_privacy_delete_account(uuid) to service_role;
