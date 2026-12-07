create extension if not exists btree_gist;

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  timezone text not null default 'Asia/Kolkata',
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'active' check (status in ('active','suspended')),
  created_at timestamptz not null default now()
);
create table public.memberships (
  tenant_id uuid references public.workspaces not null,
  user_id uuid references auth.users not null,
  role text not null check (role in ('owner','manager','sales','viewer')),
  active boolean not null default true,
  primary key (tenant_id,user_id)
);
create function public.workspace_role(workspace uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.memberships m join public.workspaces w on w.id = m.tenant_id
  where m.tenant_id = workspace and m.user_id = auth.uid() and m.active and w.status = 'active'
$$;
create function public.create_workspace(workspace_name text, zone text, money text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare workspace uuid;
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = zone) then
    raise exception 'Invalid timezone';
  end if;
  insert into public.workspaces(name,timezone,currency) values(trim(workspace_name),zone,money)
    returning id into workspace;
  insert into public.memberships(tenant_id,user_id,role) values(workspace,auth.uid(),'owner');
  return workspace;
end $$;

create table public.leads (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.workspaces,
  name text not null check (length(trim(name)) between 1 and 200),
  phone text check (phone ~ '^\+[1-9][0-9]{7,14}$'), email text, company text,
  source text not null default 'Manual', external_id text,
  stage text not null default 'New' check (stage in ('New','Attempted','Contacted','Qualified','Appointment requested','Booked','Won','Lost')),
  owner_id uuid, score integer check (score between 0 and 100),
  consent text not null default 'unknown' check (consent in ('unknown','granted','withdrawn')),
  consent_evidence text, archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (tenant_id,id), unique (tenant_id,source,external_id),
  foreign key (tenant_id,owner_id) references public.memberships,
  check (consent = 'unknown' or length(trim(coalesce(consent_evidence,''))) > 0)
);
create table public.lead_events (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, lead_id uuid not null,
  actor uuid default auth.uid(), kind text not null, detail jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (tenant_id,lead_id) references public.leads(tenant_id,id)
);
create table public.notes (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, lead_id uuid not null,
  actor uuid default auth.uid() not null, body text not null check(length(trim(body)) between 1 and 5000),
  created_at timestamptz not null default now(),
  foreign key (tenant_id,lead_id) references public.leads(tenant_id,id)
);
create table public.tasks (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.workspaces,
  lead_id uuid, owner_id uuid, title text not null check(length(trim(title)) between 1 and 200),
  due_at timestamptz not null, status text not null default 'open' check(status in ('open','completed')),
  notes text, created_at timestamptz not null default now(),
  foreign key (tenant_id,lead_id) references public.leads(tenant_id,id),
  foreign key (tenant_id,owner_id) references public.memberships
);
create table public.appointments (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.workspaces,
  lead_id uuid not null, resource text not null check(length(trim(resource)) between 1 and 200), service text,
  starts_at timestamptz not null, ends_at timestamptz not null check(ends_at > starts_at),
  status text not null default 'requested' check(status in ('requested','pending verification','confirmed','reschedule requested','cancelled','completed','no-show')),
  created_at timestamptz not null default now(),
  foreign key (tenant_id,lead_id) references public.leads(tenant_id,id),
  exclude using gist (tenant_id with =, (lower(trim(resource))) with =,
    tstzrange(starts_at,ends_at,'[)') with &&) where (status = 'confirmed')
);
create table public.integrations (
  tenant_id uuid primary key references public.workspaces,
  credential text not null, provider_timezone text not null,
  last_sync timestamptz, created_at timestamptz not null default now()
);
create table public.agents (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.integrations,
  provider_id text not null, name text not null, enabled boolean not null default false,
  created_at timestamptz not null default now(),
  unique (tenant_id,provider_id)
);
create table public.calls (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.integrations,
  provider_id text not null, agent_provider_id text not null, lead_id uuid,
  direction text, channel text, outcome text, duration integer check(duration >= 0),
  started_at timestamptz, local_started_at timestamp, from_number text, to_number text,
  summary text, sentiment text, transcript text, hangup_reason text, request_id text,
  recording_ready boolean not null default false, extracted jsonb, created_at timestamptz not null default now(),
  unique(tenant_id,provider_id),
  foreign key (tenant_id,agent_provider_id) references public.agents(tenant_id,provider_id),
  foreign key (tenant_id,lead_id) references public.leads(tenant_id,id)
);
create index leads_phone_idx on public.leads(tenant_id,phone) where not archived;
create index leads_stage_idx on public.leads(tenant_id,stage,created_at desc);
create index call_date_idx on public.calls(tenant_id,started_at desc);
create index lead_events_lead_idx on public.lead_events(tenant_id,lead_id,created_at desc);
create index tasks_due_idx on public.tasks(tenant_id,due_at);

create function public.can_read_lead(workspace uuid, lead uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case public.workspace_role(workspace)
    when 'sales' then exists(select 1 from public.leads where tenant_id=workspace and id=lead and owner_id=auth.uid())
    when 'owner' then true when 'manager' then true when 'viewer' then true else false end
$$;
create function public.log_lead() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.lead_events(tenant_id,lead_id,kind,detail)
      values(new.tenant_id,new.id,'Created',jsonb_build_object('stage',new.stage,'consent',new.consent,'evidence',new.consent_evidence));
  elsif new is distinct from old then
    insert into public.lead_events(tenant_id,lead_id,kind,detail)
      values(new.tenant_id,new.id,'Updated',jsonb_build_object('previous stage',old.stage,'stage',new.stage,
        'previous consent',old.consent,'consent',new.consent,'evidence',new.consent_evidence,
        'owner',new.owner_id,'archived',new.archived));
  end if;
  return new;
end $$;
create trigger lead_history after insert or update on public.leads for each row execute function public.log_lead();
create function public.protect_sales_lead() returns trigger
language plpgsql set search_path = '' as $$
begin
  if public.workspace_role(old.tenant_id) = 'sales'
     and (to_jsonb(old) - 'stage') <> (to_jsonb(new) - 'stage') then
    raise insufficient_privilege;
  end if;
  return new;
end $$;
create trigger protect_sales_lead before update on public.leads for each row execute function public.protect_sales_lead();

do $$
declare relation text;
begin
  foreach relation in array array['workspaces','memberships','leads','lead_events','notes','tasks','appointments','integrations','agents','calls']
  loop
    execute format('alter table public.%I enable row level security', relation);
    execute format('revoke all on public.%I from anon, authenticated', relation);
    execute format('grant select on public.%I to authenticated', relation);
  end loop;
end $$;
create policy workspace_read on public.workspaces for select using (public.workspace_role(id) is not null);
create policy membership_read on public.memberships for select using (
  (user_id=auth.uid() and public.workspace_role(tenant_id) is not null) or public.workspace_role(tenant_id) in ('owner','manager'));
create policy lead_read on public.leads for select using (public.can_read_lead(tenant_id,id));
create policy lead_insert on public.leads for insert with check (public.workspace_role(tenant_id) in ('owner','manager'));
create policy lead_update on public.leads for update using (
  public.workspace_role(tenant_id) in ('owner','manager') or owner_id=auth.uid() and public.workspace_role(tenant_id)='sales')
  with check (public.workspace_role(tenant_id) in ('owner','manager') or owner_id=auth.uid() and public.workspace_role(tenant_id)='sales');
create policy history_read on public.lead_events for select using (public.can_read_lead(tenant_id,lead_id));
create policy notes_read on public.notes for select using (public.can_read_lead(tenant_id,lead_id));
create policy notes_insert on public.notes for insert with check (
  actor=auth.uid() and public.workspace_role(tenant_id) in ('owner','manager','sales') and public.can_read_lead(tenant_id,lead_id));
create policy task_read on public.tasks for select using (
  public.workspace_role(tenant_id) in ('owner','manager','viewer') or
  public.workspace_role(tenant_id)='sales' and owner_id=auth.uid() and (lead_id is null or public.can_read_lead(tenant_id,lead_id)));
create policy task_insert on public.tasks for insert with check (
  public.workspace_role(tenant_id) in ('owner','manager') or
  public.workspace_role(tenant_id)='sales' and owner_id=auth.uid() and (lead_id is null or public.can_read_lead(tenant_id,lead_id)));
create policy task_update on public.tasks for update using (
  public.workspace_role(tenant_id) in ('owner','manager') or
  public.workspace_role(tenant_id)='sales' and owner_id=auth.uid() and (lead_id is null or public.can_read_lead(tenant_id,lead_id)))
  with check (
  public.workspace_role(tenant_id) in ('owner','manager') or
  public.workspace_role(tenant_id)='sales' and owner_id=auth.uid() and (lead_id is null or public.can_read_lead(tenant_id,lead_id)));
create policy booking_read on public.appointments for select using (public.can_read_lead(tenant_id,lead_id));
create policy booking_insert on public.appointments for insert with check (public.workspace_role(tenant_id) in ('owner','manager'));
create policy booking_update on public.appointments for update using (public.workspace_role(tenant_id) in ('owner','manager'))
  with check (public.workspace_role(tenant_id) in ('owner','manager'));
create policy integration_read on public.integrations for select using (public.workspace_role(tenant_id)='owner');
create policy integration_insert on public.integrations for insert with check (public.workspace_role(tenant_id)='owner');
create policy integration_update on public.integrations for update using (public.workspace_role(tenant_id)='owner')
  with check (public.workspace_role(tenant_id)='owner');
create policy agent_read on public.agents for select using (public.workspace_role(tenant_id) is not null);
create policy agent_insert on public.agents for insert with check (public.workspace_role(tenant_id)='owner');
create policy agent_update on public.agents for update using (public.workspace_role(tenant_id) in ('owner','manager'))
  with check (public.workspace_role(tenant_id) in ('owner','manager'));
create policy call_read on public.calls for select using (
  public.workspace_role(tenant_id) in ('owner','manager','viewer') or
  lead_id is not null and public.can_read_lead(tenant_id,lead_id));

grant insert(tenant_id,name,phone,email,company,source,external_id,stage,owner_id,score,consent,consent_evidence,archived),
  update(name,phone,email,company,source,external_id,stage,owner_id,score,consent,consent_evidence,archived) on public.leads to authenticated;
grant insert(tenant_id,lead_id,body) on public.notes to authenticated;
grant insert(tenant_id,lead_id,owner_id,title,due_at,status,notes),
  update(lead_id,owner_id,title,due_at,status,notes) on public.tasks to authenticated;
grant insert(tenant_id,lead_id,resource,service,starts_at,ends_at,status),
  update(lead_id,resource,service,starts_at,ends_at,status) on public.appointments to authenticated;
grant insert(tenant_id,credential,provider_timezone), update(credential,provider_timezone,last_sync) on public.integrations to authenticated;
grant insert(tenant_id,provider_id,name), update(enabled,name) on public.agents to authenticated;

create function public.sync_calls(workspace uuid, agent text, records jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare zone text;
declare affected integer;
begin
  select i.provider_timezone into zone from public.integrations i
    join public.agents a using(tenant_id)
    where i.tenant_id=workspace and a.provider_id=agent and a.enabled;
  if zone is null or not exists(select 1 from public.workspaces where id=workspace and status='active')
    or (public.workspace_role(workspace) is distinct from 'owner' and
      coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role','') <> 'service_role')
    then raise insufficient_privilege;
  end if;
  if jsonb_array_length(records) > 150 then raise exception 'Batch too large'; end if;
  insert into public.calls as existing (tenant_id,provider_id,agent_provider_id,lead_id,direction,channel,outcome,duration,
      started_at,local_started_at,from_number,to_number,summary,sentiment,transcript,hangup_reason,request_id,recording_ready,extracted)
    select workspace,r.provider_id,agent,
      (select (array_agg(l.id))[1] from public.leads l where l.tenant_id=workspace and not l.archived
        and l.phone=case r.direction when 'inbound' then r.from_number when 'outbound' then r.to_number end
        and r.channel='Call' having count(*)=1),
      r.direction,r.channel,r.outcome,r.duration,r.local_started_at at time zone zone,r.local_started_at,
      r.from_number,r.to_number,r.summary,r.sentiment,r.transcript,r.hangup_reason,r.request_id,coalesce(r.recording_ready,false),r.extracted
    from jsonb_to_recordset(records) as r(provider_id text,direction text,channel text,outcome text,duration integer,
      local_started_at timestamp,from_number text,to_number text,summary text,sentiment text,transcript text,
      hangup_reason text,request_id text,recording_ready boolean,extracted jsonb)
    on conflict(tenant_id,provider_id) do update set
      lead_id=coalesce(existing.lead_id,excluded.lead_id), outcome=coalesce(excluded.outcome,existing.outcome),
      duration=coalesce(excluded.duration,existing.duration), summary=coalesce(excluded.summary,existing.summary),
      sentiment=coalesce(excluded.sentiment,existing.sentiment), transcript=coalesce(excluded.transcript,existing.transcript),
      hangup_reason=coalesce(excluded.hangup_reason,existing.hangup_reason), request_id=coalesce(excluded.request_id,existing.request_id),
      recording_ready=existing.recording_ready or excluded.recording_ready, extracted=coalesce(excluded.extracted,existing.extracted)
    where existing.agent_provider_id=excluded.agent_provider_id;
  get diagnostics affected = row_count;
  update public.integrations set last_sync=now() where tenant_id=workspace;
  return affected;
end $$;
revoke execute on function public.create_workspace(text,text,text), public.workspace_role(uuid),
  public.can_read_lead(uuid,uuid), public.sync_calls(uuid,text,jsonb), public.log_lead(), public.protect_sales_lead()
  from public, anon;
grant execute on function public.create_workspace(text,text,text), public.workspace_role(uuid),
  public.can_read_lead(uuid,uuid), public.sync_calls(uuid,text,jsonb) to authenticated;
grant select on public.workspaces, public.integrations, public.agents to service_role;
grant execute on function public.sync_calls(uuid,text,jsonb) to service_role;
