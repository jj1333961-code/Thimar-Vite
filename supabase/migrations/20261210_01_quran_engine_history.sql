-- ============================================================================
-- THIMAR QURAN AI ENGINE — SERVER-SIDE HISTORY, ATOMIC ASSIGNMENT, VALIDATION
-- Additive migration. Does not modify existing tables/RPCs.
-- ============================================================================

-- 1) Per-user seen question tracking (authoritative, survives reinstall/device change).
create table if not exists public.thimar_quran_user_seen (
  user_id        text not null,
  question_key   text not null,
  question_source text not null default 'virtual',
  level          int,
  qtype          text,
  seen_at        timestamptz not null default now(),
  primary key (user_id, question_key)
);

create index if not exists thimar_quran_user_seen_user_idx
  on public.thimar_quran_user_seen (user_id, seen_at desc);
create index if not exists thimar_quran_user_seen_key_idx
  on public.thimar_quran_user_seen (question_key);

alter table public.thimar_quran_user_seen enable row level security;
revoke all on table public.thimar_quran_user_seen from public, anon, authenticated;

-- 2) Record seen keys (idempotent, upsert).
create or replace function public.thimar_quran_seen_record(
  p_token text,
  p_keys  text[],
  p_source text default 'virtual',
  p_level  int default null,
  p_qtype  text default null
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_arena_identity(p_token);
  v_key text;
  v_inserted int := 0;
begin
  if p_keys is null or array_length(p_keys, 1) is null then
    return jsonb_build_object('recorded', 0, 'user', v_me);
  end if;
  foreach v_key in array p_keys loop
    if v_key is null or btrim(v_key) = '' then continue; end if;
    insert into public.thimar_quran_user_seen (user_id, question_key, question_source, level, qtype)
    values (v_me, v_key, coalesce(p_source, 'virtual'), p_level, p_qtype)
    on conflict (user_id, question_key) do nothing;
    if found then v_inserted := v_inserted + 1; end if;
  end loop;
  return jsonb_build_object('recorded', v_inserted, 'submitted', array_length(p_keys, 1), 'user', v_me);
end;
$$;

revoke all on function public.thimar_quran_seen_record(text, text[], text, int, text) from public;
grant execute on function public.thimar_quran_seen_record(text, text[], text, int, text) to anon, authenticated;

-- 3) List seen keys for a user (cross-device restore).
create or replace function public.thimar_quran_seen_list(
  p_token text,
  p_limit int default 5000
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_arena_identity(p_token);
  v_keys text[];
  v_count int;
begin
  select array_agg(question_key order by seen_at desc) into v_keys
    from (
      select question_key, seen_at
        from public.thimar_quran_user_seen
       where user_id = v_me
       order by seen_at desc
       limit greatest(1, least(50000, coalesce(p_limit, 5000)))
    ) t;
  select count(*) into v_count from public.thimar_quran_user_seen where user_id = v_me;
  return jsonb_build_object('keys', coalesce(to_jsonb(v_keys), '[]'::jsonb), 'count', v_count, 'user', v_me);
end;
$$;

revoke all on function public.thimar_quran_seen_list(text, int) from public;
grant execute on function public.thimar_quran_seen_list(text, int) to anon, authenticated;

-- 4) Atomic assignment of a batch of virtual-bank questions, excluding seen ones.
--    Uses advisory transaction lock per user for concurrency safety.
create or replace function public.thimar_quran_assign_batch(
  p_token  text,
  p_level  int default null,
  p_qtype  text default null,
  p_limit  int default 25,
  p_random boolean default true
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  c_total constant bigint := 1152000000;
  c_per_level constant bigint := 1200000; -- legacy; virtual layout uses 1200000 per level for first 10
  v_me text := public.thimar_arena_identity(p_token);
  v_lim int := greatest(1, least(100, coalesce(p_limit, 25)));
  v_lvl int := coalesce(p_level, 1);
  v_lvl_clamped int := greatest(1, least(10, v_lvl));
  v_first bigint;
  v_last bigint;
  v_slot bigint;
  v_out jsonb := '[]'::jsonb;
  v_q jsonb;
  v_hits int := 0;
  v_guard int := 0;
  v_seen_keys text[];
  v_recorded text[] := array[]::text[];
  v_slot_key text;
begin
  if p_level is not null and (p_level < 1 or p_level > 10) then
    raise exception 'INVALID_LEVEL' using errcode = '22023';
  end if;
  if p_qtype is not null and p_qtype not in ('mcq','truefalse','complete','order','write','error','mutashabihat','tafsir','challenge','rule','numbers') then
    raise exception 'INVALID_QTYPE' using errcode = '22023';
  end if;

  -- Serialize concurrent assignments for the same user.
  perform pg_advisory_xact_lock(hashtext('thimar_quran_assign:' || v_me));

  -- Load this user's seen keys (cap to keep memory sane).
  select array_agg(question_key) into v_seen_keys
    from (
      select question_key from public.thimar_quran_user_seen
       where user_id = v_me
       order by seen_at desc
       limit 200000
    ) t;

  -- Determine slot range for the requested level.
  if p_level is null then
    v_first := 1;
    v_last := c_total;
  else
    v_first := (p_level - 1) * c_per_level + 1;
    v_last := v_first + c_per_level - 1;
  end if;

  if coalesce(p_random, true) then
    v_first := v_first + floor(random() * greatest(1, (v_last - v_first + 1) / 2))::bigint;
  end if;

  v_slot := v_first;
  while v_hits < v_lim and v_guard < v_lim * 500 and v_slot <= v_last loop
    v_guard := v_guard + 1;
    begin
      v_q := public.thimar_quran_bank_render(v_slot);
    exception when others then
      v_q := null;
    end;
    if v_q is not null
       and (p_qtype is null or v_q->>'qtype' = p_qtype)
    then
      v_slot_key := 'qbank:' || v_slot::text;
      -- skip if already seen by this user
      if not (v_seen_keys is not null and v_slot_key = any(v_seen_keys)) then
        v_out := v_out || jsonb_build_array(v_q);
        v_hits := v_hits + 1;
        v_recorded := v_recorded || v_slot_key;
      end if;
    end if;
    v_slot := v_slot + 1;
    if v_slot > v_last then
      -- wrap around within level range
      if p_level is not null then
        v_slot := (p_level - 1) * c_per_level + 1;
      else
        v_slot := 1;
      end if;
    end if;
  end loop;

  -- Record the delivered slots as seen (atomic within same transaction).
  if array_length(v_recorded, 1) is not null then
    insert into public.thimar_quran_user_seen (user_id, question_key, question_source, level, qtype)
    select v_me, k, 'virtual', v_lvl_clamped, p_qtype
      from unnest(v_recorded) as k
    on conflict (user_id, question_key) do nothing;
  end if;

  return jsonb_build_object(
    'questions', v_out,
    'limit', v_lim,
    'level', p_level,
    'qtype', p_qtype,
    'assigned', v_hits,
    'recorded', coalesce(array_length(v_recorded, 1), 0),
    'source', 'virtual',
    'user', v_me
  );
end;
$$;

revoke all on function public.thimar_quran_assign_batch(text, int, text, int, boolean) from public;
grant execute on function public.thimar_quran_assign_batch(text, int, text, int, boolean) to anon, authenticated;

-- 5) Validation function for a candidate question (automated, strict).
create or replace function public.thimar_quran_validate_question(p_question jsonb)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_prompt text := coalesce(p_question->>'prompt', '');
  v_answer text := coalesce(p_question->>'answer', p_question->>'correct_answer', '');
  v_reference text := coalesce(p_question->>'reference', '');
  v_qtype text := coalesce(p_question->>'qtype', p_question->>'type', '');
  v_difficulty int;
  v_quoted text;
  v_verse_ok boolean := false;
  v_ref_ok boolean := false;
  v_answer_ok boolean := false;
  v_type_ok boolean := false;
  v_diff_ok boolean := false;
  v_exact_dup boolean := false;
  v_semantic_dup boolean := false;
  v_reason text := null;
  v_checks jsonb;
  v_allowed_types text[] := array['mcq','truefalse','complete','order','write','error','mutashabihat','tafsir','challenge','rule','numbers'];
