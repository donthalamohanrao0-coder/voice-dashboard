-- One platform admin who owns every sub-account. Each sub-account has one voice agent.
create table public.platform_admins (
  user_id uuid primary key references auth.users on delete cascade,
  singleton boolean not null default true unique check (singleton)
);
create table public.platform_settings (
  id boolean primary key default true check (id),
  credential text not null,
  provider_timezone text not null
);
create function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.platform_admins where user_id = auth.uid())
$$;

alter table public.platform_admins enable row level security;
alter table public.platform_settings enable row level security;
revoke all on public.platform_admins, public.platform_settings from anon, authenticated;
grant select, insert on public.platform_admins to service_role;
grant select, insert, update on public.platform_settings to authenticated;
create policy settings_admin on public.platform_settings for all
  using (public.is_platform_admin()) with check (public.is_platform_admin());
-- Used by the admin setup script.
grant select, insert, update on public.memberships to service_role;

create or replace function public.create_workspace(workspace_name text, zone text, money text) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  raise insufficient_privilege using message = 'Sub-accounts are created by the platform admin';
end $$;

-- Keep only the newest enabled mapping before enforcing one agent per sub-account.
update public.agents a set enabled = false where a.enabled and a.id <> (
  select b.id from public.agents b where b.tenant_id = a.tenant_id and b.enabled order by b.created_at desc, b.id limit 1);
update public.agents a set enabled = false where a.enabled and a.id <> (
  select b.id from public.agents b where b.provider_id = a.provider_id and b.enabled order by b.created_at desc, b.id limit 1);
create unique index one_agent_per_workspace on public.agents(tenant_id) where enabled;
create unique index one_workspace_per_agent on public.agents(provider_id) where enabled;
drop policy agent_update on public.agents;
create policy agent_update on public.agents for update using (public.workspace_role(tenant_id) = 'owner')
  with check (public.workspace_role(tenant_id) = 'owner');

create function public.admin_assign_agent(workspace uuid, agent text, agent_name text, secret text, zone text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise insufficient_privilege; end if;
  if exists(select 1 from public.agents where provider_id = agent and enabled and tenant_id <> workspace) then
    raise exception 'That voice agent is already assigned to another sub-account.';
  end if;
  insert into public.integrations(tenant_id, credential, provider_timezone) values (workspace, secret, zone)
    on conflict (tenant_id) do update set credential = excluded.credential, provider_timezone = excluded.provider_timezone;
  update public.agents set enabled = false where tenant_id = workspace and provider_id <> agent;
  insert into public.agents(tenant_id, provider_id, name, enabled) values (workspace, agent, agent_name, true)
    on conflict (tenant_id, provider_id) do update set enabled = true, name = excluded.name;
end $$;

create function public.admin_create_subaccount(workspace uuid, workspace_name text, zone text, money text,
  member uuid, agent text, agent_name text, secret text, provider_zone text) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise insufficient_privilege; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = zone) then
    raise exception 'Use an IANA timezone such as Asia/Kolkata.';
  end if;
  insert into public.workspaces(id, name, timezone, currency) values (workspace, trim(workspace_name), zone, money);
  insert into public.memberships(tenant_id, user_id, role) values (workspace, auth.uid(), 'owner');
  insert into public.memberships(tenant_id, user_id, role) values (workspace, member, 'manager');
  perform public.admin_assign_agent(workspace, agent, agent_name, secret, provider_zone);
  return workspace;
end $$;

