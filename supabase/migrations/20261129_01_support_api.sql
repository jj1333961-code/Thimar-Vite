-- ============================================================================
-- ثمار — شكاوى المستخدمين وردود المسؤول + البحث عن مستخدم لبدء محادثة
--
-- كل الوصول يمر بدالة SECURITY DEFINER واحدة؛ لا قراءة/كتابة مباشرة للجداول.
--   complaint.submit : أي زائر أو مستخدم (معدّل بالـIP أو بالحساب)
--   complaint.list   : المسؤول فقط
--   complaint.reply  : المسؤول فقط + إشعار لصاحب الشكوى
--   complaint.reopen : المسؤول فقط
--   user.find        : مستخدم مسجّل فقط، مطابقة اسم مستخدم تامة
-- ============================================================================

create table if not exists public.thimar_complaints (
  id          text primary key,
  account_id  text references public.thimar_accounts(id) on delete set null,
  name        text not null default '',
  contact     text not null default '',
  role        text not null default '',
  subject     text not null default '',
  body        text not null,
  status      text not null default 'open' check (status in ('open', 'closed')),
  reply       text,
  created_at  bigint not null default 0,
  updated_at  bigint not null default 0,
  replied_at  timestamptz,
  replied_by  text
);

create index if not exists thimar_complaints_open_idx
  on public.thimar_complaints (created_at desc) where status = 'open';
create index if not exists thimar_complaints_account_idx
  on public.thimar_complaints (account_id);

alter table public.thimar_complaints enable row level security;
revoke all on public.thimar_complaints from anon, authenticated;

