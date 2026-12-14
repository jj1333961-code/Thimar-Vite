-- ============================================================================
-- THIMAR ARENA v2 — six Quranic question types + real question-bank statistics
-- Additive only: no question is deleted or edited, no RLS policy is weakened.
-- ============================================================================

-- 1) Allow the new verified question types on the materialized bank.
do $$
declare c record;
begin
  for c in
    select conname
      from pg_constraint
     where conrelid = 'public.thimar_quran_questions'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) like '%qtype%'
  loop
    execute format('alter table public.thimar_quran_questions drop constraint %I', c.conname);
  end loop;
end
$$;

alter table public.thimar_quran_questions
  add constraint thimar_quran_questions_qtype_check
  check (qtype in ('mcq','truefalse','complete','order','tafsir','challenge','mutashabihat','error','numbers'));

-- 2) Aggregate bank statistics (target vs. actually stored/verified questions).
create or replace function public.thimar_quran_bank_stats()
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  c_target constant bigint := 6840000;
  v_total bigint := 0;
  v_unique bigint := 0;
  v_verified bigint := 0;
  v_pending bigint := 0;
  v_dup bigint := 0;
  v_by_type jsonb := '[]'::jsonb;
  v_by_level jsonb := '[]'::jsonb;
begin
  select count(*),
         count(distinct content_hash),
         count(*) filter (where approval in ('verified','approved')),
         count(*) filter (where approval not in ('verified','approved','rejected'))
    into v_total, v_unique, v_verified, v_pending
    from public.thimar_quran_questions;

  v_dup := greatest(0, v_total - v_unique);

  select coalesce(jsonb_agg(jsonb_build_object('type', t.qtype, 'count', t.c) order by t.qtype), '[]'::jsonb)
    into v_by_type
    from (
      select qtype, count(*) as c
        from public.thimar_quran_questions
       where approval in ('verified','approved')
       group by qtype
    ) t;

  select coalesce(jsonb_agg(jsonb_build_object('level', t.difficulty, 'count', t.c) order by t.difficulty), '[]'::jsonb)
    into v_by_level
    from (
      select difficulty, count(*) as c
        from public.thimar_quran_questions
       where approval in ('verified','approved')
       group by difficulty
    ) t;

  return jsonb_build_object(
    'target', c_target,
    'capacity', 1152000000,
    'perSurahTarget', 60000,
    'perCellTarget', 1000,
    'surahs', 114,
    'types', 6,
    'levels', 10,
    'materialized', v_total,
    'verified', v_verified,
    'unique', v_unique,
    'duplicates', v_dup,
    'pending', v_pending,
    'completion', round(coalesce(v_verified, 0)::numeric * 100 / c_target, 4),
    'byType', v_by_type,
    'byLevel', v_by_level,
    'layout', 'slot -> deterministic Quran question; answers are only released by the check RPC',
    'generatedAt', now()
  );
end;
$$;

-- 3) Per-surah completion (returns all 114 surahs, including empty ones).
create or replace function public.thimar_quran_bank_surah_stats()
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'surah', s.n,
           'questions', coalesce(q.c, 0),
           'verified', coalesce(q.v, 0),
           'target', 60000,
           'completion', round(coalesce(q.v, 0)::numeric * 100 / 60000, 2)
         ) order by s.n), '[]'::jsonb)
    from generate_series(1, 114) as s(n)
    left join (
      select surah_number,
             count(*) as c,
             count(*) filter (where approval in ('verified','approved')) as v
        from public.thimar_quran_questions
       where surah_number between 1 and 114
       group by surah_number
    ) q on q.surah_number = s.n
$$;

revoke all on function public.thimar_quran_bank_stats() from public;
revoke all on function public.thimar_quran_bank_surah_stats() from public;
grant execute on function public.thimar_quran_bank_stats() to anon, authenticated;
grant execute on function public.thimar_quran_bank_surah_stats() to anon, authenticated;
