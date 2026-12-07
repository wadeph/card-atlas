create table public.crm_oauth_states (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('hubspot', 'salesforce', 'dynamics')),
  state_hash text not null unique check (length(state_hash) = 43),
  verifier text not null,
  expires_at timestamptz not null,
  claimed boolean not null default false,
  primary key (user_id, provider)
);

create table public.crm_connections (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('hubspot', 'salesforce', 'dynamics')),
  encrypted_tokens text not null,
  connected_at timestamptz not null default now(),
  refresh_until timestamptz not null default 'epoch',
  refresh_lock uuid,
  push_until timestamptz not null default 'epoch',
  push_lock uuid,
  primary key (user_id, provider)
);

alter table public.crm_oauth_states enable row level security;
alter table public.crm_connections enable row level security;
revoke all on public.crm_oauth_states, public.crm_connections from public, anon, authenticated;
grant select, insert, update, delete on public.crm_oauth_states, public.crm_connections to service_role;

create function public.complete_crm_oauth(p_state_hash text, p_encrypted_tokens text) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  pending public.crm_oauth_states;
begin
  select * into pending from public.crm_oauth_states
  where state_hash = p_state_hash and claimed and expires_at > now()
  for update;
  if not found then return false; end if;
  insert into public.crm_connections (user_id, provider, encrypted_tokens)
    values (pending.user_id, pending.provider, p_encrypted_tokens)
    on conflict (user_id, provider) do update set
      encrypted_tokens = excluded.encrypted_tokens, connected_at = now(),
      refresh_lock = null, refresh_until = 'epoch', push_lock = null, push_until = 'epoch';
  delete from public.crm_oauth_states where state_hash = p_state_hash;
  return true;
end;
$$;

create function public.disconnect_crm(p_user_id uuid, p_provider text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.crm_oauth_states where user_id = p_user_id and provider = p_provider;
  delete from public.crm_connections where user_id = p_user_id and provider = p_provider;
end;
$$;

revoke all on function public.complete_crm_oauth(text, text), public.disconnect_crm(uuid, text) from public, anon, authenticated;
grant execute on function public.complete_crm_oauth(text, text), public.disconnect_crm(uuid, text) to service_role;
