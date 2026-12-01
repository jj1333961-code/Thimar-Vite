-- Unified role requests, managed student accounts, QR credentials and audit trail.
-- Additive only: legacy accounts and learning data remain untouched.
create table if not exists public.thimar_account_roles (
  account_id text not null references public.thimar_accounts(id) on delete cascade,
  role text not null check (role in ('student','teacher','guardian','admin')),
  status text not null default 'active' check (status in ('pending','active','rejected')),
  approved_by text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (account_id, role)
);
insert into public.thimar_account_roles(account_id,role,status)
select id,type,case when status='active' then 'active' else status end from public.thimar_accounts
on conflict(account_id,role) do nothing;

create table if not exists public.thimar_role_requests (
  id text primary key,
  account_id text not null references public.thimar_accounts(id) on delete cascade,
  requested_role text not null check (requested_role in ('teacher','guardian')),
  requested_username text not null,
  requested_password_hash text not null,
  profile jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  reviewer_id text,
  review_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create unique index if not exists thimar_one_pending_role_request
  on public.thimar_role_requests(account_id,requested_role) where status='pending';

create table if not exists public.thimar_account_relationships (
  id uuid primary key default gen_random_uuid(),
  owner_account_id text not null references public.thimar_accounts(id) on delete cascade,
  student_account_id text not null references public.thimar_accounts(id) on delete cascade,
  relationship_role text not null check (relationship_role in ('teacher','guardian')),
  created_at timestamptz not null default now(),
  unique(owner_account_id,student_account_id,relationship_role),
  check(owner_account_id <> student_account_id)
);
create index if not exists thimar_relationship_student_idx on public.thimar_account_relationships(student_account_id);

create table if not exists public.thimar_student_qr_tokens (
  id uuid primary key default gen_random_uuid(),
  student_account_id text not null references public.thimar_accounts(id) on delete cascade,
  token_hash text not null unique,
  token_hint text not null,
  created_by text not null references public.thimar_accounts(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz
);
create index if not exists thimar_student_qr_active_idx on public.thimar_student_qr_tokens(student_account_id) where revoked_at is null;

create table if not exists public.thimar_account_activity (
  id bigint generated always as identity primary key,
  account_id text not null references public.thimar_accounts(id) on delete cascade,
  actor_account_id text,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists thimar_account_activity_account_idx on public.thimar_account_activity(account_id,created_at desc);

create or replace function public.thimar_account_workflow(p_token text,p_op text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer
set search_path=public,extensions,pg_temp
as $function$
declare
  v_me text := public.thimar_require_session(p_token);
  v_me_row public.thimar_accounts;
  v_admin boolean := false;
  v_role text;
  v_id text;
  v_row public.thimar_accounts;
  v_username text;
  v_password text;
  v_profile jsonb := coalesce(p_data->'profile','{}'::jsonb);
  v_token text;
  v_token_id uuid;
  v_request public.thimar_role_requests%rowtype;
  v_target text;
begin
  select * into v_me_row from public.thimar_accounts where id=v_me;
  if v_me_row.id is null or v_me_row.banned or v_me_row.status<>'active' then
    raise exception 'ACCOUNT_NOT_ACTIVE' using errcode='42501';
  end if;
  v_admin := v_me_row.type='admin';

  if p_op='role.request' then
    v_role := lower(coalesce(p_data->>'role',''));
    if v_role not in ('teacher','guardian') then raise exception 'INVALID_ROLE' using errcode='22023'; end if;
    v_username := lower(btrim(coalesce(p_data->>'username','')));
    v_password := coalesce(p_data->>'password','');
    if length(v_username)<4 or length(v_username)>32 or v_username !~ '^[a-z0-9_.-]+$' then raise exception 'INVALID_USERNAME' using errcode='22023'; end if;
    if length(v_password)<8 then raise exception 'WEAK_PASSWORD' using errcode='22023'; end if;
    if exists(select 1 from public.thimar_accounts a where lower(a.username)=v_username and a.id<>v_me) then raise exception 'USERNAME_TAKEN' using errcode='23505'; end if;
    if exists(select 1 from public.thimar_role_requests r where r.account_id=v_me and r.requested_role=v_role and r.status='pending') then raise exception 'REQUEST_ALREADY_PENDING' using errcode='23505'; end if;
    insert into public.thimar_role_requests(id,account_id,requested_role,requested_username,requested_password_hash,profile)
    values('role-'||replace(gen_random_uuid()::text,'-',''),v_me,v_role,v_username,public.thimar_pw_hash(v_password),
      jsonb_strip_nulls(v_profile || jsonb_build_object('fullName',v_me_row.full_name,'phone',coalesce(nullif(p_data->>'phone',''),v_me_row.phone),'birthDate',p_data->>'birthDate')))
    returning * into v_request;
    insert into public.thimar_account_activity(account_id,actor_account_id,event_type,details)
    values(v_me,v_me,'role_request.created',jsonb_build_object('role',v_role,'requestId',v_request.id));
    insert into public.thimar_notifications(id,recipient_id,kind,title,body,target,action,read,created_at)
    select 'role-admin-'||replace(gen_random_uuid()::text,'-',''),a.id,'approval','طلب ترقية جديد',
      'طلب '||case when v_role='teacher' then 'معلم' else 'ولي أمر' end||' جديد بانتظار المراجعة.', 'settings','open_approvals',false,(extract(epoch from now())*1000)::bigint
    from public.thimar_accounts a where a.type='admin';
    return jsonb_build_object('ok',true,'requestId',v_request.id,'status','pending');
  elsif p_op='role.requests.mine' then
    return jsonb_build_object('requests',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'role',r.requested_role,'status',r.status,'createdAt',r.created_at,'reviewNote',r.review_note) order by r.created_at desc) from public.thimar_role_requests r where r.account_id=v_me),'[]'::jsonb));
  elsif p_op='role.requests.pending' then
    if not v_admin then raise exception 'FORBIDDEN' using errcode='42501'; end if;
    return jsonb_build_object('requests',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'accountId',r.account_id,'role',r.requested_role,'username',r.requested_username,'profile',r.profile,'status',r.status,'createdAt',r.created_at,'fullName',a.full_name,'email',a.email,'phone',coalesce(r.profile->>'phone',a.phone),'birthDate',r.profile->>'birthDate') order by r.created_at asc) from public.thimar_role_requests r join public.thimar_accounts a on a.id=r.account_id where r.status='pending'),'[]'::jsonb));
  elsif p_op in ('role.approve','role.reject') then
    if not v_admin then raise exception 'FORBIDDEN' using errcode='42501'; end if;
    select * into v_request from public.thimar_role_requests where id=p_data->>'requestId' and status='pending' for update;
    if v_request.id is null then raise exception 'REQUEST_NOT_FOUND' using errcode='P0002'; end if;
    if p_op='role.approve' then
      if exists(select 1 from public.thimar_accounts where lower(username)=v_request.requested_username and id<>v_request.account_id) then raise exception 'USERNAME_TAKEN' using errcode='23505'; end if;
      update public.thimar_accounts set type=v_request.requested_role,username=v_request.requested_username,
        password_hash=v_request.requested_password_hash,password_salt=null,password_algo='bcrypt',
        phone=coalesce(nullif(v_request.profile->>'phone',''),phone),
        teacher=case when v_request.requested_role='teacher' then coalesce(teacher,'{}'::jsonb)||jsonb_build_object('birthDate',v_request.profile->>'birthDate') else teacher end,
        guardian=case when v_request.requested_role='guardian' then coalesce(guardian,'{}'::jsonb)||jsonb_build_object('birthDate',v_request.profile->>'birthDate','studentUsernames','[]'::jsonb) else guardian end
      where id=v_request.account_id;
      insert into public.thimar_account_roles(account_id,role,status,approved_by,metadata)
      values(v_request.account_id,v_request.requested_role,'active',v_me,v_request.profile)
      on conflict(account_id,role) do update set status='active',approved_by=v_me,metadata=excluded.metadata,updated_at=now();
      update public.thimar_role_requests set status='approved',reviewer_id=v_me,reviewed_at=now(),review_note=nullif(p_data->>'note','') where id=v_request.id;
      insert into public.thimar_notifications(id,recipient_id,kind,title,body,target,action,read,created_at)
      values('role-approved-'||replace(gen_random_uuid()::text,'-',''),v_request.account_id,'approval','تمت الموافقة على طلبك','تمت الموافقة على طلب الترقية إلى '||case when v_request.requested_role='teacher' then 'معلم' else 'ولي أمر' end||'.','settings','open_users',false,(extract(epoch from now())*1000)::bigint);
    else
      update public.thimar_role_requests set status='rejected',reviewer_id=v_me,reviewed_at=now(),review_note=left(coalesce(p_data->>'note',''),500) where id=v_request.id;
      insert into public.thimar_notifications(id,recipient_id,kind,title,body,target,action,read,created_at)
      values('role-rejected-'||replace(gen_random_uuid()::text,'-',''),v_request.account_id,'approval','لم تتم الموافقة على طلب الترقية',coalesce(nullif(p_data->>'note',''),'يمكنك مراجعة بياناتك وإرسال طلب جديد.'),'settings','open_users',false,(extract(epoch from now())*1000)::bigint);
    end if;
    insert into public.thimar_account_activity(account_id,actor_account_id,event_type,details)
    values(v_request.account_id,v_me,'role_request.reviewed',jsonb_build_object('role',v_request.requested_role,'decision',case when p_op='role.approve' then 'approved' else 'rejected' end));
    return jsonb_build_object('ok',true,'status',case when p_op='role.approve' then 'approved' else 'rejected' end);
  elsif p_op='student.create' then
    if v_me_row.type not in ('teacher','guardian','admin') then raise exception 'ROLE_REQUIRED' using errcode='42501'; end if;
    v_username := lower(btrim(coalesce(p_data->>'username','')));
    v_password := coalesce(p_data->>'password','');
    if length(v_username)<4 or length(v_username)>32 or v_username !~ '^[a-z0-9_.-]+$' then raise exception 'INVALID_USERNAME' using errcode='22023'; end if;
    if length(v_password)<8 then raise exception 'WEAK_PASSWORD' using errcode='22023'; end if;
    if exists(select 1 from public.thimar_accounts where lower(username)=v_username) then raise exception 'USERNAME_TAKEN' using errcode='23505'; end if;
    v_id := 'student-'||replace(gen_random_uuid()::text,'-','');
    insert into public.thimar_accounts(id,type,full_name,country_code,phone,email,username,created_at,status,student,teacher,guardian,banned,password_hash,password_salt,password_algo)
    values(v_id,'student',left(coalesce(nullif(btrim(p_data->>'fullName'),''),'طالب جديد'),120),coalesce(v_me_row.country_code,'EG'),coalesce(p_data->>'phone',''),'',v_username,(extract(epoch from now())*1000)::bigint,'active',
      jsonb_build_object('track',coalesce(p_data->>'track','quran'),'surahs',coalesce(p_data->'surahs','[]'::jsonb),'juz',coalesce(p_data->'juz','[]'::jsonb),'level',coalesce(p_data->>'level','مبتدئ'),'needsTeacher',false,'teacherId',null,'teacherAccountId',case when v_me_row.type='teacher' then v_me else null end,'birthDate',p_data->>'birthDate','tuhfaLastVerse',null,'tuhfaHouse',p_data->>'tuhfaHouse','tuhfaParagraph',p_data->>'tuhfaParagraph','photoUrl',p_data->>'photoUrl'),
      null,null,null,false,public.thimar_pw_hash(v_password),null,'bcrypt');
    insert into public.thimar_account_roles(account_id,role,status,approved_by) values(v_id,'student','active',v_me);
    insert into public.thimar_account_relationships(owner_account_id,student_account_id,relationship_role) values(v_me,v_id,case when v_me_row.type='teacher' then 'teacher' else 'guardian' end);
    if v_me_row.type='guardian' then
      update public.thimar_accounts set guardian=coalesce(guardian,'{}'::jsonb)||jsonb_build_object('studentUsernames',
        coalesce((select jsonb_agg(x) from (select jsonb_array_elements_text(coalesce(guardian->'studentUsernames','[]'::jsonb)) x union select v_username) s),'[]'::jsonb)) where id=v_me;
    elsif v_me_row.type='teacher' then
      update public.thimar_accounts set teacher=coalesce(teacher,'{}'::jsonb)||jsonb_build_object('studentUsernames',
        coalesce((select jsonb_agg(x) from (select jsonb_array_elements_text(coalesce(teacher->'studentUsernames','[]'::jsonb)) x union select v_username) s),'[]'::jsonb)) where id=v_me;
    end if;
    insert into public.thimar_link_requests(id,kind,status,created_at,payload)
    values('managed-'||replace(gen_random_uuid()::text,'-',''),case when v_me_row.type='teacher' then 'teacher' else 'guardian' end,'approved',(extract(epoch from now())*1000)::bigint,
      jsonb_build_object(case when v_me_row.type='teacher' then 'teacherId' else 'guardianId' end,v_me,'studentId',v_id));
    insert into public.thimar_account_activity(account_id,actor_account_id,event_type,details) values(v_id,v_me,'student.created',jsonb_build_object('ownerRole',v_me_row.type));
    return jsonb_build_object('ok',true,'student',public.thimar_account_json((select a from public.thimar_accounts a where a.id=v_id)));
  elsif p_op='student.list' then
    if v_admin then
      return jsonb_build_object('students',coalesce((select jsonb_agg(public.thimar_account_json(a) order by a.created_at desc) from public.thimar_accounts a where a.type='student'),'[]'::jsonb));
    end if;
    return jsonb_build_object('students',coalesce((select jsonb_agg(public.thimar_account_json(a) order by a.created_at desc) from public.thimar_accounts a join public.thimar_account_relationships r on r.student_account_id=a.id where r.owner_account_id=v_me),'[]'::jsonb));
  elsif p_op='student.qr.create' then
    v_target := p_data->>'studentId';
    if not (v_admin or exists(select 1 from public.thimar_account_relationships r where r.owner_account_id=v_me and r.student_account_id=v_target)) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
    if not exists(select 1 from public.thimar_accounts where id=v_target and type='student') then raise exception 'STUDENT_NOT_FOUND' using errcode='P0002'; end if;
    v_token := encode(gen_random_bytes(24),'hex');
    insert into public.thimar_student_qr_tokens(student_account_id,token_hash,token_hint,created_by)
    values(v_target,encode(extensions.digest(v_token,'sha256'),'hex'),right(v_token,6),v_me) returning id into v_token_id;
    return jsonb_build_object('id',v_token_id,'token',v_token,'hint',right(v_token,6));
  elsif p_op='student.qr.revoke' then
    update public.thimar_student_qr_tokens set revoked_at=now()
     where id=(p_data->>'qrId')::uuid and (created_by=v_me or v_admin) and revoked_at is null;
    return jsonb_build_object('ok',true);
  elsif p_op='activity.list' then
    v_target := coalesce(p_data->>'accountId',v_me);
    if not (v_admin or v_target=v_me or exists(select 1 from public.thimar_account_relationships r where r.owner_account_id=v_me and r.student_account_id=v_target)) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
    return jsonb_build_object('activity',coalesce((select jsonb_agg(jsonb_build_object('event',a.event_type,'details',a.details,'createdAt',a.created_at) order by a.created_at desc) from (select * from public.thimar_account_activity where account_id=v_target order by created_at desc limit 100) a),'[]'::jsonb));
  else
    raise exception 'UNKNOWN_OP' using errcode='22023';
  end if;
