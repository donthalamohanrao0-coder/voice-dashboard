-- Run against a development database after applying all migrations. Rolls back.
begin;
delete from public.platform_admins;
insert into auth.users(id,email,email_confirmed_at) values
  ('11000000-0000-0000-0000-000000000001','admin@example.invalid',now()),
  ('11000000-0000-0000-0000-000000000002','client-one@example.invalid',now()),
  ('11000000-0000-0000-0000-000000000003','client-two@example.invalid',now());
insert into public.platform_admins(user_id) values ('11000000-0000-0000-0000-000000000001');
do $$
begin
  insert into public.platform_admins(user_id) values ('11000000-0000-0000-0000-000000000002');
  raise exception 'Second platform admin accepted';
exception when unique_violation then null;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','11000000-0000-0000-0000-000000000001',true);
do $$
begin
  perform public.admin_create_subaccount('21000000-0000-0000-0000-000000000001','One','Asia/Kolkata','INR',
    '11000000-0000-0000-0000-000000000002','900001','Agent A','cipher','UTC');
  begin
    perform public.admin_create_subaccount('21000000-0000-0000-0000-000000000002','Two','Asia/Kolkata','INR',
      '11000000-0000-0000-0000-000000000003','900001','Agent A','cipher','UTC');
    raise exception 'Agent assigned twice';
  exception when raise_exception then
    if sqlerrm = 'Agent assigned twice' then raise; end if;
  end;
  perform public.admin_create_subaccount('21000000-0000-0000-0000-000000000002','Two','Asia/Kolkata','INR',
    '11000000-0000-0000-0000-000000000003','900002','Agent B','cipher','UTC');
  perform public.admin_assign_agent('21000000-0000-0000-0000-000000000001','900003','Agent C','cipher','UTC');
  if (select count(*) from public.agents where tenant_id='21000000-0000-0000-0000-000000000001' and enabled) <> 1 then
    raise exception 'Sub-account must have exactly one agent';
  end if;
  if (select count(*) from jsonb_array_elements(public.admin_accounts(now()-interval '1 day',now())) x
      where x->>'id' like '21000000%') <> 2 then raise exception 'Admin account list mismatch'; end if;
end $$;
select set_config('request.jwt.claim.sub','11000000-0000-0000-0000-000000000002',true);
do $$
begin
  if (select count(*) from public.workspaces) <> 1 then raise exception 'Sub-account sees other workspaces'; end if;
  if exists(select 1 from public.integrations) or exists(select 1 from public.platform_settings) then
    raise exception 'Sub-account read provider credentials';
  end if;
  update public.agents set enabled=false;
  if found then raise exception 'Sub-account changed its agent'; end if;
  begin
    perform public.admin_accounts(now()-interval '1 day',now());
    raise exception 'Sub-account listed all accounts';
  exception when insufficient_privilege then null; end;
  begin
    perform public.create_workspace('Mine','UTC','INR');
    raise exception 'Sub-account created a workspace';
  exception when insufficient_privilege then null; end;
  if public.workspace_report('21000000-0000-0000-0000-000000000001',now()-interval '1 day',now())->>'agent' <> 'Agent C' then
    raise exception 'Report agent mismatch';
  end if;
end $$;
select set_config('request.jwt.claim.sub','11000000-0000-0000-0000-000000000001',true);
select public.admin_set_status('21000000-0000-0000-0000-000000000001','suspended');
select set_config('request.jwt.claim.sub','11000000-0000-0000-0000-000000000002',true);
do $$
begin
  if exists(select 1 from public.workspaces) or exists(select 1 from public.agents) then
    raise exception 'Suspended sub-account still has access';
  end if;
end $$;
rollback;
