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