end;
$function$;

revoke all on function public.thimar_account_workflow(text,text,jsonb) from public;
grant execute on function public.thimar_account_workflow(text,text,jsonb) to anon,authenticated;

-- Record successful API session creation for login/activity visibility.
create or replace function public.thimar_log_session_activity()
returns trigger language plpgsql security definer
set search_path=public,pg_temp
as $function$
begin
  insert into public.thimar_account_activity(account_id,event_type,details)
  values(new.account_id,'login',jsonb_build_object('platform',new.platform));
  return new;
end;
$function$;
drop trigger if exists thimar_sessions_activity_insert on public.thimar_sessions;
create trigger thimar_sessions_activity_insert after insert on public.thimar_sessions
for each row execute function public.thimar_log_session_activity();

-- Fix OAuth-created account compatibility with the legacy password verifier.
create or replace function public.thimar_oauth_exchange(p_device_id text default null,p_platform text default null)
returns jsonb language plpgsql security definer
set search_path=public,auth,extensions,pg_temp
as $function$
declare
  v_uid uuid:=auth.uid();
  v_auth_user auth.users%rowtype;
  v_account public.thimar_accounts%rowtype;
  v_email text;
  v_name text;
  v_username text;
  v_count integer;
  v_session jsonb;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED' using errcode='28000'; end if;
  select * into v_auth_user from auth.users where id=v_uid;
  if v_auth_user.id is null then raise exception 'AUTH_USER_NOT_FOUND' using errcode='28000'; end if;
  v_email:=lower(nullif(btrim(v_auth_user.email),''));
  v_name:=left(coalesce(nullif(btrim(v_auth_user.raw_user_meta_data->>'full_name'),''),nullif(btrim(v_auth_user.raw_user_meta_data->>'name'),''),nullif(split_part(coalesce(v_email,''),'@',1),''),'مستخدم ثمار'),120);
  select * into v_account from public.thimar_accounts where auth_user_id=v_uid limit 1;
  if v_account.id is null and v_email is not null and v_auth_user.email_confirmed_at is not null then
    select count(*) into v_count from public.thimar_accounts where lower(email)=v_email;
    if v_count>1 then raise exception 'ACCOUNT_LINK_REVIEW_REQUIRED' using errcode='23505';
    elsif v_count=1 then
      update public.thimar_accounts set auth_user_id=v_uid,email=coalesce(nullif(email,''),v_email),full_name=coalesce(nullif(full_name,''),v_name)
      where lower(email)=v_email returning * into v_account;
    end if;
  end if;
  if v_account.id is null then
    v_username:='oauth_'||substr(replace(v_uid::text,'-',''),1,16);
    insert into public.thimar_accounts(id,type,full_name,country_code,phone,email,username,created_at,status,student,teacher,guardian,banned,password_hash,password_salt,password_algo,auth_user_id)
    values('acc-oauth-'||replace(v_uid::text,'-',''),'student',v_name,'EG','',coalesce(v_email,''),v_username,(extract(epoch from now())*1000)::bigint,'active',null,null,null,false,null,null,'bcrypt',v_uid)
    returning * into v_account;
  end if;
  if v_account.banned then raise exception 'ACCOUNT_BANNED' using errcode='42501'; end if;
  v_session:=public.thimar_session_issue(v_account.id,p_device_id,p_platform);
  return jsonb_build_object('token',v_session->>'token','expiresAt',v_session->>'expiresAt','account',public.thimar_account_json(v_account));
end;
$function$;
