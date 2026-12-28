-- إثبات تسليم إشعارات التحديث من الجهاز نفسه + سجل نتائج إرسال مفصّل للحملة.
-- FCM HTTP v1 لا يعطي إثبات وصول؛ الإثبات يُسجَّل عندما يستلم التطبيق الإشعار
-- (received) أو يفتح صفحة التحديث من الإشعار (opened).

alter table public.thimar_update_notifications
  add column if not exists delivery_log jsonb;

create table if not exists public.thimar_update_receipts (
  id bigserial primary key,
  tag text not null,
  kind text not null check (kind in ('received', 'opened')),
  device_id text,
  account_id text,
  platform text not null default 'android',
  app_version text,
  app_version_code integer,
  created_at timestamptz not null default now()
);

create index if not exists thimar_update_receipts_tag_idx
  on public.thimar_update_receipts (tag, kind, created_at desc);

alter table public.thimar_update_receipts enable row level security;
revoke all on public.thimar_update_receipts from public, anon, authenticated;
grant select, insert, update, delete on public.thimar_update_receipts to service_role;
grant usage, select on sequence public.thimar_update_receipts_id_seq to service_role;

create or replace function public.thimar_update_receipt(
  p_tag text,
  p_kind text,
  p_device_id text default null,
  p_app_version text default null,
  p_app_version_code integer default null
) returns void
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  v_tag text := btrim(coalesce(p_tag, ''));
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_device text := nullif(btrim(coalesce(p_device_id, '')), '');
  v_ip text;
  v_account text;
begin
  if v_tag !~ '^thimar-update-[0-9]{1,8}$' then
    raise exception 'INVALID_TAG' using errcode = '22023';
  end if;
  if v_kind not in ('received', 'opened') then
    raise exception 'INVALID_KIND' using errcode = '22023';
  end if;
  if v_device is not null and (length(v_device) < 8 or length(v_device) > 128 or v_device ~ '\s') then
    raise exception 'INVALID_DEVICE' using errcode = '22023';
  end if;
  if p_app_version_code is not null and (p_app_version_code < 1 or p_app_version_code > 100000) then
    raise exception 'INVALID_VERSION' using errcode = '22023';
  end if;

  v_ip := coalesce(public.thimar_client_ip(), 'unknown');
  if not public.thimar_rate_hit('update-receipt:' || v_ip, 240, interval '1 hour') then
    raise exception 'TOO_MANY_ATTEMPTS' using errcode = '42901';
  end if;
  perform public.thimar_rate_fail('update-receipt:' || v_ip);

  if v_device is not null then
    select t.account_id into v_account
      from public.thimar_fcm_tokens t
     where t.device_id = v_device
     limit 1;
  end if;

  insert into public.thimar_update_receipts
    (tag, kind, device_id, account_id, platform, app_version, app_version_code)
  values
    (v_tag, v_kind, v_device, v_account, 'android',
     left(nullif(btrim(coalesce(p_app_version, '')), ''), 40), p_app_version_code);
end;
$$;

revoke all on function public.thimar_update_receipt(text, text, text, text, integer) from public;
grant execute on function public.thimar_update_receipt(text, text, text, text, integer) to anon, authenticated;
