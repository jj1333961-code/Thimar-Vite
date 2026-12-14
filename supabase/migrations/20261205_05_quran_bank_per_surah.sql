-- ============================================================================
-- THIMAR — QURAN BANK: per-surah space (1,000,000 questions per surah per level)
-- Additive only. The original 12,000,000 slots (1..12,000,000) stay byte-identical.
--
-- New virtual space, appended after the legacy region:
--   slot = 12,000,000
--        + (surah - 1) * 10,000,000
--        + (level - 1) * 1,000,000
--        + localIndex            (1 .. 1,000,000)
--   total = 12,000,000 + 114 * 10 * 1,000,000 = 1,152,000,000 slots
--
-- Every slot is still a deterministic function of the canonical Quran text.
-- Questions inside a surah vary across: word order, completion cuts, cloze
-- positions, word positions, ayah numbers, neighbouring ayahs, juz and
-- true/false claims — the answer never leaves the server before the check.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) Helpers: verse count inside one surah + verse picker
-- ---------------------------------------------------------------------------
create or replace function public.thimar_quran_bank_surah_verse_count(p_surah int)
returns int language sql stable as $$
  select count(*)::int
    from public.thimar_quran_bank_verse_index
   where surah_number = greatest(1, least(114, p_surah))
     and word_count >= 3
$$;

create or replace function public.thimar_quran_bank_surah_verse(p_surah int, p_idx int)
returns public.thimar_quran_bank_verse_index language sql stable as $$
  select t
    from public.thimar_quran_bank_verse_index t
   where t.surah_number = greatest(1, least(114, p_surah))
     and t.word_count >= 3
   order by t.ayah_number
   offset greatest(0, p_idx)
   limit 1
$$;

-- ---------------------------------------------------------------------------
-- 2) Keep the legacy builder under its own name and dispatch from build()
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'thimar_quran_bank_build'
  ) and not exists (
    select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'thimar_quran_bank_build_legacy'
  ) then
    alter function public.thimar_quran_bank_build(bigint)
      rename to thimar_quran_bank_build_legacy;
  end if;
end
$$;

revoke all on function public.thimar_quran_bank_build_legacy(bigint)
  from public, anon, authenticated;
grant execute on function public.thimar_quran_bank_build_legacy(bigint)
  to supabase_read_only_user;

-- ---------------------------------------------------------------------------
-- 3) Per-surah builder (contains the answer — sealed)
-- ---------------------------------------------------------------------------
create or replace function public.thimar_quran_bank_build_surah(p_slot bigint)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  c_base constant bigint := 12000000;
  c_level constant bigint := 1000000;
  c_surah constant bigint := 10000000;
  c_total constant bigint := 1152000000;
  v_rel bigint;
  v_surah int;
  v_level int;
  v_local bigint;
  v_seed bigint;
  v_tpl int;
  v_phr int;
  v_count int;
  v_idx int;
  v_ord int;
  v_verse public.thimar_quran_bank_verse_index;
  v_other public.thimar_quran_bank_verse_index;
  v_words text[];
  v_wc int;
  v_cut int;
  v_pos int;
  v_k int;
  v_i int;
  v_j int;
  v_tmp text;
  v_prompt text;
  v_correct text;
  v_expl text;
  v_ref text;
  v_qtype text := 'mcq';
  v_sub text := 'verse-surah';
  v_ans text;
  v_sname text;
  v_sayahs int;
  v_shuffled text[];
  v_opts text[] := array[]::text[];
  v_md jsonb := '[]'::jsonb;
  v_words_json jsonb := '[]'::jsonb;
  v_tail2 text;
  v_w2 text;
  v_c2 int;
