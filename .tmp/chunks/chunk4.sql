-- ============================================================================
-- 12) thimar_quran_delivery_history — delivery tracking per match/guest
-- ============================================================================
create table if not exists public.thimar_quran_delivery_history (
  id              uuid primary key default extensions.gen_random_uuid(),
  question_id     uuid not null references public.thimar_quran_questions(id) on delete cascade,
  room_id         uuid references public.thimar_arena_rooms(id) on delete cascade,
  guest_id        text,
  delivered_at    timestamptz not null default now(),
  answered        boolean not null default false,
  answer_correct  boolean,
  response_ms     int
);

create index if not exists thimar_quran_delivery_history_question_idx
  on public.thimar_quran_delivery_history (question_id);
create index if not exists thimar_quran_delivery_history_room_idx
  on public.thimar_quran_delivery_history (room_id);
create index if not exists thimar_quran_delivery_history_guest_idx
  on public.thimar_quran_delivery_history (guest_id, delivered_at);

-- ============================================================================
-- RLS: enable on all new tables; revoke from anon/authenticated by default
-- (service-role / SECURITY DEFINER functions control access)
-- ============================================================================
alter table public.thimar_quran_sources enable row level security;
alter table public.thimar_quran_verses enable row level security;
alter table public.thimar_quran_metadata enable row level security;
alter table public.thimar_quran_similarities enable row level security;
alter table public.thimar_quran_questions enable row level security;
alter table public.thimar_quran_options enable row level security;
alter table public.thimar_quran_references enable row level security;
alter table public.thimar_quran_generation_jobs enable row level security;
alter table public.thimar_quran_verification_logs enable row level security;
alter table public.thimar_quran_duplicates enable row level security;
alter table public.thimar_quran_question_stats enable row level security;
alter table public.thimar_quran_delivery_history enable row level security;

revoke all on table public.thimar_quran_sources from public, anon, authenticated;
revoke all on table public.thimar_quran_verses from public, anon, authenticated;
revoke all on table public.thimar_quran_metadata from public, anon, authenticated;
revoke all on table public.thimar_quran_similarities from public, anon, authenticated;
revoke all on table public.thimar_quran_questions from public, anon, authenticated;
revoke all on table public.thimar_quran_options from public, anon, authenticated;
revoke all on table public.thimar_quran_references from public, anon, authenticated;
revoke all on table public.thimar_quran_generation_jobs from public, anon, authenticated;
revoke all on table public.thimar_quran_verification_logs from public, anon, authenticated;
revoke all on table public.thimar_quran_duplicates from public, anon, authenticated;
revoke all on table public.thimar_quran_question_stats from public, anon, authenticated;
revoke all on table public.thimar_quran_delivery_history from public, anon, authenticated;

-- ============================================================================
-- updated_at trigger helper (reuse if exists)
-- ============================================================================
create or replace function public.thimar_quran_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $trig$
declare t text;
begin
  foreach t in array array[
    'thimar_quran_sources','thimar_quran_metadata','thimar_quran_verses',
    'thimar_quran_similarities','thimar_quran_questions','thimar_quran_generation_jobs'
  ] loop
    execute format('drop trigger if exists trg_%s_touch on public.%I', t, t);
    execute format('create trigger trg_%s_touch before update on public.%I for each row execute function public.thimar_quran_touch_updated_at()', t, t);
  end loop;
end;
$trig$;
