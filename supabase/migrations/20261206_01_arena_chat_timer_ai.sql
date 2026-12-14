-- ============================================================================
-- ثمار — تحدي الجماعة: دردشة المتسابقين + وقت تلقائي حسب طول الآيات
--                  + ذكاء اصطناعي بمستويات واقعية + حالة أغنى
-- لا يحذف أي بيانات قائمة.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- جدول رسائل الدردشة (لا وصول مباشر: كل شيء عبر الدالة الموحّدة)
-- ---------------------------------------------------------------------------
create table if not exists public.thimar_arena_messages (
  id         uuid primary key default extensions.gen_random_uuid(),
  room_id    uuid not null references public.thimar_arena_rooms(id) on delete cascade,
  user_id    text not null,
  name       text not null,
  avatar     text,
  body       text not null,
  created_at timestamptz not null default now()
);

create index if not exists thimar_arena_messages_room_idx
  on public.thimar_arena_messages (room_id, created_at);

alter table public.thimar_arena_messages enable row level security;
revoke all on table public.thimar_arena_messages from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- المؤقّت: يحترم وقت السؤال المحسوب من طول الآيات (seconds) مع حدود آمنة
-- ---------------------------------------------------------------------------
create or replace function public.thimar_arena_timer(p_config jsonb, p_question jsonb)
returns int language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  v_base int := greatest(5, least(60, coalesce((p_config->>'timer')::int, 20)));
  v_seconds int;
begin
  if p_question is not null and (p_question ? 'seconds')
     and (p_question->>'seconds') ~ '^[0-9]+$' then
    v_seconds := least(120, greatest(5, (p_question->>'seconds')::int));
  else
    v_seconds := v_base;
    if coalesce((p_question->>'special')::boolean, false) then
      v_seconds := greatest(5, v_seconds / 2);
    end if;
  end if;
  return v_seconds;
end;
$$;
revoke all on function public.thimar_arena_timer(jsonb, jsonb) from public;

-- ---------------------------------------------------------------------------
-- الكشف: إجابات الذكاء الاصطناعي حسب المستوى (دقة وسرعة لكل مستوى)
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
  v_level text;
  v_accuracy numeric := 0.69;
  v_low numeric := 0.32;
  v_high numeric := 0.68;
begin
  select * into v_room from public.thimar_arena_rooms where id = p_room_id for update;
  if v_room.id is null or v_room.status <> 'playing' or v_room.revealed then
    return;
  end if;
  v_q := v_room.questions -> v_room.current_index;
  v_special := coalesce((v_q->>'special')::boolean, false);
  v_timer := public.thimar_arena_timer(v_room.config, v_q);

  v_level := coalesce(nullif(v_room.config->>'difficulty', ''), 'intermediate');
  v_accuracy := case v_level
    when 'beginner' then 0.42
    when 'easy' then 0.56
    when 'intermediate' then 0.69
    when 'advanced' then 0.83
    else 0.95 end;
  v_low := case v_level
    when 'beginner' then 0.50
    when 'easy' then 0.42
    when 'intermediate' then 0.32
    when 'advanced' then 0.22
    else 0.12 end;
  v_high := case v_level
    when 'beginner' then 0.92
    when 'easy' then 0.80
    when 'intermediate' then 0.68
    when 'advanced' then 0.50
    else 0.34 end;

  /* منافس الذكاء الاصطناعي يجيب تلقائيًا عن السؤال الحالي. */
  insert into public.thimar_arena_answers (room_id, user_id, question_index, choice, elapsed_ms)
  select p_room_id, p.user_id, v_room.current_index,
         case
           when random() < v_accuracy
             then coalesce(v_q->>'answer', '')
           when jsonb_array_length(coalesce(v_q->'options', '[]'::jsonb)) > 1 then coalesce((
             select e from jsonb_array_elements_text(v_q->'options') e
              where e <> coalesce(v_q->>'answer', '') limit 1
           ), '')
           /* إجابة خاطئة مكتوبة: الكلمات بترتيب معكوس بدل إجابة فارغة. */
           else coalesce((
             select string_agg(word, ' ' order by ord desc)
               from regexp_split_to_table(coalesce(v_q->>'answer', ''), '\s+') with ordinality as t(word, ord)
           ), '')
         end,
         greatest(0, floor(random() * v_timer * 1000 * (v_low + random() * (v_high - v_low)))::int)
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
-- الحالة: تشمل الدردشة، ووقت السؤال، والأفاتار في الترتيب
-- ---------------------------------------------------------------------------
create or replace function public.thimar_arena_state(p_room_id uuid, p_me text)
returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.thimar_arena_rooms;
  v_players jsonb;
  v_results jsonb := '[]'::jsonb;
  v_ranking jsonb := '[]'::jsonb;
  v_chat jsonb := '[]'::jsonb;
  v_question jsonb;
  v_q jsonb;
  v_remaining int := 0;
  v_timer int;
