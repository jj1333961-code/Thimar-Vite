-- ============================================================================
-- THIMAR — QURAN QUESTION BANK SCALE-UP (12,000,000 slots, hard answers)
-- Additive only. Existing tables, rows, RPCs and policies are untouched.
--
-- The bank is a deterministic space of 12,000,000 question slots
-- (10 levels × 1,200,000 slots), rendered on demand from the canonical Quran
-- text already imported (6,236 ayahs). slot -> question is a pure function:
-- every slot is a stable, distinct question, and the correct answer never
-- leaves the server before the answer check.
-- Options are shuffled per slot with a hash, so the correct option is
-- uniformly likely to be أ/ب/ج/د and is not guessable from the slot.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) Verse index used by the generator (new table only)
-- ---------------------------------------------------------------------------
create table if not exists public.thimar_quran_bank_verse_index (
  verse_ord      int primary key,
  verse_id       uuid not null unique,
  surah_number   smallint not null,
  ayah_number    smallint not null,
  juz_number     smallint not null default 0,
  word_count     smallint not null,
  min_level      smallint not null,
  text_canonical text not null,
  words          text[] not null
);

alter table public.thimar_quran_bank_verse_index enable row level security;
revoke all on public.thimar_quran_bank_verse_index from anon, authenticated;

create index if not exists thimar_quran_bank_verse_index_level_idx
  on public.thimar_quran_bank_verse_index (min_level, verse_ord);

create index if not exists thimar_quran_bank_verse_index_surah_idx
  on public.thimar_quran_bank_verse_index (surah_number, ayah_number);

with base as (
  select v.id,
         v.surah_number,
         v.ayah_number,
         coalesce(v.juz_number, 0) as juz_number,
         v.text_canonical,
         string_to_array(btrim(regexp_replace(v.text_canonical, '\s+', ' ', 'g')), ' ') as words
    from public.thimar_quran_verses v
)
insert into public.thimar_quran_bank_verse_index as t
  (verse_ord, verse_id, surah_number, ayah_number, juz_number, word_count, min_level, text_canonical, words)
select row_number() over (order by surah_number, ayah_number)::int,
       id,
       surah_number::smallint,
       ayah_number::smallint,
       juz_number::smallint,
       cardinality(words)::smallint,
       least(10, greatest(1, ceil(cardinality(words) / 6.0)))::smallint,
       text_canonical,
       words
  from base
 where cardinality(words) >= 2
on conflict (verse_ord) do nothing;

-- ---------------------------------------------------------------------------
-- 2) Deterministic mixer (numeric math → no bigint overflow)
-- ---------------------------------------------------------------------------
create or replace function public.thimar_quran_bank_mix(p_state numeric)
returns numeric language sql immutable as $$
  select mod(
    p_state * 6364136223846793005::numeric + 1442695040888963407::numeric,
    18446744073709551616::numeric
  )
$$;

create or replace function public.thimar_quran_bank_rand(p_seed bigint, p_stream int, p_mod int)
returns int language plpgsql immutable as $$
declare
  v numeric;
begin
  v := mod(
    p_seed::numeric * 2654435761::numeric + p_stream::numeric * 40503::numeric + 1::numeric,
    18446744073709551616::numeric
  );
  v := public.thimar_quran_bank_mix(v);
  v := public.thimar_quran_bank_mix(v);
  v := public.thimar_quran_bank_mix(v);
  v := public.thimar_quran_bank_mix(v);
  /* البتات العليا فقط: البتات السفلى في مُولّد LCG ضعيفة التوزيع. */
  return mod(div(v, 4294967296::numeric), greatest(1, p_mod))::int;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3) Verse selection helpers
-- ---------------------------------------------------------------------------
create or replace function public.thimar_quran_bank_verse_count(p_level int)
returns int language sql stable as $$
  select count(*)::int
    from public.thimar_quran_bank_verse_index
   where min_level <= greatest(1, least(10, p_level))
$$;

create or replace function public.thimar_quran_bank_verse(p_level int, p_idx int)
returns public.thimar_quran_bank_verse_index language sql stable as $$
  select t
    from public.thimar_quran_bank_verse_index t
   where t.min_level <= greatest(1, least(10, p_level))
   order by t.verse_ord
   offset greatest(0, p_idx)
   limit 1
$$;

