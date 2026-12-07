create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.integrations,
  fingerprint text not null,
  call_id text not null,
  agent_id text not null,
  encrypted_payload text not null,
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  finished_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique(tenant_id,fingerprint)
);
create index webhook_available_idx on public.webhook_events(available_at) where finished_at is null;
alter table public.webhook_events enable row level security;
revoke all on public.webhook_events from anon,authenticated;
grant select,insert,update on public.webhook_events to service_role;

create function public.claim_webhook_events() returns setof public.webhook_events
language sql security invoker set search_path = '' as $$
  update public.webhook_events as event
    set attempts=event.attempts+1,available_at=now()+interval '5 minutes'
    where event.id in (select queued.id from public.webhook_events as queued
      join public.workspaces w on w.id=queued.tenant_id and w.status='active'
      where queued.finished_at is null and queued.available_at<=now() and queued.attempts<8
      order by queued.available_at limit 2 for update of queued skip locked)
    returning event.*
$$;
revoke execute on function public.claim_webhook_events() from public,anon,authenticated;
grant execute on function public.claim_webhook_events() to service_role;