begin
  if p_slot is null or p_slot <= c_base or p_slot > c_total then
    raise exception 'INVALID_SLOT' using errcode = '22023';
  end if;

  v_rel := p_slot - c_base - 1;
  v_surah := (v_rel / c_surah)::int + 1;
  v_level := ((v_rel % c_surah) / c_level)::int + 1;
  v_local := (v_rel % c_level) + 1;
  v_seed := p_slot;

  v_count := public.thimar_quran_bank_surah_verse_count(v_surah);
  if v_count = 0 then
    raise exception 'SURAH_NOT_INDEXED' using errcode = 'P0001';
  end if;
  v_idx := public.thimar_quran_bank_rand(v_seed, 7, v_count);
  v_verse := public.thimar_quran_bank_surah_verse(v_surah, v_idx);
  v_words := v_verse.words;
  v_wc := v_verse.word_count;

  select surah_name_ar, ayah_count into v_sname, v_sayahs
    from public.thimar_quran_metadata where surah_number = v_surah;
  v_sname := coalesce(v_sname, 'سورة ' || v_surah::text);
  v_sayahs := coalesce(v_sayahs, v_wc);
  v_ref := v_sname || ' — الآية ' || v_verse.ayah_number::text;

  /* القالب يتبدّل بحسب الفتحة، مع ترجيح قوالب الترتيب والإكمال (أكثر تنوّعًا). */
  v_tpl := public.thimar_quran_bank_rand(v_seed, 3, 10);
  /* صياغات متعددة للسؤال نفسه تُزيد تنوع الفتحات داخل السورة القصيرة. */
  v_phr := 1 + public.thimar_quran_bank_rand(v_seed, 77, 6);

  -- 0 / 9: order the words (a distinct shuffle per slot is the stem)
  if v_tpl = 0 or v_tpl = 9 then
    v_qtype := 'order';
    v_sub := 'verse-order';
    v_shuffled := v_words;
    for v_i in reverse greatest(1, v_wc - 1)..1 loop
      v_j := public.thimar_quran_bank_rand(v_seed, 1200 + v_i, v_i + 1);
      v_tmp := v_shuffled[v_i];
      v_shuffled[v_i] := v_shuffled[v_j + 1];
      v_shuffled[v_j + 1] := v_tmp;
    end loop;
    if v_shuffled = v_words and v_wc > 1 then
      v_shuffled := v_shuffled[2:v_wc] || v_shuffled[1:1];
    end if;
    v_correct := v_verse.text_canonical;
    v_prompt := format((array[
      'رتّب هذه الكلمات لتكوين آية من سورة %s:',
      'أعد ترتيب الكلمات كما في المصحف (سورة %s):',
      'رتّب كلمات الآية من سورة %s ترتيبًا صحيحًا:',
      'الكلمات مبعثرة؛ رتّبها آيةً من سورة %s:',
      'رتّب الكلمات التالية آيةً من سورة %s:',
      'رتّب المفردات الآتية كما وردت في سورة %s:'
    ])[v_phr], v_sname) || E'\n' || array_to_string(v_shuffled, ' · ');
    v_expl := 'ترتيب الآية: «' || v_verse.text_canonical || '».';
    v_words_json := to_jsonb(v_shuffled);
    v_opts := array[]::text[];
  end if;

  -- 1: complete the ayah at a deterministic word boundary
  if v_tpl = 1 and v_wc >= 3 then
    v_qtype := 'complete';
    v_sub := 'verse-completion';
    v_cut := 1 + public.thimar_quran_bank_rand(v_seed, 11, greatest(1, v_wc - 1));
    v_correct := array_to_string(v_words[(v_cut + 1):v_wc], ' ');
    v_prompt := 'أكمل الآية من المصحف:' || E'\n«' ||
                array_to_string(v_words[1:v_cut], ' ') || ' …»';
    v_expl := 'الآية كاملة: «' || v_verse.text_canonical || '».';
    for v_i in 1..60 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      v_other := public.thimar_quran_bank_surah_verse(
        v_surah, public.thimar_quran_bank_rand(v_seed, 100 + v_i, v_count));
      if v_other.verse_id = v_verse.verse_id or v_other.word_count < 3 then continue; end if;
      v_c2 := 1 + public.thimar_quran_bank_rand(v_seed, 400 + v_i, greatest(1, v_other.word_count - 1));
      v_tail2 := array_to_string(v_other.words[(v_c2 + 1):v_other.word_count], ' ');
      if v_tail2 <> '' and v_tail2 <> v_correct and not (v_tail2 = any(v_opts)) then
        v_opts := v_opts || v_tail2;
      end if;
    end loop;
  end if;

  -- 2: cloze — which word is missing?
  if v_tpl = 2 and v_wc >= 3 then
    v_qtype := 'mcq';
    v_sub := 'verse-cloze';
    v_pos := 1 + public.thimar_quran_bank_rand(v_seed, 21, v_wc);
    v_correct := v_words[v_pos];
    v_prompt := (array[
      'ما الكلمة المحذوفة من هذه الآية؟',
      'أكمل الفراغ بالكلمة الصحيحة:',
      'ما الكلمة الناقصة في الآية؟',
      'اختر الكلمة التي يُتمّ بها الفراغ:',
      'الفراغ في الآية يحتاج كلمة واحدة، ما هي؟',
      'ما الكلمة التي حُذفت من هذا النص القرآني؟'
    ])[v_phr] || E'\n«' ||
      array_to_string(v_words[1:(v_pos - 1)], ' ') ||
      case when v_pos = 1 then '' else ' ' end || '⬚' ||
      case when v_pos < v_wc then ' ' else '' end ||
      array_to_string(v_words[(v_pos + 1):v_wc], ' ') || '»';
    v_expl := 'الكلمة المحذوفة هي «' || v_correct || '»، والآية: «' ||
              v_verse.text_canonical || '».';
    for v_i in 1..60 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      v_other := public.thimar_quran_bank_surah_verse(
        v_surah, public.thimar_quran_bank_rand(v_seed, 500 + v_i, v_count));
      v_w2 := v_other.words[1 + public.thimar_quran_bank_rand(v_seed, 700 + v_i, v_other.word_count)];
      if v_w2 is null or v_w2 = v_correct or (v_w2 = any(v_opts)) then continue; end if;
      if abs(char_length(v_w2) - char_length(v_correct)) > 2 then continue; end if;
      v_opts := v_opts || v_w2;
    end loop;
  end if;

  -- 3: which word is at position N of this ayah?
  if v_tpl = 3 and v_wc >= 4 then
    v_qtype := 'mcq';
    v_sub := 'verse-word-pick';
    v_pos := 1 + public.thimar_quran_bank_rand(v_seed, 51, v_wc);
    v_correct := v_words[v_pos];
    v_prompt := 'ما الكلمة رقم ' || v_pos::text || ' في هذه الآية؟' || E'\n«' ||
                v_verse.text_canonical || '»';
    v_expl := 'الكلمة رقم ' || v_pos::text || ' في الآية هي «' || v_correct || '».';
    for v_i in 1..40 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      v_k := 1 + public.thimar_quran_bank_rand(v_seed, 55 + v_i, v_wc);
      if v_k = v_pos then continue; end if;
      v_tmp := v_words[v_k];
      if v_tmp = v_correct or (v_tmp = any(v_opts)) then continue; end if;
      v_opts := v_opts || v_tmp;
    end loop;
  end if;

  -- 4: which ayah number is this text inside its surah?
  if v_tpl = 4 and v_sayahs >= 4 then
    v_qtype := 'mcq';
    v_sub := 'verse-ayah-number';
    v_prompt := 'ما رقم هذه الآية داخل سورة ' || v_sname || '؟' || E'\n«' ||
                v_verse.text_canonical || '»';
    v_correct := v_verse.ayah_number::text;
    v_expl := 'هذه الآية رقم ' || v_correct || ' داخل سورة ' || v_sname || '.';
    for v_i in 1..40 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      v_k := v_verse.ayah_number +
             (case when public.thimar_quran_bank_rand(v_seed, 630 + v_i, 2) = 0 then 1 else -1 end) *
             (1 + public.thimar_quran_bank_rand(v_seed, 830 + v_i, 4));
      if v_k < 1 or v_k > v_sayahs then continue; end if;
      v_tmp := v_k::text;
      if v_tmp <> v_correct and not (v_tmp = any(v_opts)) then v_opts := v_opts || v_tmp; end if;
    end loop;
  end if;

  -- 5: which ayah follows (or precedes) this one in the same surah?
  if v_tpl = 5 then
    v_qtype := 'mcq';
    v_sub := 'verse-neighbour';
    select text_canonical into v_correct from public.thimar_quran_bank_verse_index
     where surah_number = v_surah and ayah_number = v_verse.ayah_number + 1;
    if v_correct is not null then
      v_prompt := 'ما الآية التي تلي هذه الآية في سورة ' || v_sname || '؟' || E'\n«' ||
                  v_verse.text_canonical || '»';
    else
      select text_canonical into v_correct from public.thimar_quran_bank_verse_index
       where surah_number = v_surah and ayah_number = v_verse.ayah_number - 1;
      v_prompt := 'ما الآية التي تسبق هذه الآية في سورة ' || v_sname || '؟' || E'\n«' ||
                  v_verse.text_canonical || '»';
    end if;
    if v_correct is null then
      v_correct := v_verse.text_canonical;
      v_prompt := 'ما الآية التي تلي هذه الآية في سورة ' || v_sname || '؟' || E'\n«' ||
                  v_verse.text_canonical || '»';
    end if;
    v_expl := 'الآية الصحيحة كما في ' || v_sname || ': «' || v_correct || '».';
    for v_i in 1..60 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      select text_canonical into v_tmp from public.thimar_quran_bank_verse_index
       where surah_number = v_surah
         and ayah_number = 1 + public.thimar_quran_bank_rand(v_seed, 900 + v_i, greatest(1, v_sayahs));
      if v_tmp is null or v_tmp = v_correct or (v_tmp = any(v_opts)) then continue; end if;
      v_opts := v_opts || v_tmp;
    end loop;
  end if;

  -- 6: true/false — is this ayah from a claimed surah?
  if v_tpl = 6 then
    v_qtype := 'truefalse';
    v_sub := 'verse-surah-tf';
    if public.thimar_quran_bank_rand(v_seed, 31, 2) = 0 then
      v_ans := 'صح';
      v_prompt := 'هل هذه الآية من سورة ' || v_sname || '؟' || E'\n«' ||
                  v_verse.text_canonical || '»';
      v_expl := 'نعم، هي من ' || v_sname || '.';
    else
      select surah_name_ar into v_tmp from public.thimar_quran_metadata
       where surah_number = 1 + public.thimar_quran_bank_rand(v_seed, 32, 114) limit 1;
      if v_tmp is null or v_tmp = v_sname then
        select surah_name_ar into v_tmp from public.thimar_quran_metadata
         where surah_number = case when v_surah < 114 then v_surah + 1 else 1 end limit 1;
      end if;
      v_tmp := coalesce(v_tmp, 'سورة أخرى');
      v_ans := 'خطأ';
      v_prompt := 'هل هذه الآية من سورة ' || v_tmp || '؟' || E'\n«' ||
                  v_verse.text_canonical || '»';
      v_expl := 'لا، هي من ' || v_sname || ' لا من ' || v_tmp || '.';
    end if;
    v_correct := v_ans;
    v_opts := array['صح', 'خطأ'];
  end if;

  -- 7: which juz does this ayah belong to?
  if v_tpl = 7 and v_verse.juz_number between 1 and 30 then
    v_qtype := 'mcq';
    v_sub := 'verse-juz';
    v_prompt := 'في أي جزء من المصحف تقع هذه الآية؟' || E'\n«' ||
                v_verse.text_canonical || '»';
    v_correct := v_verse.juz_number::text;
    v_expl := 'تقع هذه الآية في الجزء ' || v_correct || ' (' || v_sname || ' — الآية ' ||
              v_verse.ayah_number::text || ').';
    for v_i in 1..40 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      v_k := v_verse.juz_number +
             (case when public.thimar_quran_bank_rand(v_seed, 610 + v_i, 2) = 0 then 1 else -1 end) *
             (1 + public.thimar_quran_bank_rand(v_seed, 810 + v_i, 4));
      if v_k < 1 or v_k > 30 then continue; end if;
      v_tmp := v_k::text;
      if v_tmp <> v_correct and not (v_tmp = any(v_opts)) then v_opts := v_opts || v_tmp; end if;
    end loop;
  end if;

  -- 8: which of these ayahs is ayah N of this surah?
  if v_tpl = 8 then
    v_qtype := 'mcq';
    v_sub := 'verse-identify-in-surah';
    v_prompt := 'أيُّ هذه الآيات هي الآية رقم ' || v_verse.ayah_number::text ||
                ' من سورة ' || v_sname || '؟';
    v_correct := v_verse.text_canonical;
    v_expl := 'الآية رقم ' || v_verse.ayah_number::text || ' من ' || v_sname ||
              ': «' || v_verse.text_canonical || '».';
    for v_i in 1..60 loop
      exit when coalesce(array_length(v_opts, 1), 0) >= 3;
      select text_canonical into v_tmp from public.thimar_quran_bank_verse_index
       where surah_number = v_surah
         and ayah_number = 1 + public.thimar_quran_bank_rand(v_seed, 950 + v_i, greatest(1, v_sayahs));
      if v_tmp is null or v_tmp = v_correct or (v_tmp = any(v_opts)) then continue; end if;
      v_opts := v_opts || v_tmp;
    end loop;
  end if;

  -- fallback: the verse/ayah is too small for the drawn template → order it
  if v_correct is null then
    v_qtype := 'order';
    v_sub := 'verse-order';
    v_shuffled := v_words;
    for v_i in reverse greatest(1, v_wc - 1)..1 loop
      v_j := public.thimar_quran_bank_rand(v_seed, 1300 + v_i, v_i + 1);
      v_tmp := v_shuffled[v_i];
      v_shuffled[v_i] := v_shuffled[v_j + 1];
      v_shuffled[v_j + 1] := v_tmp;
    end loop;
    if v_shuffled = v_words and v_wc > 1 then
      v_shuffled := v_shuffled[2:v_wc] || v_shuffled[1:1];
    end if;
    v_correct := v_verse.text_canonical;
    v_prompt := format((array[
      'رتّب هذه الكلمات لتكوين آية من سورة %s:',
      'أعد ترتيب الكلمات كما في المصحف (سورة %s):',
      'رتّب كلمات الآية من سورة %s ترتيبًا صحيحًا:',
      'الكلمات مبعثرة؛ رتّبها آيةً من سورة %s:',
      'رتّب الكلمات التالية آيةً من سورة %s:',
      'رتّب المفردات الآتية كما وردت في سورة %s:'
    ])[v_phr], v_sname) || E'\n' || array_to_string(v_shuffled, ' · ');
    v_expl := 'ترتيب الآية: «' || v_verse.text_canonical || '».';
    v_words_json := to_jsonb(v_shuffled);
    v_opts := array[]::text[];
  end if;

  -- finalise options: 4 shuffled options (2 for true/false), none for order
  if v_qtype = 'order' then
    v_md := '[]'::jsonb;
    v_ord := null;
  else
    if v_qtype = 'truefalse' then
      if public.thimar_quran_bank_rand(v_seed, 990, 2) = 0 then
        v_tmp := v_opts[1];
        v_opts[1] := v_opts[2];
        v_opts[2] := v_tmp;
      end if;
      v_shuffled := v_opts;
    else
      if coalesce(array_length(v_opts, 1), 0) = 0 then
        for v_i in 1..60 loop
          exit when coalesce(array_length(v_opts, 1), 0) >= 3;
          v_tmp := (1 + public.thimar_quran_bank_rand(v_seed, 980 + v_i, greatest(4, v_sayahs)))::text;
          if v_tmp = v_correct or (v_tmp = any(v_opts)) then continue; end if;
          v_opts := v_opts || v_tmp;
        end loop;
      end if;
      if not (v_correct = any(v_opts)) then
        v_opts := array[v_correct] || v_opts;
      end if;
      /* موضع الإجابة مشفّر: نُدخل الإجابة في موضع عشوائي منتظم ١–٤. */
      v_j := 2;
      v_k := 1 + public.thimar_quran_bank_rand(v_seed, 991, 4);
      v_shuffled := array[]::text[];
      for v_i in 1..4 loop
        if v_i = v_k then
          v_shuffled := v_shuffled || v_opts[1];
        elsif v_j <= cardinality(v_opts) then
          v_shuffled := v_shuffled || v_opts[v_j];
          v_j := v_j + 1;
        end if;
      end loop;
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
             'key', case v_n when 1 then 'أ' when 2 then 'ب' when 3 then 'ج' else 'د' end,
             'text', v_shuffled[v_n],
             'order', v_n
           ) order by v_n), '[]'::jsonb)
      into v_md
      from generate_series(1, cardinality(v_shuffled)) as v_n;
    v_ord := array_position(v_shuffled, v_correct);
  end if;

  if v_ord is null and v_qtype <> 'order' then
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
    'words', v_words_json,
    'reference', v_ref,
    'source_kind', 'quran',
    'source_ref', v_sname || ':' || v_verse.ayah_number::text,
    'tags', jsonb_build_array('quran', 'bank', v_sub),
    'surah_number', v_surah,
    'ayah_start', v_verse.ayah_number,
    'ayah_end', v_verse.ayah_number,
    'juz_number', v_verse.juz_number,
    'correct_answer', v_correct,
    'correct_index', v_ord,
    'explanation', v_expl
  );