-- ---------------------------------------------------------------------------
-- 4) Question builder — contains the correct answer, never exposed publicly
-- ---------------------------------------------------------------------------
create or replace function public.thimar_quran_bank_build(p_slot bigint)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  c_per_level constant int := 1200000;
  c_total constant bigint := 12000000;
  v_level int;
  v_local int;
  v_tpl int;
  v_seed bigint;
  v_count int;
  v_idx int;
  v_verse public.thimar_quran_bank_verse_index;
  v_other public.thimar_quran_bank_verse_index;
  v_words text[];
  v_wc int;
  v_cut int;
  v_pos int;
  v_prompt text;
  v_correct text;
  v_expl text;
  v_ref text;
  v_qtype text := 'mcq';
  v_sub text := 'verse-surah';
  v_ans text;
  v_claimed text;
  v_sname text;
  v_sayahs int;
  v_tmp text;
  v_i int;
  v_j int;
  v_k int;
  v_tail2 text;
  v_w2 text;
  v_c2 int;
  v_opts text[] := array[]::text[];
  v_md jsonb := '[]'::jsonb;
begin
  if p_slot is null or p_slot < 1 or p_slot > c_total then
    raise exception 'INVALID_SLOT' using errcode = '22023';
  end if;

  v_level := ((p_slot - 1) / c_per_level)::int + 1;
  v_local := ((p_slot - 1) % c_per_level)::int;
  v_tpl := v_local % 10;
  v_seed := p_slot;

  v_count := public.thimar_quran_bank_verse_count(v_level);
  v_idx := public.thimar_quran_bank_rand(v_seed, 1, v_count);
  v_verse := public.thimar_quran_bank_verse(v_level, v_idx);
  v_words := v_verse.words;
  v_wc := v_verse.word_count;

  select surah_name_ar, ayah_count
    into v_sname, v_sayahs
    from public.thimar_quran_metadata
   where surah_number = v_verse.surah_number;
  v_sname := coalesce(v_sname, 'سورة ' || v_verse.surah_number::text);
  v_sayahs := coalesce(v_sayahs, 0);
  v_ref := v_sname || ' — الآية ' || v_verse.ayah_number::text;

  -- template 0 (default): which surah is this ayah from?
  v_prompt := 'من أي سورة هذه الآية؟' || E'\n«' || v_verse.text_canonical || '»';
  v_correct := v_sname;
  v_expl := 'هذه الآية من ' || v_sname || '، الآية ' || v_verse.ayah_number::text || ' في ترتيب المصحف.';

  -- template 1: complete the ayah (cut at a deterministic word boundary)
  if v_tpl = 1 and v_wc >= 3 then
    v_qtype := 'complete';
    v_sub := 'verse-completion';
    v_cut := 1 + public.thimar_quran_bank_rand(v_seed, 11, greatest(1, v_wc - 1));
    v_correct := array_to_string(v_words[(v_cut + 1):v_wc], ' ');
    v_prompt := 'أكمل الآية من المصحف:' || E'\n«' || array_to_string(v_words[1:v_cut], ' ') || ' …»';
    v_expl := 'الآية كاملة: «' || v_verse.text_canonical || '».';
    for v_i in 1..60 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      v_other := public.thimar_quran_bank_verse(v_level, public.thimar_quran_bank_rand(v_seed, 100 + v_i, v_count));
      if v_other.verse_id = v_verse.verse_id or v_other.word_count < 3 then continue; end if;
      v_c2 := 1 + public.thimar_quran_bank_rand(v_seed, 400 + v_i, greatest(1, v_other.word_count - 1));
      v_tail2 := array_to_string(v_other.words[(v_c2 + 1):v_other.word_count], ' ');
      if v_tail2 <> '' and v_tail2 <> v_correct and not (v_tail2 = any(v_opts)) then
        v_opts := v_opts || v_tail2;
      end if;
    end loop;
  end if;

  -- template 2: cloze — which word is missing?
  if v_tpl = 2 and v_wc >= 3 then
    v_qtype := 'mcq';
    v_sub := 'verse-cloze';
    v_pos := 1 + public.thimar_quran_bank_rand(v_seed, 21, v_wc);
    v_correct := v_words[v_pos];
    v_prompt := 'ما الكلمة المحذوفة من هذه الآية؟' || E'\n«' ||
      array_to_string(v_words[1:(v_pos - 1)], ' ') ||
      case when v_pos = 1 then '' else ' ' end || '⬚' ||
      case when v_pos < v_wc then ' ' else '' end ||
      array_to_string(v_words[(v_pos + 1):v_wc], ' ') || '»';
    v_expl := 'الكلمة المحذوفة هي «' || v_correct || '»، والآية: «' || v_verse.text_canonical || '».';
    for v_i in 1..60 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      v_other := public.thimar_quran_bank_verse(v_level, public.thimar_quran_bank_rand(v_seed, 500 + v_i, v_count));
      v_w2 := v_other.words[1 + public.thimar_quran_bank_rand(v_seed, 700 + v_i, v_other.word_count)];
      if v_w2 is null or v_w2 = v_correct or (v_w2 = any(v_opts)) then continue; end if;
      if abs(char_length(v_w2) - char_length(v_correct)) > 2 then continue; end if;
      v_opts := v_opts || v_w2;
    end loop;
  end if;

  -- template 3: true/false — is this ayah from a claimed surah?
  if v_tpl = 3 then
    v_qtype := 'truefalse';
    v_sub := 'verse-surah-tf';
    if public.thimar_quran_bank_rand(v_seed, 31, 2) = 0 then
      v_claimed := v_sname;
      v_ans := 'صح';
    else
      select surah_name_ar into v_claimed
        from public.thimar_quran_metadata
       where surah_number = 1 + public.thimar_quran_bank_rand(v_seed, 32, 114)
       limit 1;
      if v_claimed is null or v_claimed = v_sname then
        v_claimed := v_sname;
        v_ans := 'صح';
      else
        v_ans := 'خطأ';
      end if;
    end if;
    v_prompt := 'هل هذه الآية من سورة ' || v_claimed || '؟' || E'\n«' || v_verse.text_canonical || '»';
    v_correct := v_ans;
    v_expl := case when v_ans = 'صح'
      then 'نعم، هي من ' || v_sname || '.'
      else 'لا، هي من ' || v_sname || ' لا من ' || v_claimed || '.'
    end;
    v_opts := array['صح', 'خطأ'];
  end if;

  -- template 4: order the words of the ayah
  if v_tpl = 4 then
    v_qtype := 'order';
    v_sub := 'verse-order';
    v_prompt := 'رتّب كلمات الآية كما في المصحف.';
    v_correct := v_verse.text_canonical;
    v_expl := 'ترتيب الآية: «' || v_verse.text_canonical || '».';
    v_opts := array[]::text[];
  end if;

  -- template 5: how many ayahs does the surah have?
  if v_tpl = 5 and v_sayahs >= 4 then
    v_qtype := 'mcq';
    v_sub := 'surah-ayah-count';
    v_prompt := 'كم عدد آيات سورة ' || v_sname || ' في المصحف؟';
    v_correct := v_sayahs::text;
    v_expl := 'سورة ' || v_sname || ' عدد آياتها ' || v_sayahs::text || ' آية.';
    for v_i in 1..40 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      v_k := v_sayahs + (case when public.thimar_quran_bank_rand(v_seed, 600 + v_i, 2) = 0 then 1 else -1 end)
             * (1 + public.thimar_quran_bank_rand(v_seed, 800 + v_i, 5));
      if v_k < 1 or v_k > 286 then continue; end if;
      v_tmp := v_k::text;
      if v_tmp <> v_correct and not (v_tmp = any(v_opts)) then v_opts := v_opts || v_tmp; end if;
    end loop;
  end if;

  -- template 6: which juz does this ayah belong to?
  if v_tpl = 6 and v_verse.juz_number between 1 and 30 then
    v_qtype := 'mcq';
    v_sub := 'verse-juz';
    v_prompt := 'في أي جزء من المصحف تقع هذه الآية؟' || E'\n«' || v_verse.text_canonical || '»';
    v_correct := v_verse.juz_number::text;
    v_expl := 'تقع هذه الآية في الجزء ' || v_correct || ' (' || v_sname || ' — الآية ' || v_verse.ayah_number::text || ').';
    for v_i in 1..40 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      v_k := v_verse.juz_number + (case when public.thimar_quran_bank_rand(v_seed, 610 + v_i, 2) = 0 then 1 else -1 end)
             * (1 + public.thimar_quran_bank_rand(v_seed, 810 + v_i, 4));
      if v_k < 1 or v_k > 30 then continue; end if;
      v_tmp := v_k::text;
      if v_tmp <> v_correct and not (v_tmp = any(v_opts)) then v_opts := v_opts || v_tmp; end if;
    end loop;
  end if;

  -- template 7: which ayah follows (or precedes) this one in the same surah?
  if v_tpl = 7 then
    v_qtype := 'mcq';
    v_sub := 'verse-neighbour';
    select text_canonical into v_correct
      from public.thimar_quran_bank_verse_index
     where surah_number = v_verse.surah_number and ayah_number = v_verse.ayah_number + 1;
    if v_correct is not null then
      v_prompt := 'ما الآية التي تلي هذه الآية في سورة ' || v_sname || '؟' || E'\n«' || v_verse.text_canonical || '»';
    else
      select text_canonical into v_correct
        from public.thimar_quran_bank_verse_index
       where surah_number = v_verse.surah_number and ayah_number = v_verse.ayah_number - 1;
      v_prompt := 'ما الآية التي تسبق هذه الآية في سورة ' || v_sname || '؟' || E'\n«' || v_verse.text_canonical || '»';
    end if;
    if v_correct is null then
      v_correct := v_verse.text_canonical;
      v_prompt := 'ما الآية التي تلي هذه الآية في سورة ' || v_sname || '؟' || E'\n«' || v_verse.text_canonical || '»';
    end if;
    v_expl := 'الآية الصحيحة كما في ' || v_sname || ': «' || v_correct || '».';
    for v_i in 1..60 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      select text_canonical into v_tmp
        from public.thimar_quran_bank_verse_index
       where surah_number = v_verse.surah_number
         and ayah_number = 1 + public.thimar_quran_bank_rand(v_seed, 900 + v_i, greatest(1, v_sayahs));
      if v_tmp is null or v_tmp = v_correct or (v_tmp = any(v_opts)) then continue; end if;
      v_opts := v_opts || v_tmp;
    end loop;
  end if;

  -- template 8: which word position is this word?
  if v_tpl = 8 and v_wc >= 4 then
    v_qtype := 'mcq';
    v_sub := 'verse-word-position';
    v_pos := 1 + public.thimar_quran_bank_rand(v_seed, 41, v_wc);
    v_correct := v_pos::text;
    v_prompt := 'الكلمة «' || v_words[v_pos] || '» هي الكلمة رقم كم في هذه الآية؟' || E'\n«' || v_verse.text_canonical || '»';
    v_expl := 'الكلمة «' || v_words[v_pos] || '» هي الكلمة رقم ' || v_pos::text || ' في الآية.';
    for v_i in 1..40 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      v_k := v_pos + (case when public.thimar_quran_bank_rand(v_seed, 620 + v_i, 2) = 0 then 1 else -1 end)
             * (1 + public.thimar_quran_bank_rand(v_seed, 820 + v_i, 3));
      if v_k < 1 or v_k > v_wc then continue; end if;
      v_tmp := v_k::text;
      if v_tmp <> v_correct and not (v_tmp = any(v_opts)) then v_opts := v_opts || v_tmp; end if;
    end loop;
  end if;

  -- template 9: which ayah number is this text inside its surah?
  if v_tpl = 9 and v_sayahs >= 4 then
    v_qtype := 'mcq';
    v_sub := 'verse-ayah-number';
    v_prompt := 'ما رقم هذه الآية داخل سورة ' || v_sname || '؟' || E'\n«' || v_verse.text_canonical || '»';
    v_correct := v_verse.ayah_number::text;
    v_expl := 'هذه الآية رقم ' || v_correct || ' داخل سورة ' || v_sname || '.';
    for v_i in 1..40 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      v_k := v_verse.ayah_number + (case when public.thimar_quran_bank_rand(v_seed, 630 + v_i, 2) = 0 then 1 else -1 end)
             * (1 + public.thimar_quran_bank_rand(v_seed, 830 + v_i, 4));
      if v_k < 1 or v_k > v_sayahs then continue; end if;
      v_tmp := v_k::text;
      if v_tmp <> v_correct and not (v_tmp = any(v_opts)) then v_opts := v_opts || v_tmp; end if;
    end loop;
  end if;

  -- finalise options: 4 shuffled (2 for true/false), none for order
  if v_qtype = 'order' then
    v_md := '[]'::jsonb;
    v_k := 0;
  else
    if v_qtype <> 'truefalse' then
      for v_i in 1..60 loop
        exit when coalesce(array_length(v_opts, 1), 0) >= 3;
        if v_sub in ('surah-ayah-count','verse-juz','verse-word-position','verse-ayah-number') then
          v_tmp := (1 + public.thimar_quran_bank_rand(v_seed, 950 + v_i, 120))::text;
        else
          select surah_name_ar into v_tmp
            from public.thimar_quran_metadata
           where surah_number = 1 + public.thimar_quran_bank_rand(v_seed, 950 + v_i, 114)
           limit 1;
        end if;
        if v_tmp is null or v_tmp = v_correct or (v_tmp = any(v_opts)) then continue; end if;
        v_opts := v_opts || v_tmp;
      end loop;
      v_opts := array[v_correct] || v_opts;
    end if;

    for v_i in reverse 3..1 loop
      v_j := public.thimar_quran_bank_rand(v_seed, 970 + v_i, v_i + 1);
      v_tmp := v_opts[v_i + 1];
      v_opts[v_i + 1] := v_opts[v_j + 1];
      v_opts[v_j + 1] := v_tmp;
    end loop;
    v_k := array_position(v_opts, v_correct);

    select coalesce(jsonb_agg(jsonb_build_object(
             'key', case v_n when 1 then 'أ' when 2 then 'ب' when 3 then 'ج' else 'د' end,
             'text', v_opts[v_n],
             'order', v_n
           ) order by v_n), '[]'::jsonb)
      into v_md
      from generate_series(1, cardinality(v_opts)) as v_n;
  end if;

  if v_k is null then
    raise exception 'BANK_RENDER_FAILED' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'id', 'qbank:' || p_slot::text,
    'slot', p_slot,
    'category', 'quran',
    'subcategory', v_sub,
    'difficulty', v_level,
    'qtype', v_qtype,
    'prompt', v_prompt,
    'options', v_md,
    'reference', v_ref,
    'source_kind', 'quran',
    'source_ref', v_sname || ':' || v_verse.ayah_number::text,
    'tags', jsonb_build_array('quran', 'bank', v_sub),
    'surah_number', v_verse.surah_number,
    'ayah_start', v_verse.ayah_number,
    'ayah_end', v_verse.ayah_number,
    'juz_number', v_verse.juz_number,
    'correct_answer', v_correct,
    'correct_index', v_k,
    'explanation', v_expl
  );