begin
  select * into v_room from public.thimar_arena_rooms where id = p_room_id;
  if v_room.id is null then raise exception 'ROOM_NOT_FOUND' using errcode = 'P0002'; end if;
  if not exists (
    select 1 from public.thimar_arena_players
     where room_id = p_room_id and user_id = p_me and not kicked
  ) then
    raise exception 'NOT_IN_ROOM' using errcode = '42501';
  end if;

  if v_room.status = 'playing' and not v_room.revealed and v_room.ends_at is not null and now() >= v_room.ends_at then
    perform public.thimar_arena_reveal(p_room_id);
    select * into v_room from public.thimar_arena_rooms where id = p_room_id;
  end if;

  if v_room.status = 'playing' and v_room.revealed and v_room.reveal_at is not null
     and now() >= v_room.reveal_at + interval '6 seconds' then
    if v_room.current_index + 1 >= jsonb_array_length(v_room.questions) then
      update public.thimar_arena_rooms set status = 'finished', updated_at = now() where id = p_room_id;
    else
      update public.thimar_arena_rooms
         set current_index = current_index + 1,
             revealed = false,
             reveal_at = null,
             question_started_at = now(),
             ends_at = now() + (public.thimar_arena_timer(config, questions->(current_index+1)) || ' seconds')::interval,
             updated_at = now()
       where id = p_room_id;
    end if;
    select * into v_room from public.thimar_arena_rooms where id = p_room_id;
  end if;

  v_q := v_room.questions -> v_room.current_index;
  v_timer := public.thimar_arena_timer(v_room.config, v_q);
  if v_room.status = 'playing' and not v_room.revealed and v_room.ends_at is not null then
    v_remaining := greatest(0, ceil(extract(epoch from (v_room.ends_at - now())))::int);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.user_id,
           'name', p.name,
           'avatar', p.avatar,
           'ready', p.ready,
           'score', p.score,
           'correct', p.correct,
           'wrong', p.wrong,
           'unanswered', p.unanswered,
           'avgMs', case when p.correct + p.wrong > 0 then round(p.total_ms::numeric / (p.correct + p.wrong))::int else 0 end,
           'isHost', p.user_id = v_room.host_id,
           'me', p.user_id = p_me,
           'kicked', p.kicked
         ) order by p.joined_at), '[]'::jsonb)
    into v_players
    from public.thimar_arena_players p
   where p.room_id = p_room_id and not p.kicked;

  if v_q is not null then
    v_question := jsonb_build_object(
      'id', v_q->>'id',
      'category', v_q->>'category',
      'difficulty', v_q->>'difficulty',
      'type', v_q->>'type',
      'prompt', v_q->>'prompt',
      'options', coalesce(v_q->'options', '[]'::jsonb),
      'words', coalesce(v_q->'words', '[]'::jsonb),
      'special', coalesce((v_q->>'special')::boolean, false),
      'numeric', coalesce((v_q->>'numeric')::boolean, false),
      'seconds', v_timer
    );
    if v_room.revealed then
      v_question := v_question || jsonb_build_object(
        'answer', v_q->>'answer',
        'explanation', v_q->>'explanation',
        'reference', v_q->>'reference'
      );
    end if;
  end if;

  if v_room.revealed then
    select coalesce(jsonb_agg(jsonb_build_object(
             'userId', p.user_id,
             'name', p.name,
             'avatar', p.avatar,
             'choice', coalesce(a.choice, ''),
             'correct', coalesce(a.correct, false),
             'points', coalesce(a.points, 0),
             'elapsedMs', coalesce(a.elapsed_ms, 0),
             'answered', a.user_id is not null
           ) order by p.joined_at), '[]'::jsonb)
      into v_results
      from public.thimar_arena_players p
      left join public.thimar_arena_answers a
        on a.room_id = p_room_id and a.user_id = p.user_id
       and a.question_index = v_room.current_index
     where p.room_id = p_room_id and not p.kicked;
  end if;

  if v_room.status = 'finished' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', p.user_id, 'name', p.name, 'avatar', p.avatar, 'score', p.score,
             'correct', p.correct, 'wrong', p.wrong, 'unanswered', p.unanswered,
             'avgMs', case when p.correct + p.wrong > 0 then round(p.total_ms::numeric / (p.correct + p.wrong))::int else 0 end
           ) order by p.score desc, p.correct desc, p.total_ms asc, p.joined_at asc), '[]'::jsonb)
      into v_ranking
      from public.thimar_arena_players p
     where p.room_id = p_room_id and not p.kicked;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id,
           'userId', m.user_id,
           'name', m.name,
           'avatar', m.avatar,
           'text', m.body,
           'at', m.created_at
         ) order by m.created_at), '[]'::jsonb)
    into v_chat
    from (
      select * from public.thimar_arena_messages
       where room_id = p_room_id
       order by created_at desc
       limit 60
    ) m;

  return jsonb_build_object(
    'room', jsonb_build_object(
      'id', v_room.id,
      'code', v_room.code,
      'mode', v_room.mode,
      'status', v_room.status,
      'hostId', v_room.host_id,
      'config', v_room.config,
      'index', v_room.current_index,
      'total', jsonb_array_length(v_room.questions),
      'revealed', v_room.revealed,
      'timer', v_timer,
      'remaining', v_remaining,
      'endsAt', v_room.ends_at,
      'serverNow', extract(epoch from now()),
      'question', v_question,
      'results', v_results,
      'ranking', v_ranking,
      'chat', v_chat,
      'isHost', v_room.host_id = p_me
    ),
    'players', v_players
  );