end;
$$;

revoke all on function public.thimar_quran_bank_build_surah(bigint)
  from public, anon, authenticated;
grant execute on function public.thimar_quran_bank_build_surah(bigint)
  to supabase_read_only_user;

-- ---------------------------------------------------------------------------
-- 4) Dispatcher: legacy region first, per-surah space after
-- ---------------------------------------------------------------------------
create or replace function public.thimar_quran_bank_build(p_slot bigint)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if p_slot is null or p_slot < 1 or p_slot > 1152000000 then
    raise exception 'INVALID_SLOT' using errcode = '22023';
  end if;
  if p_slot <= 12000000 then
    return public.thimar_quran_bank_build_legacy(p_slot);
  end if;
  return public.thimar_quran_bank_build_surah(p_slot);
end;
$$;

revoke all on function public.thimar_quran_bank_build(bigint)
  from public, anon, authenticated;
grant execute on function public.thimar_quran_bank_build(bigint)
  to supabase_read_only_user;

-- ---------------------------------------------------------------------------
-- 5) Total: report the new size and both regions
-- ---------------------------------------------------------------------------
create or replace function public.thimar_quran_bank_total()
returns jsonb language sql stable as $$
  select jsonb_build_object(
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
    'materialized', (select count(*) from public.thimar_quran_questions where approval in ('verified','approved')),
    'types', jsonb_build_array('mcq','complete','truefalse','order'),
    'note', 'slot -> question is deterministic; the answer stays hidden until the check RPC'
  )
