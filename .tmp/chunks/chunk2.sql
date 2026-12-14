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

