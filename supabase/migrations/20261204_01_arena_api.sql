-- ============================================================================
-- ثمار — تحدي الجماعة (Arena): غرف متعددة اللاعبين ٢–١٠ بمُنسّق خادمي
--
-- الأسئلة تُبنى من بنك معتمد في العميل وتُرسل عند إنشاء الغرفة، لكن:
--   * الوقت والكشف والتصحيح والنقاط كلها على الخادم (لا يثق بالعميل).
--   * لا يُعاد للاعب نص الإجابة الصحيحة قبل انتهاء وقت السؤال.
--   * لا وصول مباشر للجداول: كل شيء عبر دالة واحدة بجلسة موثقة.
--   * تحفظ نتائج المباريات النهائية للاعبين المشاركين فقط.
-- لا يحذف أي بيانات قائمة.
-- ============================================================================

create table if not exists public.thimar_arena_rooms (
  id                  uuid primary key default extensions.gen_random_uuid(),
  code                text not null unique,
  mode                text not null check (mode in ('public','private')),
  host_id             text not null references public.thimar_accounts(id) on delete cascade,
  status              text not null default 'waiting' check (status in ('waiting','playing','finished','cancelled')),
  config              jsonb not null,
  questions           jsonb not null,
  current_index       int not null default 0,
  revealed            boolean not null default false,
  reveal_at           timestamptz,
  question_started_at timestamptz,
  ends_at             timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists thimar_arena_rooms_open_idx
  on public.thimar_arena_rooms (mode, status, created_at);

create table if not exists public.thimar_arena_players (
  room_id     uuid not null references public.thimar_arena_rooms(id) on delete cascade,
  user_id     text not null references public.thimar_accounts(id) on delete cascade,
  name        text not null,
  ready       boolean not null default false,
  score       int not null default 0,
  correct     int not null default 0,
  wrong       int not null default 0,
  unanswered  int not null default 0,
  total_ms    bigint not null default 0,
  kicked      boolean not null default false,
  joined_at   timestamptz not null default now(),
  primary key (room_id, user_id)
);

create table if not exists public.thimar_arena_answers (
  room_id        uuid not null references public.thimar_arena_rooms(id) on delete cascade,
  user_id        text not null,
  question_index int not null,
  choice         text not null,
  correct        boolean not null default false,
  elapsed_ms     int not null default 0,
  points         int not null default 0,
  created_at     timestamptz not null default now(),
  primary key (room_id, user_id, question_index)
);

alter table public.thimar_arena_rooms enable row level security;
alter table public.thimar_arena_players enable row level security;
alter table public.thimar_arena_answers enable row level security;
revoke all on table public.thimar_arena_rooms from public, anon, authenticated;
revoke all on table public.thimar_arena_players from public, anon, authenticated;
revoke all on table public.thimar_arena_answers from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- مؤقّت السؤال الفعلي (الجولات السريعة أنصف وقتًا)
-- ---------------------------------------------------------------------------
create or replace function public.thimar_arena_timer(p_config jsonb, p_question jsonb)
returns int language plpgsql immutable
set search_path = public, pg_temp
as $$
declare v_timer int := greatest(5, least(60, coalesce((p_config->>'timer')::int, 20)));
begin
  if coalesce((p_question->>'special')::boolean, false) then
    v_timer := greatest(5, v_timer / 2);
  end if;
  return v_timer;
end;
$$;

-- ---------------------------------------------------------------------------
-- كشف السؤال: تصحيح ونقاط خادمية (مرة واحدة فقط)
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

  for v_answer in
    select * from public.thimar_arena_answers
     where room_id = p_room_id and question_index = v_room.current_index
  loop
    v_correct := v_answer.choice = (v_q->>'answer');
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

-- ---------------------------------------------------------------------------
-- بدء المباراة عندما يكون الجميع جاهزًا (٢ على الأقل)
-- ---------------------------------------------------------------------------
create or replace function public.thimar_arena_begin(p_room_id uuid)
returns void language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare v_room public.thimar_arena_rooms;
        v_count int;
        v_unready int;
begin
  select * into v_room from public.thimar_arena_rooms where id = p_room_id for update;
  if v_room.id is null or v_room.status <> 'waiting' then return; end if;
  select count(*), count(*) filter (where not ready)
    into v_count, v_unready
    from public.thimar_arena_players where room_id = p_room_id and not kicked;
  if v_count >= 2 and v_unready = 0 then
    update public.thimar_arena_rooms
       set status = 'playing',
           current_index = 0,
           revealed = false,
           reveal_at = null,
           question_started_at = now(),
           ends_at = now() + (public.thimar_arena_timer(config, questions->0) || ' seconds')::interval,
           updated_at = now()
     where id = p_room_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- حالة الغرفة كما يراها لاعب (بلا إجابة قبل الكشف)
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
      'special', coalesce((v_q->>'special')::boolean, false)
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
             'id', p.user_id, 'name', p.name, 'score', p.score,
             'correct', p.correct, 'wrong', p.wrong, 'unanswered', p.unanswered,
             'avgMs', case when p.correct + p.wrong > 0 then round(p.total_ms::numeric / (p.correct + p.wrong))::int else 0 end
           ) order by p.score desc, p.correct desc, p.total_ms asc, p.joined_at asc), '[]'::jsonb)
      into v_ranking
      from public.thimar_arena_players p
     where p.room_id = p_room_id and not p.kicked;
  end if;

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
      'isHost', v_room.host_id = p_me
    ),
    'players', v_players
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- واجهة واحدة لكل عمليات اللعب (الخادم هو الحكم)
-- ---------------------------------------------------------------------------
create or replace function public.thimar_arena_api(p_token text, p_op text, p_data jsonb)
returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_require_session(p_token);
  v_op text := lower(coalesce(p_op, ''));
  v_mode text := coalesce(p_data->>'mode', 'private');
  v_code text := upper(btrim(coalesce(p_data->>'code', '')));
  v_name text := left(coalesce(nullif(btrim(p_data->>'name'), ''), 'لاعب'), 40);
  v_config jsonb := coalesce(p_data->'config', '{}'::jsonb);
  v_questions jsonb := p_data->'questions';
  v_capacity int;
  v_room public.thimar_arena_rooms;
  v_count int;
  v_next text;
  v_i int;
  v_answer public.thimar_arena_answers;
  v_choice text;
  v_elapsed int;
  v_history jsonb;