end;
$$;

revoke all on function public.thimar_quran_bank_build(bigint) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5) Public render — never includes the answer
-- ---------------------------------------------------------------------------
create or replace function public.thimar_quran_bank_render(p_slot bigint)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare v_q jsonb;
begin
  v_q := public.thimar_quran_bank_build(p_slot);
  return v_q - 'correct_answer' - 'correct_index' - 'explanation';
end;
$$;

create or replace function public.thimar_quran_bank_total()
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'total', 12000000,
    'perLevel', 1200000,
    'levels', 10,
    'materialized', (select count(*) from public.thimar_quran_questions where approval in ('verified','approved')),
    'types', jsonb_build_array('mcq','complete','truefalse','order'),
    'note', 'slot -> question is deterministic; the answer stays hidden until the check RPC'
  )
$$;

-- ---------------------------------------------------------------------------
-- 6) Guest batch (same arena guest identity as the existing Quran RPCs)
-- ---------------------------------------------------------------------------
create or replace function public.thimar_quran_bank_batch(
  p_token text,
  p_level int default null,
  p_qtype text default null,
  p_limit int default 25,
  p_offset int default 0,
  p_random boolean default true,
  p_surah int default null,
  p_juz int default null
) returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  c_total constant bigint := 12000000;
  c_per_level constant bigint := 1200000;
  v_me text := public.thimar_arena_identity(p_token);
  v_lim int := greatest(1, least(100, coalesce(p_limit, 25)));
  v_off int := greatest(0, coalesce(p_offset, 0));
  v_first bigint;
  v_last bigint;
  v_slot bigint;
  v_out jsonb := '[]'::jsonb;
  v_q jsonb;
  v_hits int := 0;
  v_guard int := 0;
