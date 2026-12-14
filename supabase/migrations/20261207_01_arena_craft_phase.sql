-- ============================================================================
-- ثمار — تحدي الجماعة: وضع «اصنع الإجابة» التعاوني في الغرفة الخاصة
--
-- طُبِّقت على المشروع jbsvmpiwdwowizzfzlqr كخمس هجرات مرقّمة:
--   arena_craft_1_setup / 2_close / 3_close_reveal_begin / 4_state_api / 5_api_ops
--   و arena_craft_6_ai_reveal (كشف فوري عند إجابة كل البشر ولو وُجد AI)
--
--   * كل لاعب يكتب إجابة مموّهة غير صحيحة للسؤال (مرحلة craft).
--   * عندما يجهز الجميع تُبنى الخيارات من إجابات اللاعبين + الصحيحة (مرحلة answer).
--   * من يختار إجابة لاعب آخر يحصل صاحبها على ٦٠ نقطة.
--   * الذكاء الاصطناعي يكتب إجابة ويجيب في الخلفية.
-- لا يحذف أي بيانات قائمة.
-- ============================================================================

alter table public.thimar_arena_rooms
  add column if not exists phase text not null default 'answer';

create table if not exists public.thimar_arena_crafts (
  room_id        uuid not null references public.thimar_arena_rooms(id) on delete cascade,
  question_index int not null,
  user_id        text not null,
  body           text not null,
  points         int not null default 0,
  created_at     timestamptz not null default now(),
  primary key (room_id, question_index, user_id)
);
alter table public.thimar_arena_crafts enable row level security;
revoke all on table public.thimar_arena_crafts from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- فتح مرحلة الكتابة (٩٠ ثانية كحد أقصى) + إجابة الذكاء الاصطناعي
-- ---------------------------------------------------------------------------
create or replace function public.thimar_arena_open_craft(p_room_id uuid)
returns void language plpgsql volatile security definer
set search_path = public, pg_temp as $f$
declare v_room public.thimar_arena_rooms; v_q jsonb;
begin
  select * into v_room from public.thimar_arena_rooms where id = p_room_id for update;
  if v_room.id is null or v_room.status <> 'playing' or v_room.revealed then return; end if;
  v_q := v_room.questions -> v_room.current_index;
  update public.thimar_arena_rooms set phase = 'craft', revealed = false, reveal_at = null,
         question_started_at = now(), ends_at = now() + interval '90 seconds', updated_at = now()
   where id = p_room_id;
  insert into public.thimar_arena_crafts (room_id, question_index, user_id, body)
  select p_room_id, v_room.current_index, p.user_id,
    case when jsonb_array_length(coalesce(v_q->'options', '[]'::jsonb)) > 1
      then coalesce((select e from jsonb_array_elements_text(v_q->'options') e
                      where e <> coalesce(v_q->>'answer', '') limit 1), '')
      else coalesce((select string_agg(word, ' ' order by ord desc)
                      from regexp_split_to_table(coalesce(v_q->>'answer', ''), '\s+')
                           with ordinality as t(word, ord)), '') end
  from public.thimar_arena_players p
   where p.room_id = p_room_id and not p.kicked and p.user_id like 'ai-%'
  on conflict (room_id, question_index, user_id) do nothing;
  perform public.thimar_arena_craft_close(p_room_id, false);
end; $f$;
revoke all on function public.thimar_arena_open_craft(uuid) from public;

-- ---------------------------------------------------------------------------
-- إغلاق المرحلة: تحويل السؤال إلى اختيار من صناعة اللاعبين
-- ---------------------------------------------------------------------------
create or replace function public.thimar_arena_craft_close(p_room_id uuid, p_force boolean default false)
returns void language plpgsql volatile security definer
set search_path = public, pg_temp as $f$
declare v_room public.thimar_arena_rooms; v_q jsonb; v_missing int;
        v_extra jsonb; v_options jsonb; v_timer int;
begin
  select * into v_room from public.thimar_arena_rooms where id = p_room_id for update;
  if v_room.id is null or v_room.status <> 'playing' or v_room.revealed
     or coalesce(v_room.phase, 'answer') <> 'craft' then return; end if;
  select count(*) into v_missing from public.thimar_arena_players p
   where p.room_id = p_room_id and not p.kicked and p.user_id not like 'ai-%'
     and not exists (select 1 from public.thimar_arena_crafts c
                      where c.room_id = p_room_id and c.question_index = v_room.current_index
                        and c.user_id = p.user_id);
  if v_missing > 0 and not coalesce(p_force, false) then return; end if;
  v_q := v_room.questions -> v_room.current_index;
  select jsonb_agg(body) into v_extra from (
    select c.body from public.thimar_arena_crafts c
     where c.room_id = p_room_id and c.question_index = v_room.current_index
       and public.thimar_arena_norm(c.body) <> public.thimar_arena_norm(coalesce(v_q->>'answer', ''))
     group by c.body order by min(c.created_at) limit 3
  ) s;
  if v_extra is null or jsonb_array_length(v_extra) = 0 then
    update public.thimar_arena_rooms
       set questions = jsonb_set(jsonb_set(questions, array[v_room.current_index::text, 'type'], '"mcq"'::jsonb, true),
             array[v_room.current_index::text, 'options'], jsonb_build_array(coalesce(v_q->>'answer', '')), true),
           phase = 'answer', question_started_at = now(), ends_at = now(), updated_at = now()
     where id = p_room_id;
    perform public.thimar_arena_reveal(p_room_id);
    return;
  end if;
  select jsonb_agg(opt order by random()) into v_options from (
    select jsonb_array_elements_text(jsonb_build_array(coalesce(v_q->>'answer', '')) || v_extra) as opt
  ) t;
  v_timer := public.thimar_arena_timer(v_room.config, v_q);
  update public.thimar_arena_rooms
     set questions = jsonb_set(jsonb_set(questions, array[v_room.current_index::text, 'type'], '"mcq"'::jsonb, true),
           array[v_room.current_index::text, 'options'], v_options, true),
         phase = 'answer', question_started_at = now(),
         ends_at = now() + (v_timer || ' seconds')::interval,
         reveal_at = null, revealed = false, updated_at = now()
   where id = p_room_id;
