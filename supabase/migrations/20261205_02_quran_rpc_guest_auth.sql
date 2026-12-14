-- THIMAR ARENA — INFINITE QURAN QUESTION BANK
-- Phase 9 follow-up: guest-accessible Quran RPCs must authenticate via arena identity
-- (thimar_arena_identity), not thimar_require_session, so guest tokens work.
-- Additive only. No existing files/tables/RPCs modified except the two new versioned functions.

-- Replace thimar_quran_question_batch to use thimar_arena_identity
create or replace function public.thimar_quran_question_batch(
  p_token text,
  p_surah int default null,
  p_juz int default null,
  p_difficulty int default null,
  p_qtype text default null,
  p_limit int default 50,
  p_offset int default 0,
  p_exclude_ids uuid[] default null,
  p_random boolean default false
) returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_arena_identity(p_token);
  v_rows jsonb;
  v_lim int := greatest(1, least(200, coalesce(p_limit, 50)));
  v_off int := greatest(0, coalesce(p_offset, 0));
begin
  if p_surah is not null and (p_surah < 1 or p_surah > 114) then raise exception 'INVALID_SURAH' using errcode='22023'; end if;
  if p_juz is not null and (p_juz < 1 or p_juz > 30) then raise exception 'INVALID_JUZ' using errcode='22023'; end if;
  if p_difficulty is not null and (p_difficulty < 1 or p_difficulty > 10) then raise exception 'INVALID_DIFFICULTY' using errcode='22023'; end if;
  if p_qtype is not null and p_qtype not in ('mcq','truefalse','complete','order','tafsir','challenge') then raise exception 'INVALID_QTYPE' using errcode='22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id, 'category', q.category, 'subcategory', q.subcategory, 'difficulty', q.difficulty,
    'qtype', q.qtype, 'prompt', q.prompt, 'reference', q.reference, 'source_kind', q.source_kind,
    'source_ref', q.source_ref, 'tags', q.tags, 'surah_number', q.surah_number, 'juz_number', q.juz_number,
    'page_number', q.page_number, 'options', q.options
  ) order by q.ord), '[]'::jsonb) into v_rows
    from (
      select q.id, q.category, q.subcategory, q.difficulty, q.qtype, q.prompt, q.reference,
             q.source_kind, q.source_ref, q.tags, q.surah_number, q.juz_number, q.page_number,
             (select coalesce(jsonb_agg(jsonb_build_object('key',o.option_key,'text',o.option_text,'order',o.display_order) order by o.display_order), '[]'::jsonb)
                from public.thimar_quran_options o where o.question_id=q.id) as options,
             case when p_random then random() else 0::float end as ord
        from public.thimar_quran_questions q
       where q.approval in ('verified','approved')
         and (p_surah is null or q.surah_number = p_surah)
         and (p_juz is null or q.juz_number = p_juz)
         and (p_difficulty is null or q.difficulty = p_difficulty)
         and (p_qtype is null or q.qtype = p_qtype)
         and (p_exclude_ids is null or not (q.id = any(p_exclude_ids)))
       order by case when p_random then random() else 0::float end
       limit v_lim offset v_off
    ) q;
  return jsonb_build_object('questions', v_rows, 'limit', v_lim, 'offset', v_off);
end;
$$;

create or replace function public.thimar_quran_answer_check(
  p_token text,
  p_question_id uuid,
  p_answer text,
  p_room_code text default null
) returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_arena_identity(p_token);
  v_correct text; v_expl text; v_ok boolean;
  v_room_id uuid;
begin
  if p_room_code is not null then
    select id into v_room_id from public.thimar_arena_rooms where code = p_room_code;
    if v_room_id is null then raise exception 'ROOM_NOT_FOUND' using errcode='P0002'; end if;
    if not exists (select 1 from public.thimar_arena_players where room_id=v_room_id and user_id=v_me) then
      raise exception 'NOT_IN_ROOM' using errcode='42501';
    end if;
  end if;
  select correct_answer, explanation into v_correct, v_expl
    from public.thimar_quran_questions
   where id = p_question_id and approval in ('verified','approved');
  if v_correct is null then raise exception 'QUESTION_NOT_FOUND' using errcode='P0002'; end if;
  v_ok := lower(btrim(p_answer)) = lower(btrim(v_correct));
  return jsonb_build_object('correct', v_ok, 'questionId', p_question_id,
                            'explanation', case when v_ok then v_expl else null end);
end;
$$;

revoke all on function public.thimar_quran_question_batch(text,int,int,int,text,int,int,uuid[],boolean) from public;
grant execute on function public.thimar_quran_question_batch(text,int,int,int,text,int,int,uuid[],boolean) to anon, authenticated;
revoke all on function public.thimar_quran_answer_check(text,uuid,text,text) from public;
grant execute on function public.thimar_quran_answer_check(text,uuid,text,text) to anon, authenticated;
