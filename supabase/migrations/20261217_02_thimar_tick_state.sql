-- حالة آخر تشغيل لمجدول التذكيرات والأذان (للتحقق من عمل Cron Trigger).
create table if not exists public.thimar_tick_state (
  id text primary key,
  at bigint not null,
  source text,
  result jsonb,
  updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);
alter table public.thimar_tick_state enable row level security;
revoke all on table public.thimar_tick_state from public, anon, authenticated;
grant select, insert, update, delete on table public.thimar_tick_state to service_role;