begin
  -- difficulty parse
  begin
    v_difficulty := (p_question->>'difficulty')::int;
  exception when others then
    v_difficulty := null;
  end;

  -- type check
  v_type_ok := v_qtype = any(v_allowed_types);

  -- difficulty check (accept 1..10)
  v_diff_ok := v_difficulty is not null and v_difficulty between 1 and 10;

  -- answer check
  v_answer_ok := v_answer is not null and btrim(v_answer) <> '' and length(btrim(v_answer)) >= 1;

  -- reference check
  v_ref_ok := v_reference is not null and btrim(v_reference) <> '' and length(btrim(v_reference)) >= 3;

  -- quoted verse text check: if prompt contains «...», verify it (or a 6-word prefix) exists in canonical verses.
  v_quoted := substring(v_prompt from '«([^»]+)»');
  if v_quoted is not null and btrim(v_quoted) <> '' then
    -- normalize: collapse whitespace
    select exists (
      select 1 from public.thimar_quran_verses v
      where position(btrim(regexp_replace(v_quoted, '\s+', ' ', 'g')) in regexp_replace(v.text_canonical, '\s+', ' ', 'g')) > 0
         or position(left(btrim(regexp_replace(v_quoted, '\s+', ' ', 'g')), 40) in regexp_replace(v.text_canonical, '\s+', ' ', 'g')) > 0
    ) into v_verse_ok;
  else
    -- no quoted text: accept if reference ok (factual question)
    v_verse_ok := v_ref_ok;
  end if;

  -- exact duplicate check against thimar_quran_questions (dup_key / content_hash)
  if v_prompt <> '' and v_answer <> '' then
    select exists (
      select 1 from public.thimar_quran_questions q
      where lower(regexp_replace(q.prompt, '\s+', ' ', 'g')) = lower(regexp_replace(v_prompt, '\s+', ' ', 'g'))
        and lower(btrim(q.correct_answer)) = lower(btrim(v_answer))
    ) into v_exact_dup;
  end if;

  -- semantic duplicate: same answer + high prompt overlap (jaccard >= 0.85) among existing questions.
  -- Approximated via shared 3-char tokens count.
  if v_prompt <> '' and v_answer <> '' then
    select exists (
      select 1 from public.thimar_quran_questions q
      where lower(btrim(q.correct_answer)) = lower(btrim(v_answer))
        and q.qtype = v_qtype
        and (select count(*) from (
              select unnest(string_to_array(lower(regexp_replace(q.prompt, '[^a-z0-9\u0621-\u064a]', ' ', 'g')), ' ')) as t
            ) a
            where a.t = any(string_to_array(lower(regexp_replace(v_prompt, '[^a-z0-9\u0621-\u064a]', ' ', 'g')), ' '))
           ) >= greatest(3, (select count(*) from unnest(string_to_array(lower(regexp_replace(v_prompt, '[^a-z0-9\u0621-\u064a]', ' ', 'g')), ' ')) as t where length(t) >= 3) * 0.8)
    ) into v_semantic_dup;
  end if;

  v_checks := jsonb_build_object(
    'text', v_verse_ok,
    'reference', v_ref_ok,
    'answer', v_answer_ok,
    'type', v_type_ok,
    'difficulty', v_diff_ok,
    'exactDuplicate', v_exact_dup,
    'semanticDuplicate', v_semantic_dup
  );

  if not v_verse_ok then v_reason := 'text-mismatch'; end if;
  if v_reason is null and not v_ref_ok then v_reason := 'bad-reference'; end if;
  if v_reason is null and not v_answer_ok then v_reason := 'bad-answer'; end if;
  if v_reason is null and not v_type_ok then v_reason := 'bad-type'; end if;
  if v_reason is null and not v_diff_ok then v_reason := 'bad-difficulty'; end if;
  if v_reason is null and v_exact_dup then v_reason := 'exact-duplicate'; end if;
  if v_reason is null and v_semantic_dup then v_reason := 'semantic-duplicate'; end if;

  return jsonb_build_object(
    'ok', v_reason is null,
    'reason', v_reason,
    'checks', v_checks
  );
