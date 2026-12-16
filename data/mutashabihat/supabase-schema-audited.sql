-- مخطط موسوعة متشابهات القرآن بعد التدقيق — ثمار
-- ينشئ جدولًا جديدًا؛ لا يعدّل الجدول القديم.
-- نفّذ الملف في Supabase SQL Editor ثم استورد mutashabihat-audited.csv.

create table if not exists public.mutashabihat_audited (
  id text primary key,
  classification text not null check (classification in ('لفظي', 'موضوعي')),
  type text not null,
  subtype text,
  scope text not null check (scope in ('داخل السورة', 'بين السور')),
  surahs smallint[] not null,
  ayah_refs text[] not null,
  positions jsonb not null,
  shared_phrase text not null default '',
  shared_phrase_stored text not null default '',
  shared_words smallint not null default 0,
  similarity numeric(4, 3) not null default 0,
  differences jsonb not null default '[]'::jsonb,
  note text not null default '',
  guard boolean not null default false,
  guard_auto text not null default '',
  guard_locator jsonb not null default '[]'::jsonb,
  guard_source text not null default '',
  difficulty smallint not null check (difficulty between 1 and 5),
  status text not null,
  confidence text not null,
  review_status text not null check (review_status in ('معتمد بشريًا', 'متحقق آليًا فقط', 'يحتاج مراجعة', 'مرفوض')),
  review_reasons text[] not null default '{}',
  text_verified boolean not null default false,
  refs_valid boolean not null default false,
  shared_in_all_positions boolean not null default false,
  identical_pairs smallint not null default 0,
  human_evidence text[] not null default '{}',
  provenance text not null default '',
  verified_against text not null default '',
  source_license text not null default '',
  sources text[] not null,
  created_at timestamptz not null default now()
);

create unique index if not exists mutashabihat_audited_refs_key
  on public.mutashabihat_audited ((md5(array_to_string(ayah_refs, '|'))));
create index if not exists mutashabihat_audited_surahs_idx on public.mutashabihat_audited using gin (surahs);
create index if not exists mutashabihat_audited_type_idx on public.mutashabihat_audited (type);
create index if not exists mutashabihat_audited_review_idx on public.mutashabihat_audited (review_status);
create index if not exists mutashabihat_audited_difficulty_idx on public.mutashabihat_audited (difficulty);

create table if not exists public.mutashabihat_thematic_audited (
  id text primary key,
  type text not null,
  subtype text,
  group_kind text not null,
  scope text not null,
  surahs smallint[] not null,
  ayah_refs text[] not null,
  positions jsonb not null,
  topic text not null,
  topic_parent text,
  thematic_source text not null check (thematic_source in ('quranpedia', 'quran-subjects-index')),
  review_status text not null check (review_status in ('معتمد بشريًا', 'متحقق آليًا فقط', 'يحتاج مراجعة', 'مرفوض')),
  review_reasons text[] not null default '{}',
  provenance text not null default '',
  source_license text not null default '',
  sources text[] not null,
  created_at timestamptz not null default now()
);

create index if not exists mutashabihat_thematic_audited_surahs_idx
  on public.mutashabihat_thematic_audited using gin (surahs);
create index if not exists mutashabihat_thematic_audited_source_idx
  on public.mutashabihat_thematic_audited (thematic_source);

alter table public.mutashabihat_audited enable row level security;
alter table public.mutashabihat_thematic_audited enable row level security;

drop policy if exists "read approved mutashabihat" on public.mutashabihat_audited;
create policy "read approved mutashabihat"
  on public.mutashabihat_audited for select
  using (review_status in ('معتمد بشريًا', 'متحقق آليًا فقط'));

drop policy if exists "read thematic mutashabihat" on public.mutashabihat_thematic_audited;
create policy "read thematic mutashabihat"
  on public.mutashabihat_thematic_audited for select
  using (true);
