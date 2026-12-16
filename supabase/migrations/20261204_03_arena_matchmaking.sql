-- ============================================================================
-- ثمار — تحدي الجماعة: تحسين المطابقة العامة (public matchmaking)
-- إصدار نهائي: prune_waiting غير مُصدَّر لـ anon/authenticated، يتحقق من حالة الغرفة.
-- لا يحذف بيانات. يُضيف تنظيف اللاعبين منقطعي الاتصال وتحسين اختيار الغرفة.
-- ============================================================================

-- 0) تحقق مسبق: the function with the expected signature.
do $preflight$
begin
  if not exists (
    select 1 from pg_proc
     where proname = 'thimar_arena_api'
       and pg_get_function_identity_arguments(oid) = 'p_token text, p_op text, p_data jsonb'
  ) then
    raise exception 'PREFLIGHT_FAIL: thimar_arena_api(text,text,jsonb) not found' using errcode = '42883';
  end if;
end;
$preflight$;

-- 1) Ensure last_seen_at column exists on players (for stale cleanup).
alter table public.thimar_arena_players
  add column if not exists last_seen_at timestamptz not null default now();

-- 2) Helper: prune disconnected/expired players from a waiting room.
--    SECURITY DEFINER but NOT granted to anon/authenticated: only callable by
--    server-side functions (e.g. thimar_arena_api) running as owner.
--    Safety: only removes guest players whose BOTH (player.last_seen_at) and
--    (guest session last_seen_at) are older than 2 minutes. Active players
--    (recent guest session) are never removed. Room must be public & waiting.
create or replace function public.thimar_arena_prune_waiting(p_room_id uuid)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.thimar_arena_rooms
     where id = p_room_id and mode = 'public' and status = 'waiting'
  ) then
    raise exception 'ROOM_NOT_ELIGIBLE' using errcode = 'P0001';
  end if;

  delete from public.thimar_arena_players pp
   where pp.room_id = p_room_id
     and pp.user_id like 'guest-%'
     and pp.last_seen_at < now() - interval '2 minutes'
     and not exists (
       select 1 from public.thimar_arena_guest_sessions g
        where g.guest_id = pp.user_id
          and g.last_seen_at > now() - interval '2 minutes'
     );
end;
$$;
-- Revoke from everyone; only owner/server functions can execute.
revoke all on function public.thimar_arena_prune_waiting(uuid) from public, anon, authenticated;

-- 3) Index to speed up public matching.
create index if not exists thimar_arena_rooms_public_waiting_idx
  on public.thimar_arena_rooms (mode, status, created_at)
  where mode = 'public' and status = 'waiting';

-- 4) Guarded patch of thimar_arena_api (public matchmaking block).
do $migration$
declare
  d text;
  marker_old text := $$      select r.* into v_room
        from public.thimar_arena_rooms r
       where r.mode = 'public' and r.status = 'waiting'
         and (select count(*) from public.thimar_arena_players p
               where p.room_id = r.id and not p.kicked) < coalesce((r.config->>'capacity')::int, 4)
       order by r.created_at
       limit 1
       for update skip locked;$$;
  marker_new text := $$      perform public.thimar_arena_prune_waiting(r.id) from public.thimar_arena_rooms r
       where r.mode = 'public' and r.status = 'waiting';
      select r.* into v_room
        from public.thimar_arena_rooms r
       where r.mode = 'public' and r.status = 'waiting'
         and (select count(*) from public.thimar_arena_players p
               where p.room_id = r.id and not p.kicked) < coalesce((r.config->>'capacity')::int, 4)
         and coalesce(r.config->>'difficulty', '') = coalesce(v_config->>'difficulty', '')
         and coalesce(r.config->>'timer', '') = coalesce(v_config->>'timer', '')
       order by r.created_at
       limit 1
       for update skip locked;$$;
  marker_guard text := $$    if v_mode = 'public' then$$;
  marker_guard_new text := $$    update public.thimar_arena_rooms set status='cancelled', updated_at=now()
       where mode='public' and status='waiting' and updated_at < now() - interval '10 minutes';
    if v_mode = 'public' then$$;
begin
  select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) into d;

  if (select count(*) from regexp_matches(d, regexp_replace(marker_old, '([.^$*+?()[{\\\\|])', '\\\\\\1', 'g'), 'g')) <> 1 then
    if position(marker_new in d) = 0 then
      raise exception 'MIGRATION_ABORT: public-matchmaking marker not found and not already patched.' using errcode = 'P0001';
    end if;
  else
    d := replace(d, marker_old, marker_new);
  end if;

  if position(marker_guard in d) = 0 and position(marker_guard_new in d) = 0 then
    raise exception 'MIGRATION_ABORT: guard marker not found.' using errcode = 'P0001';
  end if;

  if position(marker_guard_new in d) = 0 then
    if (select count(*) from regexp_matches(d, regexp_replace(marker_guard, '([.^$*+?()[{\\\\|])', '\\\\\\1', 'g'), 'g')) <> 1 then
      raise exception 'MIGRATION_ABORT: guard marker count mismatch.' using errcode = 'P0001';
    end if;
    d := replace(d, marker_guard, marker_guard_new);
  end if;

  if position(marker_new in d) = 0 or position(marker_guard_new in d) = 0 then
    raise exception 'MIGRATION_ABORT: post-check failed.' using errcode = 'P0001';
  end if;

  execute d;
end;
$migration$;

-- 5) Post-migration verification.
do $verify$
declare d text;
begin
  select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) into d;
  if position('thimar_arena_prune_waiting' in d) = 0 then
    raise exception 'VERIFY_FAIL: prune_waiting not wired.' using errcode = 'P0001';
  end if;
  if position('coalesce(r.config->>''difficulty''' in d) = 0 then
    raise exception 'VERIFY_FAIL: difficulty filter not wired.' using errcode = 'P0001';
  end if;
  if position('status=''cancelled''' in d) = 0 and position('status = ''cancelled''' in d) = 0 then
    raise exception 'VERIFY_FAIL: stale-room cancellation not wired.' using errcode = 'P0001';
  end if;
end;
$verify$;

-- 6) Concurrency: matchmaking uses for update skip locked (already in function).
--    No further change; verified by pre-existing code path.
