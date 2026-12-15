-- ============================================================================
-- ثمار — تحدي الجماعة: هوية ضيف خادمية + أفاتار + تنظيف
-- لا يضعف جلسات الحسابات القائمة. رمز الضيف يُحفظ مُجزأً فقط في القاعدة.
-- ============================================================================

-- اللاعبون قد يكونون حسابات أو ضيوفًا: نزيل القيد إلى thimar_accounts،
-- وتبقى العضوية تُتحقق عبر جلسة/رمز في كل عملية.
alter table public.thimar_arena_rooms drop constraint if exists thimar_arena_rooms_host_id_fkey;
alter table public.thimar_arena_players drop constraint if exists thimar_arena_players_user_id_fkey;

alter table public.thimar_arena_players add column if not exists avatar text not null default 'star';
alter table public.thimar_arena_players add column if not exists last_seen_at timestamptz not null default now();

-- أفاتار مبني داخل التطبيق: معرّفات فقط، لا روابط خارجية.
create or replace function public.thimar_arena_avatar(p_avatar text)
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select case
    when coalesce(p_avatar, '') in ('star','moon','book','mosque','lantern','palm','kaaba','quran','pen','heart')
      then p_avatar
    else 'star'
  end;
$$;

create table if not exists public.thimar_arena_guest_sessions (
  guest_id    text primary key,
  token_hash  text not null unique,
  name        text not null,
  avatar      text not null default 'star',
  room_id     uuid references public.thimar_arena_rooms(id) on delete set null,
  created_at  timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists thimar_arena_guest_expiry_idx
  on public.thimar_arena_guest_sessions (expires_at);
alter table public.thimar_arena_guest_sessions enable row level security;
revoke all on table public.thimar_arena_guest_sessions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- تنظيف الغرف المهملة وجلسات الضيوف المنتهية (لا يحذف نتائج الحسابات).
-- ---------------------------------------------------------------------------
create or replace function public.thimar_arena_cleanup()
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  update public.thimar_arena_rooms
     set status = 'cancelled', updated_at = now()
   where status = 'waiting' and updated_at < now() - interval '45 minutes';
  update public.thimar_arena_rooms
     set status = 'cancelled', updated_at = now()
   where status = 'playing'
     and ends_at is not null and ends_at < now() - interval '15 minutes';
  delete from public.thimar_arena_guest_sessions
   where expires_at < now() - interval '30 days';
end;
$$;
revoke all on function public.thimar_arena_cleanup() from public;
grant execute on function public.thimar_arena_cleanup() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- هوية موحدة: جلسة حساب قائمة أو جلسة ضيف سارية. الضيف لا يملك حسابًا.
-- ---------------------------------------------------------------------------
create or replace function public.thimar_arena_identity(p_token text)
returns text language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare v_account text; v_guest text; v_sid uuid;
begin
  if p_token is null or length(p_token) < 20 then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  select s.id, s.account_id into v_sid, v_account
    from public.thimar_api_sessions s
   where s.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
     and s.revoked_at is null and s.expires_at > now();
  if v_account is not null then
    update public.thimar_api_sessions set last_seen_at = now()
     where id = v_sid and last_seen_at < now() - interval '5 minutes';
    return v_account;
  end if;
  select g.guest_id into v_guest
    from public.thimar_arena_guest_sessions g
   where g.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
     and g.expires_at > now();
  if v_guest is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  update public.thimar_arena_guest_sessions set last_seen_at = now()
   where guest_id = v_guest;
  return v_guest;
end;
$$;
revoke all on function public.thimar_arena_identity(text) from public;

-- يربط جلسة الضيف بالغرفة، دون منح أي وصول إضافي.
create or replace function public.thimar_arena_bind_guest(p_token text, p_room_id uuid)
returns void language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if p_token is null or length(p_token) < 20 then return; end if;
  update public.thimar_arena_guest_sessions
     set room_id = p_room_id, last_seen_at = now()
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
     and expires_at > now();
end;
$$;
revoke all on function public.thimar_arena_bind_guest(text, uuid) from public;

-- ---------------------------------------------------------------------------
-- إنشاء جلسة ضيف: الاسم والأفاتار مطلوبان، ورمز عشوائي آمن يُعاد مرة واحدة.
-- ---------------------------------------------------------------------------
create or replace function public.thimar_arena_guest(p_token text, p_op text, p_data jsonb)
returns jsonb language plpgsql volatile security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_device text := left(coalesce(p_data->>'device', 'unknown'), 80);
  v_name text := left(btrim(coalesce(p_data->>'name', '')), 24);
  v_avatar text := public.thimar_arena_avatar(p_data->>'avatar');
  v_id text := 'guest-' || encode(extensions.gen_random_bytes(10), 'hex');
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  if lower(coalesce(p_op, '')) <> 'start' then
    raise exception 'UNKNOWN_OP' using errcode = '22023';
  end if;
  if length(v_name) < 2 then
    raise exception 'NAME_REQUIRED' using errcode = '22023';
  end if;
  if not public.thimar_rate_hit('arena-guest:' || v_device, 12, interval '1 hour') then
    raise exception 'TOO_MANY_ATTEMPTS' using errcode = '42901';
  end if;
  perform public.thimar_rate_fail('arena-guest:' || v_device);
  perform public.thimar_arena_cleanup();
  insert into public.thimar_arena_guest_sessions (guest_id, token_hash, name, avatar, expires_at)
  values (v_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_name, v_avatar, now() + interval '7 days');
  return jsonb_build_object(
    'token', v_token,
    'id', v_id,
    'name', v_name,
    'avatar', v_avatar,
    'expiresAt', extract(epoch from now() + interval '7 days')
  );
end;
$$;
revoke all on function public.thimar_arena_guest(text, text, jsonb) from public;
grant execute on function public.thimar_arena_guest(text, text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- ترحيل الدوال القائمة إلى الهوية الموحدة وإضافة الأفاتار، دون نسخ جداول.
-- كل استبدال غير مطابق لا يغيّر شيئًا؛ نتحقق بعدها من النتيجة.
-- ---------------------------------------------------------------------------
do $migration$
declare d text;
begin
  select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) into d;
  d := replace(d, 'v_me text := public.thimar_require_session(p_token);', 'v_me text := public.thimar_arena_identity(p_token);');
  d := replace(d, 'insert into public.thimar_arena_players (room_id, user_id, name)', 'insert into public.thimar_arena_players (room_id, user_id, name, avatar)');
  d := replace(d, 'values (v_room.id, v_me, v_name)', 'values (v_room.id, v_me, v_name, public.thimar_arena_avatar(p_data->>''avatar''))');
  d := replace(d, 'on conflict (room_id, user_id) do update set kicked = false, name = excluded.name;', 'on conflict (room_id, user_id) do update set kicked = false, name = excluded.name, avatar = excluded.avatar;');
  d := replace(d, 'on conflict (room_id, user_id) do update set name = excluded.name, kicked = false;', 'on conflict (room_id, user_id) do update set name = excluded.name, avatar = excluded.avatar, kicked = false;');
  d := replace(d, 'return public.thimar_arena_state(v_room.id, v_me);', 'perform public.thimar_arena_bind_guest(p_token, v_room.id); return public.thimar_arena_state(v_room.id, v_me);');
  d := replace(d, '''name'', p.name,', '''name'', p.name, ''avatar'', p.avatar,');
  execute d;

  select pg_get_functiondef('public.thimar_arena_state(uuid,text)'::regprocedure) into d;
  d := replace(d, '''name'', p.name,', '''name'', p.name, ''avatar'', p.avatar,');
  execute d;

  select pg_get_functiondef('public.thimar_arena_progress(text,text)'::regprocedure) into d;
  d := replace(d, 'public.thimar_require_session(p_token)', 'public.thimar_arena_identity(p_token)');
  execute d;

  select pg_get_functiondef('public.thimar_arena_review(text,text)'::regprocedure) into d;
  d := replace(d, 'public.thimar_require_session(p_token)', 'public.thimar_arena_identity(p_token)');
  d := replace(d, '''name'', p.name,', '''name'', p.name, ''avatar'', p.avatar,');
  execute d;
end;
$migration$;