end;
$$;

revoke all on function public.thimar_quran_validate_question(jsonb) from public;
grant execute on function public.thimar_quran_validate_question(jsonb) to anon, authenticated;

-- 6) Inventory summary for background generation monitoring.
create or replace function public.thimar_quran_inventory(p_token text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_arena_identity(p_token);
  v_rows jsonb;
  v_seen int;
begin
  select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows
    from (
      select qtype, difficulty, approval, count(*)::int as cnt
        from public.thimar_quran_questions
       group by qtype, difficulty, approval
       order by qtype, difficulty, approval
    ) r;
  select count(*) into v_seen from public.thimar_quran_user_seen where user_id = v_me;
  return jsonb_build_object(
    'materialized', v_rows,
    'userSeen', v_seen,
    'virtualTotal', 1152000000,
    'user', v_me
  );
end;
$$;

revoke all on function public.thimar_quran_inventory(text) from public;
grant execute on function public.thimar_quran_inventory(text) to anon, authenticated;

-- 7) Enqueue a generation job (for background processing).
create or replace function public.thimar_quran_job_enqueue(
  p_token text,
  p_job_type text,
  p_payload jsonb
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_me text := public.thimar_arena_identity(p_token);
  v_id uuid;
begin
  if p_job_type not in ('ingest','generate','verify','dedup','recalibrate','gap_analysis') then
    raise exception 'INVALID_JOB_TYPE' using errcode = '22023';
  end if;
  insert into public.thimar_quran_generation_jobs (job_type, status, priority, payload)
  values (p_job_type, 'queued', 5, coalesce(p_payload, '{}'::jsonb))
  returning id into v_id;
  return jsonb_build_object('jobId', v_id, 'status', 'queued', 'user', v_me);
end;
$$;

revoke all on function public.thimar_quran_job_enqueue(text, text, jsonb) from public;
grant execute on function public.thimar_quran_job_enqueue(text, text, jsonb) to anon, authenticated;

-- 8) Update job status (worker use).
create or replace function public.thimar_quran_job_update(
  p_job_id uuid,
  p_status text,
  p_progress jsonb default null,
  p_result jsonb default null,
  p_error text default null
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  if p_status not in ('queued','running','completed','failed','cancelled') then
    raise exception 'INVALID_STATUS' using errcode = '22023';
  end if;
  update public.thimar_quran_generation_jobs
     set status = p_status,
         progress = coalesce(p_progress, progress),
         result_summary = coalesce(p_result, result_summary),
         error_message = p_error,
         started_at = case when p_status = 'running' and started_at is null then now() else started_at end,
         completed_at = case when p_status in ('completed','failed','cancelled') then now() else completed_at end,
         updated_at = now()
   where id = p_job_id;
  return jsonb_build_object('updated', true);
end;
$$;

revoke all on function public.thimar_quran_job_update(uuid, text, jsonb, jsonb, text) from public;
grant execute on function public.thimar_quran_job_update(uuid, text, jsonb, jsonb, text) to anon, authenticated;
