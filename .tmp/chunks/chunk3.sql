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

