-- ============================================================================
-- ثمار — تحدي الجماعة: المباراة العامة التلقائية ومنافس الذكاء الاصطناعي
--
-- * المباراة العامة: عدد المتسابقين تلقائي (حتى ٥٠) ولا يختاره المستخدم.
-- * لا تبدأ تلقائيًا عند انضمام لاعب ثانٍ؛ يبدأها المضيف بعد مهلة الانتظار
--   فيلعب الجميع نفس الأسئلة في الوقت نفسه.
-- * إن لم يوجد خصم بشري: يضاف منافس ذكاء اصطناعي ويبدأ مع المضيف.
-- * إجابات «اكتب» تُقارن بلا تشكيل ولا همزات ولا مسافات، والذكاء الاصطناعي
--   يجيب عن السؤال عند الكشف (٧٠٪ بحد أقصى للصواب).
-- لا يحذف أي بيانات قائمة.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- توحيد نص الإجابة العربية (للأسئلة النصية «اكتب»)
-- ---------------------------------------------------------------------------
create or replace function public.thimar_arena_norm(p_text text)
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select regexp_replace(
           translate(lower(coalesce(p_text, '')), 'أإآٱىةًٌٍَُِّْـٰ', 'اااايه'),
           '[^0-9A-Za-zء-ي]', '', 'g')
$$;
revoke all on function public.thimar_arena_norm(text) from public;

-- ---------------------------------------------------------------------------
-- الكشف: تصحيح نصّي للأسئلة المكتوبة + إجابات منافس الذكاء الاصطناعي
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
           when random() < 0.7 then coalesce(v_q->>'answer', '')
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
-- ترقيع الدالة الموحّدة: سعة تلقائية للمباراة العامة + بدء بمنافس AI
-- ---------------------------------------------------------------------------
do $migration$
declare d text;
begin
  select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) into d;
  if d is null or d = '' then
    raise exception 'thimar_arena_api missing';
  end if;

  /* المباراة العامة: لا نبدأ تلقائيًا عند انضمام لاعب ثانٍ (ليلعب الجميع معًا). */
  d := replace(d,
    'avatar = excluded.avatar; perform public.thimar_arena_begin(v_room.id); perform public.thimar_arena_bind_guest(p_token, v_room.id);',
    'avatar = excluded.avatar; perform public.thimar_arena_bind_guest(p_token, v_room.id);');

  /* السعة: تلقائية (٥٠) في المباراة العامة، ويختارها المضيف في الخاصة. */
  d := replace(d,
    'v_capacity := greatest(2, least(10, coalesce((v_config->>''capacity'')::int, 4))); v_config := jsonb_set(v_config, ''{capacity}'', to_jsonb(v_capacity), true); if v_mode = ''public'' then',
    'v_capacity := case when v_mode = ''public'' then 50 else greatest(2, least(50, coalesce((v_config->>''capacity'')::int, 4))) end; v_config := jsonb_set(v_config, ''{capacity}'', to_jsonb(v_capacity), true); if v_mode = ''public'' then');

  d := replace(d,
    'if v_room.status <> ''waiting'' then raise exception ''ROOM_NOT_WAITING'' using errcode = ''55000''; end if; v_capacity := greatest(2, least(10, coalesce((v_config->>''capacity'')::int, 4)));',
    'if v_room.status <> ''waiting'' then raise exception ''ROOM_NOT_WAITING'' using errcode = ''55000''; end if; v_capacity := greatest(2, least(50, coalesce((v_config->>''capacity'')::int, 4)));');

  /* البدء ضد الذكاء الاصطناعي عندما لا يوجد خصم بشري. */
  d := replace(d,
    'select count(*) into v_count from public.thimar_arena_players where room_id = v_room.id and not kicked; if v_count < 2 then raise exception ''NEED_PLAYERS'' using errcode = ''55000''; end if; update public.thimar_arena_rooms set status = ''playing'',',
    'select count(*) into v_count from public.thimar_arena_players where room_id = v_room.id and not kicked; if v_count < 2 and v_room.mode = ''public'' and coalesce((p_data->>''ai'')::boolean, false) then insert into public.thimar_arena_players (room_id, user_id, name, avatar, ready) values (v_room.id, ''ai-'' || v_room.id::text, ''خصم الذكاء الاصطناعي'', ''lantern'', true) on conflict (room_id, user_id) do nothing; select count(*) into v_count from public.thimar_arena_players where room_id = v_room.id and not kicked; end if; if v_count < 2 then raise exception ''NEED_PLAYERS'' using errcode = ''55000''; end if; update public.thimar_arena_rooms set status = ''playing'',');

  execute d;
end;
$migration$;

-- إعادة تحميل مخطط PostgREST ليتعرّف على الدوال المحدّثة.
notify pgrst, 'reload schema';
