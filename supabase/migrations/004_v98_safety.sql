-- V98: one small, bounded rate-limit row per account/action.
-- Run before deploying V98 app-api. No existing user records are changed.
begin;
revoke all privileges on table public.app_telemetry_events from anon, authenticated, public;
create table if not exists public.app_api_rate_limits (
  account_id uuid not null references public.app_accounts(id) on delete cascade,
  action text not null check (action in ('sync-meta','sync-pull','sync-push','telemetry-batch')),
  window_started timestamptz not null default now(),
  requests integer not null check (requests > 0),
  primary key (account_id, action)
);
alter table public.app_api_rate_limits enable row level security;
revoke all privileges on table public.app_api_rate_limits from anon, authenticated, public;
grant select, insert, update, delete on table public.app_api_rate_limits to service_role;
create or replace function public.app_v98_allow_request(p_account uuid, p_action text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  allowed_count integer;
  changed integer;
  current_time_stamp timestamptz := clock_timestamp();
begin
  allowed_count := case p_action
    when 'sync-meta' then 60
    when 'sync-pull' then 30
    when 'sync-push' then 20
    when 'telemetry-batch' then 20
    else 0 end;
  if allowed_count = 0 then return false; end if;
  insert into public.app_api_rate_limits as limits(account_id, action, window_started, requests)
    values (p_account, p_action, current_time_stamp, 1)
  on conflict (account_id, action) do update
    set window_started = case when limits.window_started <= current_time_stamp - interval '1 minute' then current_time_stamp else limits.window_started end,
        requests = case when limits.window_started <= current_time_stamp - interval '1 minute' then 1 else limits.requests + 1 end
    where limits.window_started <= current_time_stamp - interval '1 minute' or limits.requests < allowed_count;
  get diagnostics changed = row_count;
  return changed = 1;
end;
$$;
revoke all on function public.app_v98_allow_request(uuid,text) from public, anon, authenticated;
grant execute on function public.app_v98_allow_request(uuid,text) to service_role;
commit;
