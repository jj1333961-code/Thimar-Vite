-- ============================================================================
-- THIMAR ARENA — INFINITE QURAN QUESTION BANK
-- Additive migration: new dedicated Quran tables, indexes, constraints.
-- Does NOT modify existing tables, RPCs, policies, or question content.
-- ============================================================================

-- ============================================================================
-- 1) thimar_quran_sources — source attribution & license
-- ============================================================================
create table if not exists public.thimar_quran_sources (
  id              uuid primary key default extensions.gen_random_uuid(),
  source_key      text not null unique,
  source_name     text not null,
  source_url      text,
  version         text not null,
  license         text not null,
  attribution     text,
  language        text not null default 'ar',
  is_canonical    boolean not null default false,
  imported_at     timestamptz not null default now(),
  metadata        jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists thimar_quran_sources_canonical_idx
  on public.thimar_quran_sources (is_canonical, source_key);

-- ============================================================================
-- 2) thimar_quran_metadata — surah metadata
-- ============================================================================
create table if not exists public.thimar_quran_metadata (
  id              uuid primary key default extensions.gen_random_uuid(),
  source_id       uuid not null references public.thimar_quran_sources(id) on delete restrict,
  surah_number    int not null check (surah_number between 1 and 114),
  surah_name_ar   text not null,
  surah_name_en   text,
  revelation_type text check (revelation_type in ('meccan','medinan')),
  ayah_count      int not null check (ayah_count > 0),
  juz_start       int check (juz_start between 1 and 30),
  page_start      int,
  metadata        jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (source_id, surah_number)
);

create index if not exists thimar_quran_metadata_surah_idx
  on public.thimar_quran_metadata (surah_number);

-- ============================================================================
-- 3) thimar_quran_verses — canonical Quran text (immutable)
-- ============================================================================
create table if not exists public.thimar_quran_verses (
  id              uuid primary key default extensions.gen_random_uuid(),
  source_id       uuid not null references public.thimar_quran_sources(id) on delete restrict,
  surah_number    int not null check (surah_number between 1 and 114),
  ayah_number     int not null check (ayah_number > 0),
  juz_number      int check (juz_number between 1 and 30),
  hizb_number     int,
  page_number     int,
  text_canonical  text not null,
  text_normalized text not null,
  text_simple     text,
  verse_key       text not null,
  char_count      int generated always as (char_length(text_canonical)) stored,
  word_count      int,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (source_id, surah_number, ayah_number)
);

create index if not exists thimar_quran_verses_surah_ayah_idx
  on public.thimar_quran_verses (surah_number, ayah_number);
create index if not exists thimar_quran_verses_juz_idx
  on public.thimar_quran_verses (juz_number);
create index if not exists thimar_quran_verses_hizb_idx
  on public.thimar_quran_verses (hizb_number);
create index if not exists thimar_quran_verses_page_idx
  on public.thimar_quran_verses (page_number);
create index if not exists thimar_quran_verses_key_idx
  on public.thimar_quran_verses (verse_key);
create index if not exists thimar_quran_verses_norm_idx
  on public.thimar_quran_verses (text_normalized);

-- ============================================================================
-- 4) thimar_quran_similarities — similar verse pairs
-- ============================================================================
create table if not exists public.thimar_quran_similarities (
  id              uuid primary key default extensions.gen_random_uuid(),
  source_id       uuid not null references public.thimar_quran_sources(id) on delete restrict,
  verse_a_id      uuid not null references public.thimar_quran_verses(id) on delete cascade,
  verse_b_id      uuid not null references public.thimar_quran_verses(id) on delete cascade,
  similarity_type text not null check (similarity_type in ('identical','similar','partial','thematic')),
  diff_summary    text,
  diff_positions  jsonb,
  verified        boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (verse_a_id <> verse_b_id)
);

create index if not exists thimar_quran_similarities_a_idx
  on public.thimar_quran_similarities (verse_a_id);
create index if not exists thimar_quran_similarities_b_idx
  on public.thimar_quran_similarities (verse_b_id);
