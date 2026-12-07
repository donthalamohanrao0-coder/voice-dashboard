begin;
insert into auth.users(id,email,email_confirmed_at) values
  ('10000000-0000-0000-0000-000000000001','owner-one@example.invalid',now()),
  ('10000000-0000-0000-0000-000000000002','owner-two@example.invalid',now()),
  ('10000000-0000-0000-0000-000000000003','sales@example.invalid',now()),
  ('10000000-0000-0000-0000-000000000004','viewer@example.invalid',now()),
  ('10000000-0000-0000-0000-000000000005','manager@example.invalid',now());
insert into public.workspaces(id,name) values
  ('20000000-0000-0000-0000-000000000001','Northstar Realty'),
  ('20000000-0000-0000-0000-000000000002','Cedar Motors');
insert into public.memberships(tenant_id,user_id,role) values
  ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','owner'),
  ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','owner'),
  ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003','sales'),
  ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000004','viewer'),
  ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000005','manager');
insert into public.leads(id,tenant_id,name,phone,owner_id) values
  ('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Assigned','+15550101001','10000000-0000-0000-0000-000000000003'),
  ('30000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','Unassigned','+15550101002',null),
  ('30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000002','Other workspace','+15550101001',null);
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',true);
do $$
begin
  if (select count(*) from public.leads) <> 1 then raise exception 'Sales lead visibility mismatch'; end if;
  update public.leads set stage='Qualified' where name='Assigned';
  if (select count(*) from public.lead_events where kind='Updated') <> 1 then raise exception 'Stage update missing from history'; end if;
  begin
    update public.leads set name='Unauthorized change' where name='Assigned';
    raise exception 'Sales changed restricted lead fields';
  exception when insufficient_privilege then null; end;
  begin
    update public.memberships set role='owner' where user_id=auth.uid();
    raise exception 'Sales escalated role';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000004',true);
do $$
begin
  if (select count(*) from public.leads) <> 2 then raise exception 'Viewer lead visibility mismatch'; end if;
  update public.leads set stage='Lost';
  if found then raise exception 'Viewer mutation allowed'; end if;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000005',true);
do $$
begin
  if exists(select 1 from public.integrations) then raise exception 'Manager accessed an integration'; end if;
  begin
    insert into public.tasks(tenant_id,lead_id,title,due_at)
      values('20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003','Forbidden',now());
    raise exception 'Cross-tenant foreign key allowed';
  exception when foreign_key_violation then null; end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
do $$
declare workspace uuid := '20000000-0000-0000-0000-000000000001';
declare lead uuid := '30000000-0000-0000-0000-000000000001';
declare record jsonb := '[{"provider_id":"123","direction":"inbound","channel":"Call","from_number":"+15550101001","outcome":"completed","duration":10}]';
begin
  insert into public.integrations(tenant_id,credential,provider_timezone) values(workspace,'fixture','UTC');
  insert into public.agents(tenant_id,provider_id,name) values(workspace,'10','Fixture agent');
  update public.agents set enabled=true where tenant_id=workspace and provider_id='10';
  perform public.sync_calls(workspace,'10',record);
  perform public.sync_calls(workspace,'10',record);
  if (select count(*) from public.calls where lead_id=lead) <> 1 then raise exception 'Replay or call matching failed'; end if;
  insert into public.appointments(tenant_id,lead_id,resource,starts_at,ends_at,status)
    values(workspace,lead,'Room A','2026-12-07 10:00Z','2026-12-07 11:00Z','confirmed');
  begin
    insert into public.appointments(tenant_id,lead_id,resource,starts_at,ends_at,status)
      values(workspace,lead,'room a','2026-12-07 10:30Z','2026-12-07 11:30Z','confirmed');
    raise exception 'Overlapping booking was accepted';
  exception when exclusion_violation then null; end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
do $$
begin
  if (select count(*) from public.leads) <> 1 or exists(select 1 from public.calls) then
    raise exception 'Cross-workspace reads leaked records';
  end if;
end $$;
rollback;
