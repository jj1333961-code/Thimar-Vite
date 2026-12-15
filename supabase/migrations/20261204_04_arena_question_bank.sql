-- ============================================================================
-- ثمار — بنك الأسئلة للتحدي (Arena): بنية قابلة للتوسع بلا حد أقصى
-- إصدار نهائي (security): لا تسريب إجابات، rate-limit، ربط الأسئلة بالمباراة.
-- لا يحذف أي بيانات قائمة. add-only.
-- ============================================================================

-- 0) جدول allowlist للمسؤولين.
create table if not exists public.thimar_arena_admins (
  guest_id    text primary key,
  granted_by  text,
  granted_at  timestamptz not null default now()
);
alter table public.thimar_arena_admins enable row level security;
revoke all on table public.thimar_arena_admins from public, anon, authenticated;

-- 0b) Rate-limit tracking for answer checks (prevent enumeration).
create table if not exists public.thimar_arena_answer_attempts (
  guest_id     text not null,
  question_id  uuid not null references public.thimar_arena_questions(id) on delete cascade,
  attempts     int not null default 0,
  window_start timestamptz not null default now(),
  primary key (guest_id, question_id)
);
alter table public.thimar_arena_answer_attempts enable row level security;
revoke all on table public.thimar_arena_answer_attempts from public, anon, authenticated;

-- 0c) Room-question linkage (which questions belong to a match).
create table if not exists public.thimar_arena_match_questions (
  room_id     uuid not null references public.thimar_arena_rooms(id) on delete cascade,
  question_id uuid not null references public.thimar_arena_questions(id) on delete cascade,
  primary key (room_id, question_id)
);
alter table public.thimar_arena_match_questions enable row level security;
revoke all on table public.thimar_arena_match_questions from public, anon, authenticated;

-- 1) جدول الأسئلة (append-only, no count caps).
create table if not exists public.thimar_arena_questions (
  id            uuid primary key default extensions.gen_random_uuid(),
  category      text not null check (category in ('quran','tuhfa','islamic')),
  subcategory   text,
  difficulty    int not null check (difficulty between 1 and 5),
  qtype         text not null check (qtype in ('mcq','truefalse','complete','order','rule','challenge')),
  prompt        text not null,
  options       jsonb not null default '[]'::jsonb,
  answer        text not null,
  explanation   text not null,
  reference     text not null,
  source_kind   text not null check (source_kind in ('quran','tuhfa','islamic','generated','curated')),
  source_ref    text not null,
  tags          text[] not null default '{}',
  approval      text not null default 'draft' check (approval in ('draft','verified','approved','rejected')),
  verified_by   text,
  verified_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  dup_key       text generated always as (
    category || '::' || lower(regexp_replace(prompt, '\\s+', ' ', 'g')) || '::' || lower(btrim(answer))
  ) stored
);

create index if not exists thimar_arena_questions_cat_diff_idx
  on public.thimar_arena_questions (category, difficulty, approval);
create index if not exists thimar_arena_questions_approval_idx
  on public.thimar_arena_questions (approval, created_at);
create index if not exists thimar_arena_questions_dup_idx
  on public.thimar_arena_questions (dup_key);

create unique index if not exists thimar_arena_questions_unique_approved
  on public.thimar_arena_questions (dup_key)
  where approval in ('verified','approved');

alter table public.thimar_arena_questions enable row level security;
revoke all on table public.thimar_arena_questions from public, anon, authenticated;

-- 2) INSERT: always draft. Validate all fields + payload size. Safe difficulty cast.
create or replace function public.thimar_arena_question_insert(
  p_token text,
  p_questions jsonb
) returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_require_session(p_token);
  v_inserted int := 0;
  v_skipped int := 0;
  v_item jsonb;
  v_dup text;
  v_diff int;
  v_arr_len int;
