-- OAuth identity bridge for the existing Thimar account/session API.
-- This migration is additive: it does not rewrite or delete legacy accounts.
alter table public.thimar_accounts
  add column if not exists auth_user_id uuid;

create unique index if not exists thimar_accounts_auth_user_id_uidx
  on public.thimar_accounts (auth_user_id)
  where auth_user_id is not null;

create or replace function public.thimar_oauth_exchange(
  p_device_id text default null,
  p_platform text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_auth_user auth.users%rowtype;
  v_account public.thimar_accounts%rowtype;
  v_email text;
  v_name text;
  v_username text;
  v_match_count integer;
  v_session jsonb;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;

  select * into v_auth_user
    from auth.users
   where id = v_uid;

  if v_auth_user.id is null then
    raise exception 'AUTH_USER_NOT_FOUND' using errcode = '28000';
  end if;

  v_email := lower(nullif(btrim(v_auth_user.email), ''));
  v_name := left(
    coalesce(
      nullif(btrim(v_auth_user.raw_user_meta_data->>'full_name'), ''),
      nullif(btrim(v_auth_user.raw_user_meta_data->>'name'), ''),
      nullif(split_part(coalesce(v_email, ''), '@', 1), ''),
      'مستخدم ثمار'
    ),
    120
  );

  select * into v_account
    from public.thimar_accounts
   where auth_user_id = v_uid
   limit 1;

  if v_account.id is null and v_email is not null and v_auth_user.email_confirmed_at is not null then
    select count(*) into v_match_count
      from public.thimar_accounts
     where lower(email) = v_email;

    if v_match_count > 1 then
      raise exception 'ACCOUNT_LINK_REVIEW_REQUIRED' using errcode = '23505';
    elsif v_match_count = 1 then
      update public.thimar_accounts
         set auth_user_id = v_uid,
             email = coalesce(nullif(email, ''), v_email),
             full_name = coalesce(nullif(full_name, ''), v_name)
       where lower(email) = v_email
       returning * into v_account;
    end if;
  end if;

  if v_account.id is null then
    v_username := 'oauth_' || substr(replace(v_uid::text, '-', ''), 1, 16);

    insert into public.thimar_accounts (
      id, type, full_name, country_code, phone, email, username,
      created_at, status, student, teacher, guardian, banned,
      password_hash, password_salt, password_algo, auth_user_id
    ) values (
      'acc-oauth-' || replace(v_uid::text, '-', ''),
      'student',
      v_name,
      'EG',
      '',
      coalesce(v_email, ''),
      v_username,
      (extract(epoch from now()) * 1000)::bigint,
      'active',
      null, null, null, false,
      null, null, null, v_uid
    )
    returning * into v_account;
  end if;

  if v_account.banned then
    raise exception 'ACCOUNT_BANNED' using errcode = '42501';
  end if;

  v_session := public.thimar_session_issue(v_account.id, p_device_id, p_platform);

  return jsonb_build_object(
    'token', v_session->>'token',
    'expiresAt', v_session->>'expiresAt',
    'account', public.thimar_account_json(v_account)
  );
end;
$function$;

revoke all on function public.thimar_oauth_exchange(text, text) from public;
revoke all on function public.thimar_oauth_exchange(text, text) from anon;
grant execute on function public.thimar_oauth_exchange(text, text) to authenticated;