create index if not exists thimar_quran_similarities_type_idx
  on public.thimar_quran_similarities (similarity_type, verified);

-- ============================================================================
-- 5) thimar_quran_questions — new Quran question bank
-- ============================================================================
create table if not exists public.thimar_quran_questions (
  id                       uuid primary key default extensions.gen_random_uuid(),
  category                 text not null default 'quran',
  subcategory              text,
  difficulty               int not null check (difficulty between 1 and 10),
  qtype                    text not null check (qtype in ('mcq','truefalse','complete','order','tafsir','challenge')),
  prompt                   text not null,
  correct_answer           text not null,
  explanation              text not null,
  reference                text not null,
  source_kind              text not null default 'quran',
  source_ref               text not null,
  tags                     text[] not null default '{}',
  approval                 text not null default 'draft' check (approval in ('draft','verified','approved','rejected','quarantined')),
  verification_status      text not null default 'unverified' check (verification_status in ('unverified','passed','failed','quarantined')),
  verification_notes       text,
  source_version           text,
  generation_method        text,
  content_hash             text not null,
  semantic_fingerprint     text,
  surah_number             int check (surah_number between 1 and 114),
  ayah_start               int,
  ayah_end                 int,
  juz_number               int check (juz_number between 1 and 30),
  page_number              int,
  tafsir_source            text,
  tafsir_author            text,
  tafsir_edition           text,
  error_type               text,
  corrected_text           text,
  verified_by              text,
  verified_at              timestamptz,
  approved_by              text,
  approved_at              timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  dup_key                  text generated always as (
    lower(regexp_replace(prompt, '\\s+', ' ', 'g')) || '::' || lower(btrim(correct_answer))
  ) stored
);

create index if not exists thimar_quran_questions_cat_diff_idx
  on public.thimar_quran_questions (category, difficulty, approval);
create index if not exists thimar_quran_questions_approval_idx
  on public.thimar_quran_questions (approval, created_at);
create index if not exists thimar_quran_questions_qtype_idx
  on public.thimar_quran_questions (qtype, approval);
create index if not exists thimar_quran_questions_surah_idx
  on public.thimar_quran_questions (surah_number, ayah_start);
create index if not exists thimar_quran_questions_juz_idx
  on public.thimar_quran_questions (juz_number, approval);
create index if not exists thimar_quran_questions_dup_idx
  on public.thimar_quran_questions (content_hash);
create index if not exists thimar_quran_questions_semantic_idx
  on public.thimar_quran_questions (semantic_fingerprint);
create index if not exists thimar_quran_questions_verified_idx
  on public.thimar_quran_questions (verification_status, approval);

create unique index if not exists thimar_quran_questions_unique_approved
  on public.thimar_quran_questions (content_hash)
  where approval in ('verified','approved');

-- ============================================================================
-- 6) thimar_quran_options — answer options (4 per MCQ)
-- ============================================================================
create table if not exists public.thimar_quran_options (
  id              uuid primary key default extensions.gen_random_uuid(),
  question_id     uuid not null references public.thimar_quran_questions(id) on delete cascade,
  option_key      text not null check (option_key in ('A','B','C','D')),
  option_text     text not null,
  is_correct      boolean not null default false,
  display_order   int not null check (display_order between 1 and 4),
  created_at      timestamptz not null default now(),
  unique (question_id, option_key),
  unique (question_id, display_order)
);

create index if not exists thimar_quran_options_question_idx
  on public.thimar_quran_options (question_id);

-- ============================================================================
-- 7) thimar_quran_references — verse references for questions
-- ============================================================================
create table if not exists public.thimar_quran_references (
  id              uuid primary key default extensions.gen_random_uuid(),
  question_id     uuid not null references public.thimar_quran_questions(id) on delete cascade,
  verse_id        uuid references public.thimar_quran_verses(id) on delete set null,
  surah_number    int not null check (surah_number between 1 and 114),
  ayah_start      int not null check (ayah_start > 0),
  ayah_end        int check (ayah_end is null or ayah_end >= ayah_start),
  reference_type  text not null check (reference_type in ('primary','context','similar','distractor','error_source')),
  created_at      timestamptz not null default now()
);