begin
  if jsonb_typeof(p_questions) <> 'array' then
    raise exception 'INVALID_QUESTIONS' using errcode = '22023';
  end if;
  v_arr_len := jsonb_array_length(p_questions);
  if v_arr_len < 1 or v_arr_len > 500 then
    raise exception 'PAYLOAD_SIZE' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_questions) loop
    -- field validation
    if v_item->>'category' not in ('quran','tuhfa','islamic') then v_skipped := v_skipped+1; continue; end if;
    -- safe difficulty cast
    if v_item->>'difficulty' is not null and v_item->>'difficulty' !~ '^[1-5]$' then v_skipped := v_skipped+1; continue; end if;
    v_diff := coalesce((v_item->>'difficulty')::int, 3);
    if v_diff not between 1 and 5 then v_skipped := v_skipped+1; continue; end if;
    if v_item->>'qtype' not in ('mcq','truefalse','complete','order','rule','challenge') then v_skipped := v_skipped+1; continue; end if;
    if v_item->>'source_kind' not in ('quran','tuhfa','islamic','generated','curated') then v_skipped := v_skipped+1; continue; end if;
    if coalesce(length(v_item->>'prompt'),0) < 3 or coalesce(length(v_item->>'prompt'),0) > 2000
       or coalesce(length(v_item->>'answer'),0) < 1 or coalesce(length(v_item->>'answer'),0) > 500
       or coalesce(length(v_item->>'reference'),0) < 3 or coalesce(length(v_item->>'reference'),0) > 500
       or coalesce(length(v_item->>'explanation'),0) < 3 or coalesce(length(v_item->>'explanation'),0) > 4000
       or coalesce(length(v_item->>'source_ref'),0) < 1 or coalesce(length(v_item->>'source_ref'),0) > 500 then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_dup := (v_item->>'category') || '::' || lower(regexp_replace(v_item->>'prompt','\\s+',' ','g')) || '::' || lower(btrim(v_item->>'answer'));
    if exists (select 1 from public.thimar_arena_questions q where q.dup_key = v_dup and q.approval in ('verified','approved')) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    -- ALWAYS insert as draft; ignore any client-supplied approval.
    insert into public.thimar_arena_questions
      (category, subcategory, difficulty, qtype, prompt, options, answer, explanation, reference,
       source_kind, source_ref, tags, approval)
    values
      (v_item->>'category',
       v_item->>'subcategory',
       v_diff,
       v_item->>'qtype',
       v_item->>'prompt',
       coalesce(v_item->'options','[]'::jsonb),
       v_item->>'answer',
       v_item->>'explanation',
       v_item->>'reference',
       v_item->>'source_kind',
       v_item->>'source_ref',
       coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(v_item->'tags','[]'::jsonb)) t(x)), '{}'),
       'draft');
    v_inserted := v_inserted + 1;
  end loop;
  return jsonb_build_object('inserted', v_inserted, 'skipped', v_skipped);
end;
$$;

-- 3) APPROVE: admin-only.
create or replace function public.thimar_arena_question_approve(
  p_token text,
  p_ids uuid[],
  p_approval text
) returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_require_session(p_token);
  v_count int;
begin
  if not exists (select 1 from public.thimar_arena_admins where guest_id = v_me) then
    raise exception 'PERMISSION_DENIED: admin only' using errcode = '42501';
  end if;
  if p_approval not in ('draft','verified','approved','rejected') then
    raise exception 'INVALID_APPROVAL' using errcode = '22023';
  end if;
  update public.thimar_arena_questions
     set approval = p_approval, updated_at = now(),
         verified_by = case when p_approval in ('verified','approved') then v_me else verified_by end,
         verified_at = case when p_approval in ('verified','approved') then now() else verified_at end
   where id = any(p_ids);
  get diagnostics v_count = row_count;
  return jsonb_build_object('updated', v_count);
end;
$$;