end; $f$;
revoke all on function public.thimar_arena_craft_close(uuid, boolean) from public;

-- ---------------------------------------------------------------------------
-- الكشف: مرحلة craft تُغلق أولًا، ثم النقاط + مكافأة ٦٠ لصاحب الإجابة المختارة
-- (النسخة المطبّقة تعيد تعريف thimar_arena_reveal كاملة بنفس منطق
-- 20261206_01 مع إضافة الحارس والمكافأة أعلاه.)
-- ---------------------------------------------------------------------------
-- (نسخة reveal الكاملة سُجّلت في هجرات المشروع arena_craft_3_close_reveal_begin.)

-- ---------------------------------------------------------------------------
-- البدء: فتح مرحلة الكتابة إذا كان config.makeAnswer = true
-- (أُعيد تعريف thimar_arena_begin بنفس منطق 20261206 مع استدعاء open_craft.)

-- ---------------------------------------------------------------------------
-- الحالة: phase + crafts + حجب options في مرحلة الكتابة
-- (أُعيد تعريف thimar_arena_state مع الحقول phase/crafts وانتقال
--  craft → answer → reveal → السؤال التالي.)
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- الدالة الموحّدة: عملية craft + حارس مرحلة الإجابة + فتح المرحلة عند البدء
-- ---------------------------------------------------------------------------
do $migration$
declare d text;
begin
  select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) into d;
  if d is null or d = '' then raise exception 'thimar_arena_api missing'; end if;

  d := replace(d,
    'if v_op in (''state'',''answer'',''ready'',''leave'',''kick'',''start'',''config'',''questions'') then',
    'if v_op in (''state'',''answer'',''ready'',''leave'',''kick'',''start'',''config'',''questions'',''craft'') then');

  d := replace(d,
    'if v_room.status <> ''playing'' or v_room.revealed then raise exception ''NOT_ACCEPTING''',
    'if v_room.status <> ''playing'' or v_room.revealed or coalesce(v_room.phase,''answer'') <> ''answer'' then raise exception ''NOT_ACCEPTING''');

  d := replace(d,
    'where id = v_room.id; perform public.thimar_arena_bind_guest(p_token, v_room.id); return public.thimar_arena_state(v_room.id, v_me); end if; if v_op = ''answer'' then',
    'where id = v_room.id; if coalesce((v_room.config->>''makeAnswer'')::boolean, false) then perform public.thimar_arena_open_craft(v_room.id); end if; perform public.thimar_arena_bind_guest(p_token, v_room.id); return public.thimar_arena_state(v_room.id, v_me); end if; if v_op = ''answer'' then');

  if position('if v_op = ''craft'' then' in d) = 0 then
    d := replace(d,
      '  if v_op = ''state'' then perform public.thimar_arena_bind_guest(p_token, v_room.id); return public.thimar_arena_state(v_room.id, v_me); end if;',
      '  if v_op = ''craft'' then' || chr(10) ||
      '    if v_room.status <> ''playing'' or v_room.revealed or coalesce(v_room.phase,''answer'') <> ''craft'' then raise exception ''NOT_ACCEPTING'' using errcode = ''55000''; end if;' || chr(10) ||
      '    if coalesce((p_data->>''index'')::int, -1) <> v_room.current_index then raise exception ''STALE_QUESTION'' using errcode = ''55000''; end if;' || chr(10) ||
      '    v_choice := left(btrim(coalesce(p_data->>''choice'', '''')), 300);' || chr(10) ||
      '    if length(v_choice) < 2 then raise exception ''INVALID_CHOICE'' using errcode = ''22023''; end if;' || chr(10) ||
      '    insert into public.thimar_arena_crafts (room_id, question_index, user_id, body) values (v_room.id, v_room.current_index, v_me, v_choice) on conflict (room_id, question_index, user_id) do update set body = excluded.body;' || chr(10) ||
      '    perform public.thimar_arena_craft_close(v_room.id, false);' || chr(10) ||
      '    return public.thimar_arena_state(v_room.id, v_me);' || chr(10) ||
      '  end if;' || chr(10) ||
      '  if v_op = ''state'' then perform public.thimar_arena_bind_guest(p_token, v_room.id); return public.thimar_arena_state(v_room.id, v_me); end if;');
  end if;

  execute d;
end;
$migration$;

notify pgrst, 'reload schema';
