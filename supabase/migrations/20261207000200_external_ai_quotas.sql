create table card_atlas_private.provider_project_daily (
  usage_date date not null,
  feature text not null,
  requests integer not null check (requests >= 0),
  primary key (usage_date, feature)
);

create table card_atlas_private.provider_user_daily (
  usage_date date not null,
  feature text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  requests integer not null check (requests >= 0),
  primary key (usage_date, feature, user_id)
);

alter table card_atlas_private.provider_project_daily enable row level security;
alter table card_atlas_private.provider_user_daily enable row level security;

create function card_atlas_private.reserve_external_request(
  p_user uuid, p_feature text, p_user_limit integer, p_project_limit integer
)
returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  today date := (statement_timestamp() at time zone 'UTC')::date;
  project_requests integer;
  user_requests integer;
begin
  if p_user is null then
    return false;
  end if;
  insert into card_atlas_private.provider_project_daily (usage_date, feature, requests)
    values (today, p_feature, 0)
    on conflict do nothing;
  select requests into project_requests from card_atlas_private.provider_project_daily
    where usage_date = today and feature = p_feature for update;
  if project_requests >= p_project_limit then
    return false;
  end if;
  select requests into user_requests from card_atlas_private.provider_user_daily
    where usage_date = today and feature = p_feature and user_id = p_user;
  if coalesce(user_requests, 0) >= p_user_limit then
    return false;
  end if;

  insert into card_atlas_private.provider_user_daily as usage (usage_date, feature, user_id, requests)
    values (today, p_feature, p_user, 1)
    on conflict (usage_date, feature, user_id) do update set requests = usage.requests + 1;
  update card_atlas_private.provider_project_daily set requests = project_requests + 1
    where usage_date = today and feature = p_feature;
  delete from card_atlas_private.provider_user_daily where usage_date < today - 1 and feature = p_feature;
  delete from card_atlas_private.provider_project_daily where usage_date < today - 1 and feature = p_feature;
  return true;
end;
$$;

create function public.reserve_cloud_ocr(p_user uuid)
returns boolean
language sql security definer set search_path = ''
as $$
  select card_atlas_private.reserve_external_request(p_user, 'cloud_ocr', 15, 100);
$$;

create function public.reserve_relationship_ai(p_user uuid)
returns boolean
language sql security definer set search_path = ''
as $$
  select card_atlas_private.reserve_external_request(p_user, 'relationship_ai', 5, 30);
$$;

revoke all on function card_atlas_private.reserve_external_request(uuid, text, integer, integer)
  from public, anon, authenticated;
revoke all on function public.reserve_cloud_ocr(uuid), public.reserve_relationship_ai(uuid)
  from public, anon, authenticated;
grant execute on function public.reserve_cloud_ocr(uuid), public.reserve_relationship_ai(uuid) to service_role;