-- 4) BATCH: guest-facing, NO answer, NO explanation (answers server-side only).
create or replace function public.thimar_arena_question_batch(
  p_token text,
  p_category text,
  p_difficulty int,
  p_limit int,
  p_offset int
) returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_require_session(p_token);
  v_rows jsonb;
begin
  select coalesce(jsonb_agg(q order by q.created_at), '[]'::jsonb) into v_rows
    from (
      select id, category, subcategory, difficulty, qtype, prompt, options, reference, source_kind, source_ref, tags
        from public.thimar_arena_questions
       where (p_category is null or category = p_category)
         and (p_difficulty is null or difficulty = p_difficulty)
         and approval in ('verified','approved')
       order by created_at
       limit greatest(1, least(200, coalesce(p_limit, 50)))
       offset greatest(0, coalesce(p_offset, 0))
    ) q;
  return jsonb_build_object('questions', v_rows, 'limit', p_limit, 'offset', p_offset);
end;
$$;

-- 4b) PUBLIC delivery: questions WITHOUT answer/explanation.
create or replace function public.thimar_arena_question_public(
  p_token text,
  p_ids uuid[]
) returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_require_session(p_token);
  v_rows jsonb;
begin
  select coalesce(jsonb_agg(q), '[]'::jsonb) into v_rows
    from (
      select id, category, subcategory, difficulty, qtype, prompt, options, reference, source_kind, source_ref, tags
        from public.thimar_arena_questions
       where id = any(p_ids)
         and approval in ('verified','approved')
    ) q;
  return jsonb_build_object('questions', v_rows);
end;
$$;

-- 4c) SERVER-AUTHORITATIVE answer check with rate limiting + match restriction + explanation after submit.
create or replace function public.thimar_arena_answer_check(
  p_token text,
  p_question_id uuid,
  p_answer text,
  p_room_code text default null
) returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_require_session(p_token);
  v_correct text;
  v_expl text;
  v_ok boolean;
  v_attempts int;
  v_window timestamptz;
  v_room_id uuid;
begin
  -- rate limit: max 3 attempts per question per user per hour
  insert into public.thimar_arena_answer_attempts (guest_id, question_id, attempts, window_start)
  values (v_me, p_question_id, 0, now())
  on conflict (guest_id, question_id) do nothing;

  select attempts, window_start into v_attempts, v_window
    from public.thimar_arena_answer_attempts
   where guest_id = v_me and question_id = p_question_id;

  if v_window < now() - interval '1 hour' then
    update public.thimar_arena_answer_attempts
       set attempts = 0, window_start = now()
     where guest_id = v_me and question_id = p_question_id;
    v_attempts := 0;
  end if;

  if v_attempts >= 3 then
    raise exception 'RATE_LIMITED' using errcode = 'P0001';
  end if;

  -- optional match restriction
  if p_room_code is not null then
    select id into v_room_id from public.thimar_arena_rooms where code = p_room_code;
    if v_room_id is null then
      raise exception 'ROOM_NOT_FOUND' using errcode = 'P0002';
    end if;
    -- caller must be a member of that room
    if not exists (select 1 from public.thimar_arena_players where room_id = v_room_id and user_id = v_me) then
      raise exception 'NOT_IN_ROOM' using errcode = '42501';
    end if;
    -- question must be registered to that match
    if not exists (select 1 from public.thimar_arena_match_questions where room_id = v_room_id and question_id = p_question_id) then
      raise exception 'QUESTION_NOT_IN_MATCH' using errcode = 'P0002';
    end if;
  end if;

  select answer, explanation into v_correct, v_expl
    from public.thimar_arena_questions
   where id = p_question_id and approval in ('verified','approved');

  if v_correct is null then
    raise exception 'QUESTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- increment attempts
  update public.thimar_arena_answer_attempts
     set attempts = attempts + 1
   where guest_id = v_me and question_id = p_question_id;

  v_ok := lower(btrim(p_answer)) = lower(btrim(v_correct));
  return jsonb_build_object('correct', v_ok, 'questionId', p_question_id,
                            'explanation', case when v_ok then v_expl else null end);