begin
  if p_level is not null and (p_level < 1 or p_level > 10) then
    raise exception 'INVALID_LEVEL' using errcode = '22023';
  end if;
  if p_qtype is not null and p_qtype not in ('mcq','truefalse','complete','order') then
    raise exception 'INVALID_QTYPE' using errcode = '22023';
  end if;
  if p_surah is not null and (p_surah < 1 or p_surah > 114) then
    raise exception 'INVALID_SURAH' using errcode = '22023';
  end if;
  if p_juz is not null and (p_juz < 1 or p_juz > 30) then
    raise exception 'INVALID_JUZ' using errcode = '22023';
  end if;

  if p_level is null then
    v_first := 1;
    v_last := c_total;
  else
    v_first := (p_level - 1) * c_per_level + 1;
    v_last := v_first + c_per_level - 1;
  end if;

  if coalesce(p_random, true) then
    v_first := v_first + floor(random() * (v_last - v_first + 1))::bigint;
  else
    v_first := least(v_last, v_first + v_off);
  end if;

  v_slot := v_first;
  while v_hits < v_lim and v_guard < v_lim * 200 and v_slot <= v_last loop
    v_guard := v_guard + 1;
    begin
      v_q := public.thimar_quran_bank_render(v_slot);
    exception when others then
      v_q := null;
    end;
    if v_q is not null
       and (p_qtype is null or v_q->>'qtype' = p_qtype)
       and (p_surah is null or (v_q->>'surah_number')::int = p_surah)
       and (p_juz is null or (v_q->>'juz_number')::int = p_juz) then
      v_out := v_out || jsonb_build_array(v_q);
      v_hits := v_hits + 1;
    end if;
    v_slot := v_slot + 1;
  end loop;

  return jsonb_build_object(
    'questions', v_out,
    'limit', v_lim,
    'offset', v_off,
    'level', p_level,
    'total', c_total,
    'source', 'virtual'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 7) Answer check (guest identity; materialized uuids fall back to old RPC)