create or replace function public.thimar_support_api(
  p_token text,
  p_op    text,
  p_data  jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_me      text;
  v_row     public.thimar_accounts;
  v_admin   boolean := false;
  v_now     bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_id      text;
  v_body    text;
  v_name    text;
  v_subject text;
  v_reply   text;
  v_target  public.thimar_complaints;
  v_admins  jsonb;
begin
  if coalesce(p_token, '') <> '' then
    select a.* into v_row
      from public.thimar_api_sessions s
      join public.thimar_accounts a on a.id = s.account_id
     where s.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
       and s.revoked_at is null
       and s.expires_at > now();
    if v_row.id is not null then
      v_me := v_row.id;
      v_admin := v_row.type = 'admin' and v_row.status = 'active' and not coalesce(v_row.banned, false);
    end if;
  end if;

  -- ---------- إرسال شكوى/اقتراح ----------
  if p_op = 'complaint.submit' then
    if v_me is null then
      if not public.thimar_rate_hit(
        'complaint-guest:' || coalesce(nullif(public.thimar_client_ip(), ''), 'unknown'),
        5, interval '1 hour'
      ) then
        raise exception 'TOO_MANY_ATTEMPTS' using errcode = '42901';
      end if;
    elsif not public.thimar_rate_hit('complaint:' || v_me, 10, interval '1 hour') then
      raise exception 'TOO_MANY_ATTEMPTS' using errcode = '42901';
    end if;

    v_body := left(btrim(coalesce(p_data->>'body', '')), 4000);
    v_name := left(btrim(coalesce(p_data->>'name', '')), 120);
    v_subject := left(btrim(coalesce(p_data->>'subject', '')), 120);
    if char_length(v_body) < 10 then
      raise exception 'BODY_TOO_SHORT' using errcode = '22023';
    end if;
    if v_me is null and char_length(v_name) < 2 then
      raise exception 'NAME_REQUIRED' using errcode = '22023';
    end if;

    v_id := 'cmp-' || substr(md5(random()::text || clock_timestamp()::text), 1, 16);

    insert into public.thimar_complaints
      (id, account_id, name, contact, role, subject, body, status, created_at, updated_at)
    values (
      v_id,
      v_me,
      coalesce(nullif(v_name, ''), v_row.full_name, ''),
      left(coalesce(p_data->>'contact', ''), 160),
      left(coalesce(p_data->>'role', ''), 40),
      coalesce(nullif(v_subject, ''), 'شكوى'),
      v_body,
      'open',
      v_now,
      v_now
    );

    insert into public.thimar_notifications
      (id, recipient_id, kind, title, body, target, action, read, created_at)
    select 'ntf-cmp-' || substr(md5(v_id || a.id), 1, 20),
           a.id,
           'complaint',
           left('شكوى/اقتراح جديد: ' || coalesce(nullif(v_subject, ''), 'شكوى'), 160),
           left(coalesce(nullif(v_name, ''), v_row.full_name, 'مستخدم') || ' — ' || v_body, 1000),
           'settings',
           null,
           false,
           v_now
      from public.thimar_accounts a
     where a.type = 'admin' and a.status = 'active' and not a.banned
    on conflict (id) do update set body = excluded.body, title = excluded.title, read = false;

    select coalesce(jsonb_agg(a.id), '[]'::jsonb) into v_admins
      from public.thimar_accounts a
     where a.type = 'admin' and a.status = 'active' and not a.banned;

    return jsonb_build_object('ok', true, 'id', v_id, 'adminIds', v_admins);

  -- ---------- قائمة الشكاوى للمسؤول ----------
  elsif p_op = 'complaint.list' then
    if not v_admin then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
    return jsonb_build_object('complaints', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'accountId', c.account_id, 'name', c.name, 'contact', c.contact,
        'role', c.role, 'subject', c.subject, 'body', c.body, 'status', c.status,
        'reply', c.reply, 'createdAt', c.created_at, 'updatedAt', c.updated_at)
        order by c.created_at desc)
      from (select * from public.thimar_complaints order by created_at desc limit 500) c
    ), '[]'::jsonb));

  -- ---------- رد المسؤول ----------
  elsif p_op = 'complaint.reply' then
    if not v_admin then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
    v_id := coalesce(p_data->>'id', '');
    v_reply := left(btrim(coalesce(p_data->>'reply', '')), 4000);
    update public.thimar_complaints c
       set status = 'closed',
           reply = coalesce(nullif(v_reply, ''), c.reply),
           replied_at = now(),
           replied_by = v_me,
           updated_at = v_now
     where c.id = v_id
     returning * into v_target;
    if v_target.id is null then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;

    if v_target.account_id is not null and coalesce(v_reply, '') <> '' then
      insert into public.thimar_notifications
        (id, recipient_id, kind, title, body, target, action, read, created_at)
      values (
        'ntf-cmpr-' || substr(md5(v_target.id), 1, 20),
        v_target.account_id,
        'complaint',
        'رد على شكواك/اقتراحك',
        left(v_reply, 1000),
        'settings',
        null,
        false,
        v_now
      )
      on conflict (id) do update
        set body = excluded.body, title = excluded.title, read = false, created_at = excluded.created_at;
    end if;
    return jsonb_build_object('ok', true, 'complaint', jsonb_build_object(
      'id', v_target.id, 'status', v_target.status, 'reply', v_target.reply));

  elsif p_op = 'complaint.reopen' then
    if not v_admin then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
    update public.thimar_complaints c
       set status = 'open', updated_at = v_now
     where c.id = coalesce(p_data->>'id', '');
    return jsonb_build_object('ok', true);

  -- ---------- البحث عن مستخدم لبدء محادثة ----------
  elsif p_op = 'user.find' then
    if v_me is null then raise exception 'UNAUTHENTICATED' using errcode = '28000'; end if;
    if not public.thimar_rate_hit('find:' || v_me, 60, interval '1 hour') then
      raise exception 'TOO_MANY_ATTEMPTS' using errcode = '42901';
    end if;
    return jsonb_build_object('account', (
      select jsonb_build_object(
        'id', a.id, 'fullName', a.full_name, 'username', a.username,
        'type', a.type, 'countryCode', a.country_code)
        from public.thimar_accounts a
       where lower(a.username) = lower(btrim(coalesce(p_data->>'username', '')))
         and a.status = 'active' and not a.banned
         and a.id <> v_me
       limit 1));
  end if;

  raise exception 'UNKNOWN_OP' using errcode = '22023';
end;
$$;

revoke all on function public.thimar_support_api(text, text, jsonb) from public;
grant execute on function public.thimar_support_api(text, text, jsonb) to anon, authenticated;

-- إشعارات الشكاوى القديمة كانت تُكتب إلى مستلم وهمي 'admins'، وواجهة pull
-- تجلب إشعارات المستخدم نفسه فقط، فكانت لا تظهر لأي مسؤول. ننسخها لكل
-- مسؤول نشط ثم نحذف الأصل.
insert into public.thimar_notifications
  (id, recipient_id, kind, title, body, target, action, read, created_at)
select
  'ntf-adm-' || substr(md5(n.id || a.id), 1, 20),
  a.id, n.kind, n.title, n.body, n.target, n.action, n.read, n.created_at
from public.thimar_notifications n
cross join public.thimar_accounts a
where n.recipient_id = 'admins'
  and a.type = 'admin'
  and a.status = 'active'
  and not a.banned
on conflict (id) do nothing;

delete from public.thimar_notifications where recipient_id = 'admins';

select 'support_api_ready' as status;