end;
$$;

-- 4d) Register questions for a match (host only).
create or replace function public.thimar_arena_register_questions(
  p_token text,
  p_room_code text,
  p_question_ids uuid[]
) returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_require_session(p_token);
  v_room_id uuid;
  v_is_host boolean;
  v_inserted int := 0;
  v_qid uuid;
begin
  select id, (host_id = v_me) into v_room_id, v_is_host
    from public.thimar_arena_rooms where code = p_room_code;
  if v_room_id is null then
    raise exception 'ROOM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not v_is_host then
    raise exception 'NOT_HOST' using errcode = '42501';
  end if;
  if p_question_ids is null or array_length(p_question_ids,1) is null then
    return jsonb_build_object('registered', 0);
  end if;
  foreach v_qid in array p_question_ids loop
    insert into public.thimar_arena_match_questions (room_id, question_id)
    values (v_room_id, v_qid)
    on conflict do nothing;
    v_inserted := v_inserted + 1;
  end loop;
  return jsonb_build_object('registered', v_inserted);
end;
$$;

-- 5) COUNTS (session required).
create or replace function public.thimar_arena_question_counts(p_token text)
returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_require_session(p_token);
  v_rows jsonb;
begin
  select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows from (
    select category, difficulty, approval, count(*)::int as cnt
      from public.thimar_arena_questions
     group by category, difficulty, approval
     order by category, difficulty, approval
  ) r;
  return jsonb_build_object('counts', v_rows);
end;
$$;

-- 5b) Admin-only list (full data including answer).
create or replace function public.thimar_arena_question_admin_list(
  p_token text,
  p_approval text,
  p_limit int,
  p_offset int
) returns jsonb language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_require_session(p_token);
  v_rows jsonb;
begin
  if not exists (select 1 from public.thimar_arena_admins where guest_id = v_me) then
    raise exception 'PERMISSION_DENIED: admin only' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(q order by q.created_at), '[]'::jsonb) into v_rows
    from (
      select id, category, subcategory, difficulty, qtype, prompt, options, answer, explanation, reference, source_kind, source_ref, tags, approval
        from public.thimar_arena_questions
       where (p_approval is null or approval = p_approval)
       order by created_at
       limit greatest(1, least(200, coalesce(p_limit, 50)))
       offset greatest(0, coalesce(p_offset, 0))
    ) q;
  return jsonb_build_object('questions', v_rows);
end;
$$;

-- Grants
revoke all on function public.thimar_arena_question_insert(text, jsonb) from public;
revoke all on function public.thimar_arena_question_batch(text, text, int, int, int) from public;
revoke all on function public.thimar_arena_question_public(text, uuid[]) from public;
revoke all on function public.thimar_arena_answer_check(text, uuid, text, text) from public;
revoke all on function public.thimar_arena_register_questions(text, text, uuid[]) from public;
revoke all on function public.thimar_arena_question_approve(text, uuid[], text) from public;
revoke all on function public.thimar_arena_question_counts(text) from public;
revoke all on function public.thimar_arena_question_admin_list(text, text, int, int) from public;

grant execute on function public.thimar_arena_question_insert(text, jsonb) to anon, authenticated;
grant execute on function public.thimar_arena_question_batch(text, text, int, int, int) to anon, authenticated;
grant execute on function public.thimar_arena_question_public(text, uuid[]) to anon, authenticated;
grant execute on function public.thimar_arena_answer_check(text, uuid, text, text) to anon, authenticated;
grant execute on function public.thimar_arena_register_questions(text, text, uuid[]) to anon, authenticated;
grant execute on function public.thimar_arena_question_approve(text, uuid[], text) to anon, authenticated;
grant execute on function public.thimar_arena_question_counts(text) to anon, authenticated;
grant execute on function public.thimar_arena_question_admin_list(text, text, int, int) to anon, authenticated;