create function public.admin_add_member(workspace uuid, member uuid, new_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise insufficient_privilege; end if;
  if new_role not in ('manager','sales','viewer') then raise exception 'Choose a valid role.'; end if;
  insert into public.memberships(tenant_id, user_id, role) values (workspace, member, new_role);
end $$;

create function public.admin_set_status(workspace uuid, new_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise insufficient_privilege; end if;
  update public.workspaces set status = new_status where id = workspace;
end $$;

-- Re-encrypted copies of a rotated provider key, including suspended sub-accounts.
create function public.admin_set_credential(workspace uuid, secret text, zone text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise insufficient_privilege; end if;
  update public.integrations set credential = secret, provider_timezone = zone where tenant_id = workspace;
end $$;

create function public.admin_accounts(date_start timestamptz, date_end timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise insufficient_privilege; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id', w.id, 'name', w.name, 'status', w.status, 'timezone', w.timezone, 'currency', w.currency,
    'agent_id', a.provider_id, 'agent_name', a.name, 'last_sync', i.last_sync,
    'calls', s.calls, 'completed', s.completed, 'seconds', s.seconds,
    'users', coalesce((select jsonb_agg(jsonb_build_object('id', m.user_id, 'email', u.email, 'role', m.role, 'active', m.active) order by u.email)
      from public.memberships m join auth.users u on u.id = m.user_id where m.tenant_id = w.id and m.role <> 'owner'), '[]')
  ) order by w.created_at desc)
  from public.workspaces w
  left join public.agents a on a.tenant_id = w.id and a.enabled
  left join public.integrations i on i.tenant_id = w.id
  cross join lateral (select count(*) as calls, count(*) filter (where c.outcome = 'completed') as completed,
      coalesce(sum(c.duration), 0) as seconds
    from public.calls c where c.tenant_id = w.id and c.channel = 'Call'
      and c.started_at >= date_start and c.started_at < date_end) s), '[]');
end $$;

create or replace function public.workspace_report(workspace uuid, date_start timestamptz, date_end timestamptz)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with phone_calls as (
    select * from public.calls where tenant_id=workspace and channel='Call'
      and started_at>=date_start and started_at<date_end
  ), period_leads as (
    select * from public.leads where tenant_id=workspace and created_at>=date_start and created_at<date_end
  ), daily as (
    select to_char(started_at at time zone (select timezone from public.workspaces where id=workspace),'YYYY-MM-DD') as day,
      count(*) as attempts from phone_calls group by 1 order by 1
  ), outcomes as (
    select coalesce(outcome,'Unknown') as label,count(*) as count from phone_calls group by 1
  ), sentiments as (
    select coalesce(sentiment,'Unknown') as label,count(*) as count from phone_calls group by 1
  ), directions as (
    select coalesce(direction,'Unknown') as label,count(*) as count from phone_calls group by 1
  ), stages as (
    select stage as label,count(*) as count from period_leads group by 1
  )
  select jsonb_build_object(
    'agent',(select name from public.agents where tenant_id=workspace and enabled),
    'attempts',(select count(*) from phone_calls),
    'completed',(select count(*) from phone_calls where outcome='completed'),
    'duration',(select round(avg(duration)) from phone_calls),
    'seconds',(select coalesce(sum(duration),0) from phone_calls),
    'new_leads',(select count(*) from period_leads),
    'qualified',(select count(distinct lead_id) from public.lead_events where tenant_id=workspace
      and detail->>'stage'='Qualified' and detail->>'previous stage' is distinct from 'Qualified'
      and created_at>=date_start and created_at<date_end),
    'confirmed',(select count(*) from public.appointments where tenant_id=workspace and status='confirmed'
      and created_at>=date_start and created_at<date_end),
    'overdue',(select count(*) from public.tasks where tenant_id=workspace and status='open' and due_at<now()),
    'daily',coalesce((select jsonb_agg(daily order by day) from daily),'[]'),
    'outcomes',coalesce((select jsonb_agg(outcomes order by count desc) from outcomes),'[]'),
    'sentiments',coalesce((select jsonb_agg(sentiments order by count desc) from sentiments),'[]'),
    'directions',coalesce((select jsonb_agg(directions order by count desc) from directions),'[]'),
    'stages',coalesce((select jsonb_agg(stages order by count desc) from stages),'[]')
  )
$$;

revoke execute on function public.is_platform_admin(), public.admin_assign_agent(uuid,text,text,text,text),
  public.admin_create_subaccount(uuid,text,text,text,uuid,text,text,text,text), public.admin_add_member(uuid,uuid,text),
  public.admin_set_status(uuid,text), public.admin_set_credential(uuid,text,text),
  public.admin_accounts(timestamptz,timestamptz) from public, anon;
grant execute on function public.is_platform_admin(), public.admin_assign_agent(uuid,text,text,text,text),
  public.admin_create_subaccount(uuid,text,text,text,uuid,text,text,text,text), public.admin_add_member(uuid,uuid,text),
  public.admin_set_status(uuid,text), public.admin_set_credential(uuid,text,text),
  public.admin_accounts(timestamptz,timestamptz) to authenticated;