create index if not exists thimar_quran_references_question_idx
  on public.thimar_quran_references (question_id);
create index if not exists thimar_quran_references_verse_idx
  on public.thimar_quran_references (verse_id);
create index if not exists thimar_quran_references_surah_idx
  on public.thimar_quran_references (surah_number, ayah_start);

-- ============================================================================
-- 8) thimar_quran_generation_jobs — job queue
-- ============================================================================
create table if not exists public.thimar_quran_generation_jobs (
  id              uuid primary key default extensions.gen_random_uuid(),
  job_type        text not null check (job_type in ('ingest','generate','verify','dedup','recalibrate','gap_analysis')),
  status          text not null default 'queued' check (status in ('queued','running','completed','failed','cancelled')),
  priority        int not null default 5 check (priority between 1 and 10),
  payload         jsonb not null default '{}'::jsonb,
  progress        jsonb not null default '{}'::jsonb,
  result_summary   jsonb,
  error_message   text,
  worker_id       text,
  attempts        int not null default 0,
  max_attempts    int not null default 3,
  started_at      timestamptz,
  completed_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists thimar_quran_generation_jobs_status_idx
  on public.thimar_quran_generation_jobs (status, priority, created_at);
create index if not exists thimar_quran_generation_jobs_type_idx
  on public.thimar_quran_generation_jobs (job_type, status);

-- ============================================================================
-- 9) thimar_quran_verification_logs — verification audit
-- ============================================================================
create table if not exists public.thimar_quran_verification_logs (
  id              uuid primary key default extensions.gen_random_uuid(),
  question_id     uuid references public.thimar_quran_questions(id) on delete cascade,
  job_id          uuid references public.thimar_quran_generation_jobs(id) on delete set null,
  check_name      text not null,
  check_result    text not null check (check_result in ('pass','fail','warn','skip')),
  details         jsonb not null default '{}'::jsonb,
  checked_by      text,
  checked_at      timestamptz not null default now()
);

create index if not exists thimar_quran_verification_logs_question_idx
  on public.thimar_quran_verification_logs (question_id, checked_at);
create index if not exists thimar_quran_verification_logs_job_idx
  on public.thimar_quran_verification_logs (job_id);

-- ============================================================================
-- 10) thimar_quran_duplicates — duplicate detection
-- ============================================================================
create table if not exists public.thimar_quran_duplicates (
  id              uuid primary key default extensions.gen_random_uuid(),
  question_id     uuid not null references public.thimar_quran_questions(id) on delete cascade,
  duplicate_of_id uuid references public.thimar_quran_questions(id) on delete cascade,
  duplicate_type  text not null check (duplicate_type in ('exact_hash','normalized_text','reference','semantic','intent_answer')),
  similarity_score numeric(5,4),
  details         jsonb not null default '{}'::jsonb,
  resolved        boolean not null default false,
  resolved_by     text,
  resolved_at     timestamptz,
  created_at      timestamptz not null default now()
);

create index if not exists thimar_quran_duplicates_question_idx
  on public.thimar_quran_duplicates (question_id);
create index if not exists thimar_quran_duplicates_dup_of_idx
  on public.thimar_quran_duplicates (duplicate_of_id);
create index if not exists thimar_quran_duplicates_unresolved_idx
  on public.thimar_quran_duplicates (resolved, duplicate_type);

-- ============================================================================
-- 11) thimar_quran_question_stats — player performance stats
-- ============================================================================
create table if not exists public.thimar_quran_question_stats (
  id              uuid primary key default extensions.gen_random_uuid(),
  question_id     uuid not null references public.thimar_quran_questions(id) on delete cascade,
  times_delivered int not null default 0,
  times_answered  int not null default 0,
  times_correct   int not null default 0,
  avg_response_ms bigint,
  difficulty_rating numeric(4,2),
  last_delivered_at timestamptz,
  updated_at      timestamptz not null default now(),
  unique (question_id)
);

create index if not exists thimar_quran_question_stats_diff_idx
  on public.thimar_quran_question_stats (difficulty_rating);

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