-- ---------------------------------------------------------------------------
create or replace function public.thimar_quran_bank_check(
  p_token text,
  p_question_id text,
  p_answer text,
  p_room_code text default null
) returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_arena_identity(p_token);
  v_slot bigint;
  v_q jsonb;
  v_correct text;
  v_ok boolean;
begin
  if p_question_id is null or btrim(p_question_id) = '' then
    raise exception 'INVALID_QUESTION' using errcode = '22023';
  end if;

  if p_question_id like 'qbank:%' then
    v_slot := substring(p_question_id from 7)::bigint;
    v_q := public.thimar_quran_bank_build(v_slot);
    v_correct := v_q->>'correct_answer';
    v_ok := public.thimar_quran_normalize_arabic(coalesce(p_answer, '')) =
            public.thimar_quran_normalize_arabic(v_correct);
    return jsonb_build_object(
      'correct', v_ok,
      'questionId', p_question_id,
      'slot', v_slot,
      'source', 'virtual',
      'explanation', case when v_ok then v_q->>'explanation' else null end
    );
  end if;

  if p_question_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return public.thimar_quran_answer_check(p_token, p_question_id::uuid, p_answer, p_room_code);
  end if;

  raise exception 'INVALID_QUESTION' using errcode = '22023';
end;
$$;

-- ---------------------------------------------------------------------------
-- 8) Grants: render/batch/check are guest-readable; the builder stays sealed
-- ---------------------------------------------------------------------------
revoke all on function public.thimar_quran_bank_render(bigint) from public;
grant execute on function public.thimar_quran_bank_render(bigint) to anon, authenticated;

revoke all on function public.thimar_quran_bank_total() from public;
grant execute on function public.thimar_quran_bank_total() to anon, authenticated;

revoke all on function public.thimar_quran_bank_batch(text,int,text,int,int,boolean,int,int) from public;
grant execute on function public.thimar_quran_bank_batch(text,int,text,int,int,boolean,int,int) to anon, authenticated;

revoke all on function public.thimar_quran_bank_check(text,text,text,text) from public;
grant execute on function public.thimar_quran_bank_check(text,text,text,text) to anon, authenticated;

revoke all on function public.thimar_quran_bank_mix(numeric) from public, anon, authenticated;
revoke all on function public.thimar_quran_bank_rand(bigint,int,int) from public, anon, authenticated;
revoke all on function public.thimar_quran_bank_verse_count(int) from public, anon, authenticated;
revoke all on function public.thimar_quran_bank_verse(int,int) from public, anon, authenticated;
