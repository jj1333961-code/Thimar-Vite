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