$$;

-- ---------------------------------------------------------------------------
-- 6) Guest batch: add per-surah level scanning (server-side range, no guess)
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
  c_base constant bigint := 12000000;
  c_total constant bigint := 1152000000;
  c_per_level constant bigint := 1200000;
  c_surah_level constant bigint := 1000000;
  c_surah_space constant bigint := 10000000;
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
  v_level int := p_level;
  v_scan bigint;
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

  if p_surah is not null then
    /* النطاق القرآني للسورة والمستوى: نبدأ من أول فتحة في المستوى ونمرّ تتابعيًا. */
    if v_level is null then
      v_level := 1 + public.thimar_quran_bank_rand(p_surah::bigint * 10 + v_off, 71, 10);
    end if;
    v_first := c_base + (p_surah - 1) * c_surah_space + (v_level - 1) * c_surah_level + 1 + v_off;
    v_last := c_base + (p_surah - 1) * c_surah_space + v_level * c_surah_level;
    v_scan := v_first;
    while v_hits < v_lim and v_guard < v_lim * 40 and v_scan <= v_last loop
      v_guard := v_guard + 1;
      begin
        v_q := public.thimar_quran_bank_render(v_scan);
      exception when others then
        v_q := null;
      end;
      if v_q is not null
         and (p_qtype is null or v_q->>'qtype' = p_qtype)
         and (p_juz is null or (v_q->>'juz_number')::int = p_juz) then
        v_out := v_out || jsonb_build_array(v_q);
        v_hits := v_hits + 1;
      end if;
      v_scan := v_scan + 1;
    end loop;
    return jsonb_build_object(
      'questions', v_out,
      'limit', v_lim,
      'offset', v_off,
      'level', v_level,
      'surah', p_surah,
      'total', c_surah_level,
      'source', 'virtual',
      'region', 'surah'
    );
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
    'source', 'virtual',
    'region', 'all'
  );
end;
$$;

revoke all on function public.thimar_quran_bank_batch(text,int,text,int,int,boolean,int,int)
  from public;
grant execute on function public.thimar_quran_bank_batch(text,int,text,int,int,boolean,int,int)
  to anon, authenticated;

revoke all on function public.thimar_quran_bank_total() from public;
grant execute on function public.thimar_quran_bank_total() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7) Per-surah totals helper for the client (read-only, no answers)
-- ---------------------------------------------------------------------------
create or replace function public.thimar_quran_bank_surah_total(p_surah int)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'surah', greatest(1, least(114, p_surah)),
    'levels', 10,
    'perLevel', 1000000,
    'total', 10000000,
    'startSlot', 12000000 + (greatest(1, least(114, coalesce(p_surah, 1))) - 1)::bigint * 10000000 + 1,
    'verses', public.thimar_quran_bank_surah_verse_count(greatest(1, least(114, coalesce(p_surah, 1))))
  )
$$;

revoke all on function public.thimar_quran_bank_surah_total(int) from public;
grant execute on function public.thimar_quran_bank_surah_total(int) to anon, authenticated;
