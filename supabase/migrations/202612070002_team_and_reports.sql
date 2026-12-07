create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.workspaces,
  email text not null check(length(email) between 3 and 320),
  role text not null check(role in ('manager','sales','viewer')),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  revoked_at timestamptz
);
alter table public.invitations enable row level security;
revoke all on public.invitations from anon, authenticated;
grant select, insert(tenant_id,email,role) on public.invitations to authenticated;
create policy invitation_read on public.invitations for select using(public.workspace_role(tenant_id)='owner');
create policy invitation_insert on public.invitations for insert with check(public.workspace_role(tenant_id)='owner');

create function public.accept_invitation(invitation uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare selected public.invitations%rowtype;
begin
  select i.* into selected from public.invitations i
    join public.workspaces w on w.id=i.tenant_id and w.status='active'
    join auth.users u on u.id=auth.uid() and u.email_confirmed_at is not null and lower(u.email)=lower(i.email)
    where i.id=invitation and i.revoked_at is null and i.accepted_at is null and i.expires_at>now()
    for update of i;
  if not found then raise insufficient_privilege; end if;
  insert into public.memberships(tenant_id,user_id,role)
    values(selected.tenant_id,auth.uid(),selected.role)
    on conflict (tenant_id,user_id) do nothing;
  update public.invitations set accepted_at=now() where id=invitation;
  return selected.tenant_id;
end $$;
create function public.revoke_invitation(invitation uuid) returns boolean
language sql security definer set search_path = '' as $$
  with revoked as (update public.invitations set revoked_at=now()
    where id=invitation and public.workspace_role(tenant_id)='owner' and accepted_at is null
    returning id) select exists(select 1 from revoked)
$$;
create function public.update_member(workspace uuid, member uuid, new_role text, enabled boolean) returns boolean
language sql security definer set search_path = '' as $$
  with changed as (update public.memberships set role=new_role,active=enabled
    where tenant_id=workspace and user_id=member and role<>'owner' and new_role in ('manager','sales','viewer')
    and public.workspace_role(workspace)='owner' returning user_id) select exists(select 1 from changed)
$$;

create function public.workspace_report(workspace uuid, date_start timestamptz, date_end timestamptz)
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
  ), stages as (
    select stage as label,count(*) as count from period_leads group by 1
  ), performance as (
    select a.name as label,count(*) as count from phone_calls c
      join public.agents a on a.tenant_id=c.tenant_id and a.provider_id=c.agent_provider_id group by 1 order by 2 desc
  )
  select jsonb_build_object(
    'attempts',(select count(*) from phone_calls),
    'completed',(select count(*) from phone_calls where outcome='completed'),
    'duration',(select round(avg(duration)) from phone_calls),
    'duration_count',(select count(duration) from phone_calls),
    'new_leads',(select count(*) from period_leads),
    'qualified',(select count(distinct lead_id) from public.lead_events where tenant_id=workspace
      and detail->>'stage'='Qualified' and detail->>'previous stage' is distinct from 'Qualified'
      and created_at>=date_start and created_at<date_end),
    'confirmed',(select count(*) from public.appointments where tenant_id=workspace and status='confirmed'
      and created_at>=date_start and created_at<date_end),
    'overdue',(select count(*) from public.tasks where tenant_id=workspace and status='open' and due_at<now()),
    'daily',coalesce((select jsonb_agg(daily order by day) from daily),'[]'),
    'outcomes',coalesce((select jsonb_agg(outcomes) from outcomes),'[]'),
    'stages',coalesce((select jsonb_agg(stages) from stages),'[]'),
    'agents',coalesce((select jsonb_agg(performance order by count desc) from performance),'[]')
  )
$$;
revoke execute on function public.accept_invitation(uuid),public.revoke_invitation(uuid),
  public.update_member(uuid,uuid,text,boolean),public.workspace_report(uuid,timestamptz,timestamptz) from public,anon;
grant execute on function public.accept_invitation(uuid),public.revoke_invitation(uuid),
  public.update_member(uuid,uuid,text,boolean),public.workspace_report(uuid,timestamptz,timestamptz) to authenticated;
