-- مخطط موسوعة متشابهات القرآن — ثمار
-- نفّذ الملف في Supabase SQL Editor ثم استورد JSON/CSV.

create table if not exists public.mutashabihat (
  id text primary key,
  classification text not null check (classification in ('لفظي', 'موضوعي')),
  type text not null,
  subtype text,
  scope text not null check (scope in ('داخل السورة', 'بين السور')),
  surahs smallint[] not null,
  ayah_refs text[] not null,
  positions jsonb not null,
  shared_phrase text not null default '',
  shared_words smallint not null default 0,
  differences jsonb not null default '[]'::jsonb,
  note text not null default '',
  guard boolean not null default false,
  difficulty smallint not null check (difficulty between 1 and 5),
  status text not null check (status in ('مراجع', 'للمراجعة', 'غير مكتمل', 'مستبعد (مرشح خطأ)')),
  confidence text not null check (confidence in ('عالية', 'متوسطة', 'منخفضة')),
  sources text[] not null,
  created_at timestamptz not null default now()
);

create unique index if not exists mutashabihat_refs_key
  on public.mutashabihat ((md5(array_to_string(ayah_refs, '|'))));
create index if not exists mutashabihat_surahs_idx on public.mutashabihat using gin (surahs);
create index if not exists mutashabihat_type_idx on public.mutashabihat (type);
create index if not exists mutashabihat_status_idx on public.mutashabihat (status);
create index if not exists mutashabihat_difficulty_idx on public.mutashabihat (difficulty);

create table if not exists public.mutashabihat_thematic (
  id text primary key,
  classification text not null default 'موضوعي',
  type text not null,
  subtype text,
  scope text not null,
  surahs smallint[] not null,
  ayah_refs text[] not null,
  positions jsonb not null,
  topic text not null,
  topic_parent text,
  difficulty smallint not null default 3,
  status text not null default 'للمراجعة',
  confidence text not null default 'متوسطة',
  sources text[] not null,
  created_at timestamptz not null default now()
);

create index if not exists mutashabihat_thematic_surahs_idx on public.mutashabihat_thematic using gin (surahs);
create index if not exists mutashabihat_thematic_topic_idx on public.mutashabihat_thematic (topic);

-- القراءة العامة لسجلات «مراجع» فقط؛ التعديل يبقى للخدمة (service role).
alter table public.mutashabihat enable row level security;
alter table public.mutashabihat_thematic enable row level security;

drop policy if exists "read reviewed mutashabihat" on public.mutashabihat;
create policy "read reviewed mutashabihat"
  on public.mutashabihat for select
  using (status = 'مراجع');

drop policy if exists "read thematic mutashabihat" on public.mutashabihat_thematic;
create policy "read thematic mutashabihat"
  on public.mutashabihat_thematic for select
  using (true);