begin
  if v_op = '' then raise exception 'UNKNOWN_OP' using errcode = '22023'; end if;

  if v_op = 'create' then
    if not public.thimar_rate_hit('arena:' || v_me, 40, interval '1 hour') then
      raise exception 'TOO_MANY_ATTEMPTS' using errcode = '42901';
    end if;
    perform public.thimar_rate_fail('arena:' || v_me);
    if v_mode not in ('public', 'private') then
      raise exception 'INVALID_MODE' using errcode = '22023';
    end if;
    v_capacity := greatest(2, least(10, coalesce((v_config->>'capacity')::int, 4)));
    v_config := jsonb_set(v_config, '{capacity}', to_jsonb(v_capacity), true);

    if v_mode = 'public' then
      select r.* into v_room
        from public.thimar_arena_rooms r
       where r.mode = 'public' and r.status = 'waiting'
         and (select count(*) from public.thimar_arena_players p
               where p.room_id = r.id and not p.kicked) < coalesce((r.config->>'capacity')::int, 4)
       order by r.created_at
       limit 1
       for update skip locked;
      if v_room.id is not null then
        insert into public.thimar_arena_players (room_id, user_id, name)
        values (v_room.id, v_me, v_name)
        on conflict (room_id, user_id) do update set kicked = false, name = excluded.name;
        perform public.thimar_arena_begin(v_room.id);
        return public.thimar_arena_state(v_room.id, v_me);
      end if;
    end if;

    if v_questions is null or jsonb_typeof(v_questions) <> 'array'
       or jsonb_array_length(v_questions) < 1 or jsonb_array_length(v_questions) > 20 then
      raise exception 'INVALID_QUESTIONS' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_questions) e
       where jsonb_typeof(e) <> 'object'
          or coalesce(length(e->>'prompt'), 0) < 3
          or coalesce(length(e->>'answer'), 0) < 1
          or jsonb_typeof(e->'options') <> 'array'
          or jsonb_array_length(e->'options') > 8
    ) then
      raise exception 'INVALID_QUESTIONS' using errcode = '22023';
    end if;

    for v_i in 1..10 loop
      v_code := upper(substr(md5(random()::text || clock_timestamp()::text || v_i::text), 1, 6));
      exit when not exists (select 1 from public.thimar_arena_rooms where code = v_code);
    end loop;

    insert into public.thimar_arena_rooms (code, mode, host_id, config, questions)
    values (v_code, v_mode, v_me, v_config, v_questions)
    returning * into v_room;

    insert into public.thimar_arena_players (room_id, user_id, name)
    values (v_room.id, v_me, v_name);

    return public.thimar_arena_state(v_room.id, v_me);
  end if;

  if v_op = 'join' then
    if v_code !~ '^[A-Z0-9]{4,8}$' then raise exception 'CODE_REQUIRED' using errcode = '22023'; end if;
    if not public.thimar_rate_hit('arena-join:' || v_me, 80, interval '1 hour') then
      raise exception 'TOO_MANY_ATTEMPTS' using errcode = '42901';
    end if;
    perform public.thimar_rate_fail('arena-join:' || v_me);
    select * into v_room from public.thimar_arena_rooms where code = v_code for update;
    if v_room.id is null then raise exception 'ROOM_NOT_FOUND' using errcode = 'P0002'; end if;
    if v_room.status <> 'waiting' then raise exception 'ROOM_NOT_WAITING' using errcode = '55000'; end if;
    if exists (select 1 from public.thimar_arena_players
                where room_id = v_room.id and user_id = v_me and kicked) then
      raise exception 'KICKED' using errcode = '42501';
    end if;
    select count(*) into v_count from public.thimar_arena_players
      where room_id = v_room.id and not kicked;
    if v_count >= coalesce((v_room.config->>'capacity')::int, 4)
       and not exists (select 1 from public.thimar_arena_players
                        where room_id = v_room.id and user_id = v_me) then
      raise exception 'ROOM_FULL' using errcode = '54000';
    end if;
    insert into public.thimar_arena_players (room_id, user_id, name)
    values (v_room.id, v_me, v_name)
    on conflict (room_id, user_id) do update set name = excluded.name, kicked = false;
    return public.thimar_arena_state(v_room.id, v_me);
  end if;

  if v_op = 'state' or v_op = 'answer' or v_op = 'ready' or v_op = 'leave'
     or v_op = 'kick' or v_op = 'start' or v_op = 'config' or v_op = 'questions' then
    if v_code = '' then raise exception 'CODE_REQUIRED' using errcode = '22023'; end if;
    select * into v_room from public.thimar_arena_rooms where code = v_code for update;
    if v_room.id is null then raise exception 'ROOM_NOT_FOUND' using errcode = 'P0002'; end if;
    if not exists (select 1 from public.thimar_arena_players
                    where room_id = v_room.id and user_id = v_me and not kicked) then
      raise exception 'NOT_IN_ROOM' using errcode = '42501';
    end if;
  end if;

  if v_op = 'state' then
    return public.thimar_arena_state(v_room.id, v_me);
  end if;

  if v_op = 'ready' then
    if v_room.status <> 'waiting' then raise exception 'ROOM_NOT_WAITING' using errcode = '55000'; end if;
    update public.thimar_arena_players set ready = coalesce((p_data->>'ready')::boolean, true)
     where room_id = v_room.id and user_id = v_me;
    perform public.thimar_arena_begin(v_room.id);
    return public.thimar_arena_state(v_room.id, v_me);
  end if;

  if v_op = 'kick' then
    if v_room.host_id <> v_me then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
    if v_room.status <> 'waiting' then raise exception 'ROOM_NOT_WAITING' using errcode = '55000'; end if;
    if v_code = '' or coalesce(p_data->>'userId', '') in ('', v_me) then
      raise exception 'INVALID_TARGET' using errcode = '22023';
    end if;
    update public.thimar_arena_players set kicked = true
     where room_id = v_room.id and user_id = p_data->>'userId';
    return public.thimar_arena_state(v_room.id, v_me);
  end if;

  if v_op = 'leave' then
    delete from public.thimar_arena_players
     where room_id = v_room.id and user_id = v_me;
    if v_room.host_id = v_me then
      select user_id into v_next from public.thimar_arena_players
       where room_id = v_room.id and not kicked order by joined_at limit 1;
      if v_next is null then
        update public.thimar_arena_rooms set status = 'cancelled', updated_at = now() where id = v_room.id;
      else
        update public.thimar_arena_rooms set host_id = v_next, updated_at = now() where id = v_room.id;
      end if;
    end if;
    return jsonb_build_object('ok', true);
  end if;

  if v_op = 'config' then
    if v_room.host_id <> v_me then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
    if v_room.status <> 'waiting' then raise exception 'ROOM_NOT_WAITING' using errcode = '55000'; end if;
    v_capacity := greatest(2, least(10, coalesce((v_config->>'capacity')::int, 4)));
    v_config := jsonb_set(v_config, '{capacity}', to_jsonb(v_capacity), true);
    update public.thimar_arena_rooms set config = v_config, updated_at = now() where id = v_room.id;
    return public.thimar_arena_state(v_room.id, v_me);
  end if;

  if v_op = 'questions' then
    if v_room.host_id <> v_me then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
    if v_room.status <> 'waiting' then raise exception 'ROOM_NOT_WAITING' using errcode = '55000'; end if;
    if v_questions is null or jsonb_typeof(v_questions) <> 'array'
       or jsonb_array_length(v_questions) < 1 or jsonb_array_length(v_questions) > 20 then
      raise exception 'INVALID_QUESTIONS' using errcode = '22023';
    end if;
    update public.thimar_arena_rooms set questions = v_questions, updated_at = now() where id = v_room.id;
    return public.thimar_arena_state(v_room.id, v_me);
  end if;

  if v_op = 'start' then
    if v_room.host_id <> v_me then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
    if v_room.status <> 'waiting' then raise exception 'ROOM_NOT_WAITING' using errcode = '55000'; end if;
    select count(*) into v_count from public.thimar_arena_players
      where room_id = v_room.id and not kicked;
    if v_count < 2 then raise exception 'NEED_PLAYERS' using errcode = '55000'; end if;
    update public.thimar_arena_rooms
       set status = 'playing', current_index = 0, revealed = false, reveal_at = null,
           question_started_at = now(),
           ends_at = now() + (public.thimar_arena_timer(config, questions->0) || ' seconds')::interval,
           updated_at = now()
     where id = v_room.id;
    return public.thimar_arena_state(v_room.id, v_me);
  end if;

  if v_op = 'answer' then
    if v_room.status <> 'playing' or v_room.revealed then raise exception 'NOT_ACCEPTING' using errcode = '55000'; end if;
    if coalesce((p_data->>'index')::int, -1) <> v_room.current_index then
      raise exception 'STALE_QUESTION' using errcode = '55000';
    end if;
    if v_room.ends_at is not null and now() > v_room.ends_at + interval '2 seconds' then
      raise exception 'TIME_UP' using errcode = '55000';
    end if;
    if exists (select 1 from public.thimar_arena_answers
                where room_id = v_room.id and user_id = v_me
                  and question_index = v_room.current_index) then
      raise exception 'DUPLICATE_ANSWER' using errcode = '23505';
    end if;
    v_choice := left(coalesce(p_data->>'choice', ''), 2000);
    if v_choice = '' then raise exception 'INVALID_CHOICE' using errcode = '22023'; end if;
    v_elapsed := greatest(0, least(coalesce((p_data->>'elapsedMs')::int, 0), 120000));
    insert into public.thimar_arena_answers (room_id, user_id, question_index, choice, elapsed_ms)
    values (v_room.id, v_me, v_room.current_index, v_choice, v_elapsed);
    if (select count(*) from public.thimar_arena_players where room_id = v_room.id and not kicked)
       <= (select count(*) from public.thimar_arena_answers
            where room_id = v_room.id and question_index = v_room.current_index) then
      perform public.thimar_arena_reveal(v_room.id);
    end if;
    return public.thimar_arena_state(v_room.id, v_me);
  end if;

  if v_op = 'history' then
    select coalesce(jsonb_agg(m), '[]'::jsonb) into v_history from (
      select jsonb_build_object(
        'id', r.id, 'code', r.code, 'mode', r.mode,
        'at', extract(epoch from r.updated_at),
        'config', r.config,
        'players', (
          select coalesce(jsonb_agg(jsonb_build_object(
                   'name', p.name, 'score', p.score, 'correct', p.correct,
                   'wrong', p.wrong, 'unanswered', p.unanswered) order by p.score desc, p.correct desc),
                 '[]'::jsonb)
            from public.thimar_arena_players p
           where p.room_id = r.id and not p.kicked
        ),
        'mine', (
          select jsonb_build_object(
                   'score', p.score, 'correct', p.correct, 'wrong', p.wrong,
                   'unanswered', p.unanswered,
                   'rank', 1 + (select count(*) from public.thimar_arena_players q
                                 where q.room_id = r.id and not q.kicked
                                   and (q.score > p.score
                                        or (q.score = p.score and q.correct > p.correct)
                                        or (q.score = p.score and q.correct = p.correct and q.total_ms < p.total_ms))))
            from public.thimar_arena_players p
           where p.room_id = r.id and p.user_id = v_me and not p.kicked
        )
      ) as m
      from public.thimar_arena_rooms r
      where r.status = 'finished'
        and exists (select 1 from public.thimar_arena_players p
                     where p.room_id = r.id and p.user_id = v_me and not p.kicked)
      order by r.updated_at desc
      limit 20
    ) s;
    return jsonb_build_object('history', v_history);
  end if;

  raise exception 'UNKNOWN_OP' using errcode = '22023';
end;
$$;

revoke all on function public.thimar_arena_timer(jsonb, jsonb) from public;
revoke all on function public.thimar_arena_reveal(uuid) from public;
revoke all on function public.thimar_arena_begin(uuid) from public;
revoke all on function public.thimar_arena_state(uuid, text) from public;
revoke all on function public.thimar_arena_api(text, text, jsonb) from public;
grant execute on function public.thimar_arena_api(text, text, jsonb) to anon, authenticated;