end;
$$;
revoke all on function public.thimar_arena_state(uuid, text) from public;

-- ---------------------------------------------------------------------------
-- عملية الدردشة في الدالة الموحّدة
-- ---------------------------------------------------------------------------
do $migration$
declare d text;
begin
  select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) into d;
  if d is null or d = '' then
    raise exception 'thimar_arena_api missing';
  end if;

  if position('''chat''' in d) = 0 then
    d := replace(d,
      'if v_op = ''state'' then',
      'if v_op = ''chat'' then
    declare
      v_text text := left(btrim(coalesce(p_data->>''text'', '''')), 240);
      v_player public.thimar_arena_players;
      v_recent int;
    begin
      if v_code = '''' then raise exception ''CODE_REQUIRED'' using errcode = ''22023''; end if;
      select * into v_room from public.thimar_arena_rooms where code = v_code;
      if v_room.id is null then raise exception ''ROOM_NOT_FOUND'' using errcode = ''P0002''; end if;
      select * into v_player from public.thimar_arena_players
        where room_id = v_room.id and user_id = v_me and not kicked;
      if v_player.user_id is null then raise exception ''NOT_IN_ROOM'' using errcode = ''42501''; end if;
      if v_room.status = ''cancelled'' then raise exception ''ROOM_CLOSED'' using errcode = ''55000''; end if;
      if length(v_text) < 1 then raise exception ''EMPTY_MESSAGE'' using errcode = ''22023''; end if;
      select count(*) into v_recent from public.thimar_arena_messages
        where room_id = v_room.id and user_id = v_me and created_at > now() - interval ''20 seconds'';
      if v_recent >= 10 then raise exception ''CHAT_TOO_FAST'' using errcode = ''54000''; end if;
      insert into public.thimar_arena_messages (room_id, user_id, name, avatar, body)
      values (v_room.id, v_me, left(coalesce(v_player.name, ''لاعب''), 40), v_player.avatar, v_text);
      return public.thimar_arena_state(v_room.id, v_me);
    end;
  end if;
  if v_op = ''state'' then');
  end if;

  execute d;
end;
$migration$;

notify pgrst, 'reload schema';
