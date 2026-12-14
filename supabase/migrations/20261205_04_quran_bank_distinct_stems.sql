-- ============================================================================
-- THIMAR — QURAN BANK: distinct stems for every slot
-- Replaces the builder from 20261205_03_quran_bank_10m.sql:
--   * order questions carry their shuffled words in the stem and in `words`,
--   * the old "ayah count of a surah" template (only 114 possible stems)
--     becomes a word-position question tied to one specific ayah,
--   * every stem now embeds the ayah text or its shuffled words, so two slots
--     almost never share the same (stem, answer) pair.
-- Answers stay inside the builder; options are still hash-shuffled per slot.
-- ============================================================================

create or replace function public.thimar_quran_bank_build(p_slot bigint)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  c_per_level constant int := 1200000;
  c_total constant bigint := 12000000;
  v_level int; v_local int; v_tpl int; v_seed bigint; v_count int; v_idx int;
  v_verse public.thimar_quran_bank_verse_index;
  v_other public.thimar_quran_bank_verse_index;
  v_words text[]; v_shuffled text[]; v_wc int; v_cut int; v_pos int;
  v_prompt text; v_correct text; v_expl text; v_ref text;
  v_qtype text := 'mcq'; v_sub text := 'verse-surah'; v_ans text; v_claimed text;
  v_sname text; v_sayahs int; v_tmp text; v_i int; v_j int; v_k int;
  v_tail2 text; v_w2 text; v_c2 int;
  v_opts text[] := array[]::text[];
  v_md jsonb := '[]'::jsonb;
  v_opt_words jsonb := '[]'::jsonb;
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

  select surah_name_ar, ayah_count into v_sname, v_sayahs
    from public.thimar_quran_metadata where surah_number = v_verse.surah_number;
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
      v_claimed := v_sname; v_ans := 'صح';
    else
      select surah_name_ar into v_claimed from public.thimar_quran_metadata
       where surah_number = 1 + public.thimar_quran_bank_rand(v_seed, 32, 114) limit 1;
      if v_claimed is null or v_claimed = v_sname then
        v_claimed := v_sname; v_ans := 'صح';
      else
        v_ans := 'خطأ';
      end if;
    end if;
    v_prompt := 'هل هذه الآية من سورة ' || v_claimed || '؟' || E'\n«' || v_verse.text_canonical || '»';
    v_correct := v_ans;
    v_expl := case when v_ans = 'صح'
      then 'نعم، هي من ' || v_sname || '.'
      else 'لا، هي من ' || v_sname || ' لا من ' || v_claimed || '.' end;
    v_opts := array['صح', 'خطأ'];
  end if;

  -- template 4: order the words; the shuffled words are the stem itself
  if v_tpl = 4 and v_wc >= 3 then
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
    v_prompt := 'رتّب هذه الكلمات لتكوين آية من سورة ' || v_sname || ':' || E'\n' ||
                array_to_string(v_shuffled, ' · ');
    v_expl := 'ترتيب الآية: «' || v_verse.text_canonical || '».';
    v_opt_words := to_jsonb(v_shuffled);
    v_opts := array[]::text[];
  end if;

  -- template 5: which word is at position N of this ayah?
  if v_tpl = 5 and v_wc >= 4 then
    v_qtype := 'mcq';
    v_sub := 'verse-word-pick';
    v_pos := 1 + public.thimar_quran_bank_rand(v_seed, 51, v_wc);
    v_correct := v_words[v_pos];
    v_prompt := 'ما الكلمة رقم ' || v_pos::text || ' في هذه الآية؟' || E'\n«' || v_verse.text_canonical || '»';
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
    select text_canonical into v_correct from public.thimar_quran_bank_verse_index
     where surah_number = v_verse.surah_number and ayah_number = v_verse.ayah_number + 1;
    if v_correct is not null then
      v_prompt := 'ما الآية التي تلي هذه الآية في سورة ' || v_sname || '؟' || E'\n«' || v_verse.text_canonical || '»';
    else
      select text_canonical into v_correct from public.thimar_quran_bank_verse_index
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
      select text_canonical into v_tmp from public.thimar_quran_bank_verse_index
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

  -- finalise options: 4 shuffled options (2 for true/false), none for order
  if v_qtype = 'order' then
    v_md := '[]'::jsonb;
    v_k := 0;
  else
    if v_qtype <> 'truefalse' then
      for v_i in 1..60 loop
        exit when coalesce(array_length(v_opts, 1), 0) >= 3;
        if v_sub in ('verse-juz','verse-word-position','verse-ayah-number') then
          v_tmp := (1 + public.thimar_quran_bank_rand(v_seed, 950 + v_i, 120))::text;
        else
          select surah_name_ar into v_tmp from public.thimar_quran_metadata
           where surah_number = 1 + public.thimar_quran_bank_rand(v_seed, 950 + v_i, 114) limit 1;
        end if;
        if v_tmp is null or v_tmp = v_correct or (v_tmp = any(v_opts)) then continue; end if;
        v_opts := v_opts || v_tmp;
      end loop;
      v_opts := array[v_correct] || v_opts;
    end if;

    if v_qtype = 'truefalse' then
      /* صح/خطأ: خياران فقط — ترتيب مشفّر حتى لا يكون موضع «صح» ثابتًا. */
      if public.thimar_quran_bank_rand(v_seed, 990, 2) = 0 then
        v_tmp := v_opts[1];
        v_opts[1] := v_opts[2];
        v_opts[2] := v_tmp;
      end if;
    else
      /* موضع الإجابة مشفّر: نُدخل الإجابة في موضع عشوائي منتظم ١–٤. */
      v_j := 2;
      v_k := 1 + public.thimar_quran_bank_rand(v_seed, 991, 4);
      v_md := '[]'::jsonb;
      for v_i in 1..4 loop
        if v_i = v_k then
          v_md := v_md || to_jsonb(v_opts[1]);
        else
          v_md := v_md || to_jsonb(v_opts[v_j]);
          v_j := v_j + 1;
        end if;
      end loop;
    end if;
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
    'id', 'qbank:' || p_slot::text, 'slot', p_slot, 'category', 'quran',
    'subcategory', v_sub, 'difficulty', v_level, 'qtype', v_qtype,
    'prompt', v_prompt, 'options', v_md, 'words', v_opt_words, 'reference', v_ref,
    'source_kind', 'quran', 'source_ref', v_sname || ':' || v_verse.ayah_number::text,
    'tags', jsonb_build_array('quran', 'bank', v_sub),
    'surah_number', v_verse.surah_number, 'ayah_start', v_verse.ayah_number,
    'ayah_end', v_verse.ayah_number, 'juz_number', v_verse.juz_number,
    'correct_answer', v_correct, 'correct_index', v_k, 'explanation', v_expl
  );
end;
$$;

revoke all on function public.thimar_quran_bank_build(bigint) from public, anon, authenticated;
grant execute on function public.thimar_quran_bank_build(bigint) to supabase_read_only_user;
