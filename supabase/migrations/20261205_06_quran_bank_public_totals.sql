-- ============================================================================
-- THIMAR — QURAN BANK: public totals without table grants
-- The previous totals RPCs were plain SQL functions, so `anon` hit RLS/grants.
-- These are SECURITY DEFINER versions that only return counts and slot layout.
-- ============================================================================

create or replace function public.thimar_quran_bank_total()
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare v_count bigint;
begin
  select count(*) into v_count
    from public.thimar_quran_questions
   where approval in ('verified','approved');
  return jsonb_build_object(
    'total', 1152000000,
    'perLevel', 1200000,
    'levels', 10,
    'legacyTotal', 12000000,
    'perSurah', jsonb_build_object(
      'total', 1140000000,
      'surahs', 114,
      'levels', 10,
      'perLevel', 1000000,
      'perSurahVersion', 10000000,
      'startSlot', 12000001,
      'layout', '12000000 + (surah-1)*10000000 + (level-1)*1000000 + index'
    ),
    'materialized', v_count,
    'types', jsonb_build_array('mcq','complete','truefalse','order'),
    'note', 'slot -> question is deterministic; the answer stays hidden until the check RPC'
  );
end;
$$;

revoke all on function public.thimar_quran_bank_total() from public;
grant execute on function public.thimar_quran_bank_total() to anon, authenticated;

create or replace function public.thimar_quran_bank_surah_total(p_surah int)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_surah int := greatest(1, least(114, coalesce(p_surah, 1)));
  v_verses int;
begin
  v_verses := public.thimar_quran_bank_surah_verse_count(v_surah);
  return jsonb_build_object(
    'surah', v_surah,
    'levels', 10,
    'perLevel', 1000000,
    'total', 10000000,
    'startSlot', 12000000 + (v_surah - 1)::bigint * 10000000 + 1,
    'verses', v_verses
  );
end;
$$;

revoke all on function public.thimar_quran_bank_surah_total(int) from public;
grant execute on function public.thimar_quran_bank_surah_total(int) to anon, authenticated;
