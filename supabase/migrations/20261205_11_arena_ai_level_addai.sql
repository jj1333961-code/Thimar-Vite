-- ============================================================================
-- ثمار — تحدي الجماعة: إضافة منافس ذكاء اصطناعي في الغرفة الخاصة
--                     + واقعية إجابات الذكاء الاصطناعي حسب المستوى
-- لا يحذف أي بيانات قائمة.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- الكشف: إجابات الذكاء الاصطناعي حسب مستوى الغرفة (بدل ٧٠٪ الثابتة)
-- ---------------------------------------------------------------------------
create or replace function public.thimar_arena_reveal(p_room_id uuid)
returns void language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.thimar_arena_rooms;
  v_q jsonb;
  v_special boolean;
  v_timer int;
  v_answer public.thimar_arena_answers;
  v_correct boolean;
  v_elapsed int;
  v_points int;
begin
  select * into v_room from public.thimar_arena_rooms where id = p_room_id for update;
  if v_room.id is null or v_room.status <> 'playing' or v_room.revealed then
    return;
  end if;
  v_q := v_room.questions -> v_room.current_index;
  v_special := coalesce((v_q->>'special')::boolean, false);
  v_timer := public.thimar_arena_timer(v_room.config, v_q);

  /* منافس الذكاء الاصطناعي يجيب تلقائيًا عن السؤال الحالي. */
  insert into public.thimar_arena_answers (room_id, user_id, question_index, choice, elapsed_ms)
  select p_room_id, p.user_id, v_room.current_index,
         case
           when random() < (case coalesce(v_room.config->>'difficulty', 'intermediate')
                              when 'beginner' then 0.5
                              when 'easy' then 0.6
                              when 'intermediate' then 0.7
                              when 'advanced' then 0.82
                              else 0.92 end)
             then coalesce(v_q->>'answer', '')
           when jsonb_array_length(coalesce(v_q->'options', '[]'::jsonb)) > 1 then coalesce((
             select e from jsonb_array_elements_text(v_q->'options') e
              where e <> coalesce(v_q->>'answer', '') limit 1
           ), '')
           else ''
         end,
         greatest(0, floor(random() * v_timer * 700)::int)
    from public.thimar_arena_players p
   where p.room_id = p_room_id and not p.kicked and p.user_id like 'ai-%'
     and not exists (
       select 1 from public.thimar_arena_answers a
        where a.room_id = p_room_id and a.user_id = p.user_id
          and a.question_index = v_room.current_index
     );

  for v_answer in
    select * from public.thimar_arena_answers
     where room_id = p_room_id and question_index = v_room.current_index
  loop
    v_correct := case
      when coalesce(v_q->>'type', '') = 'write'
        then public.thimar_arena_norm(v_answer.choice) = public.thimar_arena_norm(v_q->>'answer')
      else v_answer.choice = (v_q->>'answer')
    end;
    v_elapsed := greatest(0, least(v_answer.elapsed_ms, v_timer * 1000));
    if v_correct then
      v_points := round(
        (100 + 50 * (1 - v_elapsed::numeric / (v_timer * 1000)))
        * (case when v_special then 1.5 else 1 end)
      )::int;
    else
      v_points := 0;
    end if;
    update public.thimar_arena_answers
       set correct = v_correct, points = v_points
     where room_id = p_room_id and user_id = v_answer.user_id
       and question_index = v_room.current_index;
    update public.thimar_arena_players
       set score = score + v_points,
           correct = correct + (case when v_correct then 1 else 0 end),
           wrong = wrong + (case when v_correct then 0 else 1 end),
           total_ms = total_ms + v_elapsed
     where room_id = p_room_id and user_id = v_answer.user_id;
  end loop;

  update public.thimar_arena_players p
     set unanswered = p.unanswered + 1
   where p.room_id = p_room_id and not p.kicked
     and not exists (
       select 1 from public.thimar_arena_answers a
        where a.room_id = p_room_id and a.user_id = p.user_id
          and a.question_index = v_room.current_index
     );

  update public.thimar_arena_rooms
     set revealed = true, reveal_at = now(), updated_at = now()
   where id = p_room_id;
end;
$$;
revoke all on function public.thimar_arena_reveal(uuid) from public;

-- ---------------------------------------------------------------------------
-- ترقيع الدالة الموحّدة: عملية «addai» (منافس AI في الغرفة الخاصة)
-- ---------------------------------------------------------------------------
do $migration$
declare d text;
begin
  select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) into d;
  if d is null or d = '' then
    raise exception 'thimar_arena_api missing';
  end if;

  if position('addai' in d) = 0 then
    d := replace(d,
      'if v_op = ''state'' then',
      'if v_op = ''addai'' then
    if v_code = '''' then raise exception ''CODE_REQUIRED'' using errcode = ''22023''; end if;
    select * into v_room from public.thimar_arena_rooms where code = v_code for update;
    if v_room.id is null then raise exception ''ROOM_NOT_FOUND'' using errcode = ''P0002''; end if;
    if v_room.mode <> ''private'' then raise exception ''PRIVATE_ONLY'' using errcode = ''22023''; end if;
    if v_room.host_id <> v_me then raise exception ''FORBIDDEN'' using errcode = ''42501''; end if;
    if v_room.status <> ''waiting'' then raise exception ''ROOM_NOT_WAITING'' using errcode = ''55000''; end if;
    if not exists (select 1 from public.thimar_arena_players where room_id = v_room.id and user_id = v_me and not kicked) then
      raise exception ''NOT_IN_ROOM'' using errcode = ''42501'';
    end if;
    if (select count(*) from public.thimar_arena_players where room_id = v_room.id and not kicked and user_id like ''ai-%'') >= 5 then
      raise exception ''TOO_MANY_AI'' using errcode = ''54000'';
    end if;
    insert into public.thimar_arena_players (room_id, user_id, name, avatar, ready)
    values (v_room.id, ''ai-'' || substr(md5(random()::text || v_room.id::text || clock_timestamp()::text), 1, 12), ''منافس الذكاء الاصطناعي'', ''lantern'', true)
    on conflict (room_id, user_id) do nothing;
    return public.thimar_arena_state(v_room.id, v_me);
  end if;
  if v_op = ''state'' then');
  end if;

  execute d;
end;
$migration$;

notify pgrst, 'reload schema';
