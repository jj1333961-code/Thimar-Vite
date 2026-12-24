-- تسجيل أجهزة تطبيق أندرويد (بجلسة زائر) في جدول رموز FCM لتصل إشعارات التحديث.
-- لا يمنح العميل أي وصول مباشر للجدول: الكتابة عبر هذه الدالة فقط، بمعدل محدود.
-- الرمز يُسجَّل بمعرّف حساب محجوز يبدأ بـ "update:" حتى لا يتطابق مع أي حساب حقيقي،
-- ولا يمكن أن يستولي على رمز أو جهاز مربوط بحساب حقيقي.

create or replace function public.thimar_register_update_device(
  p_token text,
  p_device_id text,
  p_platform text default 'android',
  p_app_version text default null,
  p_app_version_code integer default null
) returns void
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  v_token text := nullif(btrim(p_token), '');
  v_device text := nullif(btrim(p_device_id), '');
  v_platform text := coalesce(nullif(btrim(p_platform), ''), 'android');
  v_version text := nullif(btrim(coalesce(p_app_version, '')), '');
  v_ip text;
begin
  if v_token is null or length(v_token) < 40 or length(v_token) > 4096 or v_token ~ '\s' then
    raise exception 'INVALID_TOKEN' using errcode = '22023';
  end if;
  if v_device is null or length(v_device) < 8 or length(v_device) > 128 or v_device ~ '\s' then
    raise exception 'INVALID_DEVICE' using errcode = '22023';
  end if;
  if v_platform <> 'android' then
    raise exception 'INVALID_PLATFORM' using errcode = '22023';
  end if;
  if p_app_version_code is not null and (p_app_version_code < 1 or p_app_version_code > 100000) then
    raise exception 'INVALID_VERSION' using errcode = '22023';
  end if;

  v_ip := coalesce(public.thimar_client_ip(), 'unknown');
  if not public.thimar_rate_hit('update-device:' || v_ip, 30, interval '1 hour') then
    raise exception 'TOO_MANY_ATTEMPTS' using errcode = '42901';
  end if;
  perform public.thimar_rate_fail('update-device:' || v_ip);

  perform pg_advisory_xact_lock(hashtext('thimar-update-device:' || v_device));

  -- جهاز مربوط بحساب حقيقي: لا نلمس ربطه.
  if exists (
    select 1 from public.thimar_fcm_tokens
     where device_id = v_device and account_id not like 'update:%'
  ) then
    return;
  end if;

  -- نفس الجهاز برمز جديد: نحذف رمز التحديث القديم فقط.
  delete from public.thimar_fcm_tokens
   where device_id = v_device and token <> v_token and account_id like 'update:%';

  insert into public.thimar_fcm_tokens (token, account_id, device_id, platform, app_version, app_version_code)
  values (v_token, 'update:' || v_device, v_device, 'android', v_version, p_app_version_code)
  on conflict (token) do update
    set account_id = excluded.account_id,
        device_id = excluded.device_id,
        platform = excluded.platform,
        app_version = coalesce(excluded.app_version, public.thimar_fcm_tokens.app_version),
        app_version_code = coalesce(excluded.app_version_code, public.thimar_fcm_tokens.app_version_code),
        updated_at = now()
    where public.thimar_fcm_tokens.account_id like 'update:%';
end;
$$;

revoke all on function public.thimar_register_update_device(text, text, text, text, integer) from public;
grant execute on function public.thimar_register_update_device(text, text, text, text, integer) to anon, authenticated;
