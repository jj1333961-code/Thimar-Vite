-- Add independent Arena question categories without breaking existing rows.
alter table public.thimar_arena_questions
  drop constraint if exists thimar_arena_questions_category_check;

alter table public.thimar_arena_questions
  add constraint thimar_arena_questions_category_check
  check (category in (
    'quran', 'tuhfa', 'islamic',
    'mutashabihat', 'tajweed', 'rulings',
    'vocabulary', 'surahjuz'
  ));
EOF