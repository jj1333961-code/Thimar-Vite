-- ============================================================================
-- ثمار — تذكيرات الخلفية (جدولة الخادم + Web Push/FCM حتى والتطبيق مغلق)
--
-- التطبيق يرفع تذكيرات المستخدم النشطة عبر دالة thimar_reminders_sync
-- (تتحقق من جلسة المستخدم فقط). عامل Cloudflare يقرأ المستحق منها في /api/push/tick
-- ويرسلها عبر Web Push وFCM لكل أجهزة الحساب ثم يحدّث الموعد التالي.
-- ============================================================================

create table if not exists public.thimar_reminders (
  id text primary key,
  account_id text not null,
  text text not null,
  at_ms bigint not null,
  repeat text not null default 'once',
  paused boolean not null default false,
  done boolean not null default false,
  last_sent_at bigint,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);
create index if not exists thimar_reminders_due_idx
  on public.thimar_reminders (at_ms) where done = false and paused = false;
create index if not exists thimar_reminders_account_idx
  on public.thimar_reminders (account_id);

alter table public.thimar_reminders enable row level security;
revoke all on table public.thimar_reminders from public, anon, authenticated;
grant select, insert, update, delete on table public.thimar_reminders to service_role;

/**
 * يستبدل تذكيرات صاحب الجلسة بالقائمة المرسلة من الجهاز.
 * p_reminders: مصفوفة من {id, text, at, repeat, paused, done}
 */
create or replace function public.thimar_reminders_sync(p_token text, p_reminders jsonb)
returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_require_session(p_token);
  v_item jsonb;
  v_count int := 0;
  v_repeat text;
begin
  if not public.thimar_rate_hit('remsync:' || v_me, 120, interval '1 hour') then
    raise exception 'TOO_MANY_ATTEMPTS' using errcode = '42901';
  end if;
  perform public.thimar_rate_fail('remsync:' || v_me);

  delete from public.thimar_reminders where account_id = v_me;

  if jsonb_typeof(p_reminders) = 'array' then
    for v_item in select value from jsonb_array_elements(p_reminders) limit 200 loop
      if coalesce(v_item->>'id', '') = '' or (v_item->>'at') is null then
        continue;
      end if;
      v_repeat := coalesce(v_item->>'repeat', 'once');
      if v_repeat not in ('once', 'daily', 'weekly', 'monthly') then
        v_repeat := 'once';
      end if;
      insert into public.thimar_reminders
        (id, account_id, text, at_ms, repeat, paused, done, last_sent_at, created_at, updated_at)
      values (
        left(v_me || ':' || (v_item->>'id'), 160),
        v_me,
        left(coalesce(v_item->>'text', 'تذكير'), 400),
        (v_item->>'at')::bigint,
        v_repeat,
        coalesce((v_item->>'paused')::boolean, false),
        coalesce((v_item->>'done')::boolean, false),
        null,
        (extract(epoch from now()) * 1000)::bigint,
        (extract(epoch from now()) * 1000)::bigint
      )
      on conflict (id) do update
        set text = excluded.text,
            at_ms = excluded.at_ms,
            repeat = excluded.repeat,
            paused = excluded.paused,
            done = excluded.done,
            updated_at = excluded.updated_at;
      v_count := v_count + 1;
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'count', v_count);
end;
$$;

revoke all on function public.thimar_reminders_sync(text, jsonb) from public;
grant execute on function public.thimar_reminders_sync(text, jsonb) to anon, authenticated;
