create schema if not exists card_atlas_private;
revoke all on schema card_atlas_private from public;
grant usage on schema card_atlas_private to authenticated;

create table public.workspaces (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  change_seq bigint not null default 0 check (change_seq >= 0),
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  owner_id uuid not null references public.workspaces(owner_id) on delete cascade,
  member_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (owner_id, member_id),
  check (owner_id <> member_id)
);
create index workspace_members_by_user on public.workspace_members (member_id, owner_id);

create table public.contacts (
  owner_id uuid not null references public.workspaces(owner_id) on delete cascade,
  id uuid not null,
  payload jsonb not null,
  version bigint not null check (version > 0),
  change_seq bigint not null check (change_seq > 0),
  deleted boolean not null default false,
  assigned_to uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (owner_id, id),
  unique (owner_id, change_seq),
  check (jsonb_typeof(payload) = 'object'),
  check (not deleted or (payload = '{}'::jsonb and assigned_to is null))
);

create table public.workspace_activity (
  id bigint generated always as identity primary key,
  owner_id uuid not null references public.workspaces(owner_id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  entity_id uuid not null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now()
);
create index workspace_activity_by_owner on public.workspace_activity (owner_id, id desc);

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.contacts enable row level security;
alter table public.workspace_activity enable row level security;

revoke all on public.workspaces, public.workspace_members, public.contacts, public.workspace_activity
  from public, anon, authenticated;
grant select on public.workspaces, public.workspace_members, public.contacts, public.workspace_activity
  to authenticated;

create function card_atlas_private.workspace_access(p_owner uuid, p_write boolean default false)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select (select auth.uid()) is not null and (
    p_owner = (select auth.uid()) or exists (
      select 1 from public.workspace_members as member
      where member.owner_id = p_owner and member.member_id = (select auth.uid())
        and (not p_write or member.role = 'editor')
    )
  );
$$;

revoke all on function card_atlas_private.workspace_access(uuid, boolean) from public, anon, authenticated;
grant execute on function card_atlas_private.workspace_access(uuid, boolean) to authenticated;

create policy workspace_read on public.workspaces for select to authenticated
  using (card_atlas_private.workspace_access(owner_id));
create policy membership_read on public.workspace_members for select to authenticated
  using (owner_id = (select auth.uid()) or member_id = (select auth.uid()));
create policy contact_read on public.contacts for select to authenticated
  using (card_atlas_private.workspace_access(owner_id));
create policy activity_owner_read on public.workspace_activity for select to authenticated
  using (owner_id = (select auth.uid()));

create function public.push_workspace_contact(
  p_owner uuid, p_id uuid, p_payload jsonb, p_expected_version bigint, p_deleted boolean
)
returns table (id uuid, payload jsonb, version bigint, change_seq bigint, deleted boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  current_row public.contacts%rowtype;
  incoming jsonb := case when p_deleted then '{}'::jsonb else p_payload end;
  next_seq bigint;
begin
  if p_owner is null or not card_atlas_private.workspace_access(p_owner, true) then
    raise exception 'Workspace write access required' using errcode = '42501';
  end if;
  if p_deleted and actor <> p_owner then
    raise exception 'Only the workspace owner can delete contacts' using errcode = '42501';
  end if;
  if p_id is null or p_expected_version is null or p_expected_version < 0 or p_deleted is null
      or incoming is null or jsonb_typeof(incoming) <> 'object'
      or octet_length(incoming::text) > 262144
      or (incoming ? 'id' and incoming->>'id' is distinct from p_id::text) then
    raise exception 'Invalid contact change' using errcode = '22023';
  end if;

  if actor = p_owner then
    insert into public.workspaces (owner_id) values (p_owner) on conflict do nothing;
  end if;
  -- Take the same owner row lock for every change and membership mutation.
  -- A higher sequence cannot become visible before a lower one commits.
  perform workspace.owner_id from public.workspaces as workspace
    where workspace.owner_id = p_owner for update;
  if not card_atlas_private.workspace_access(p_owner, true) then
    raise exception 'Workspace write access required' using errcode = '42501';
  end if;

  select contact.* into current_row from public.contacts as contact
    where contact.owner_id = p_owner and contact.id = p_id;
  if current_row.version is distinct from nullif(p_expected_version, 0) then
    -- A network failure can hide a successful response. An identical retry
    -- acknowledges the already-applied mutation without creating a new change.
    if current_row.version - 1 = p_expected_version and current_row.payload = incoming
        and current_row.deleted = p_deleted then
      return query select current_row.id, current_row.payload, current_row.version,
        current_row.change_seq, current_row.deleted;
    end if;
    return;
  end if;
  if p_deleted and current_row.version is null then
    return;
  end if;

  update public.workspaces as workspace set change_seq = workspace.change_seq + 1
    where workspace.owner_id = p_owner returning workspace.change_seq into next_seq;
  insert into public.contacts as contact (owner_id, id, payload, version, change_seq, deleted, assigned_to)
    values (p_owner, p_id, incoming, p_expected_version + 1, next_seq, p_deleted,
      case when p_deleted then null else current_row.assigned_to end)
    on conflict on constraint contacts_pkey do update set
      payload = excluded.payload,
      version = excluded.version,
      change_seq = excluded.change_seq,
      deleted = excluded.deleted,
      assigned_to = excluded.assigned_to,
      updated_at = clock_timestamp()
    returning contact.* into current_row;
  insert into public.workspace_activity (owner_id, actor_id, entity_id, action)
    values (p_owner, actor, p_id, case when p_deleted then 'contact.deleted'
      when p_expected_version = 0 then 'contact.created' else 'contact.updated' end);
  return query select current_row.id, current_row.payload, current_row.version,
    current_row.change_seq, current_row.deleted;
end;
$$;

create function public.pull_workspace_contacts(p_owner uuid, p_after bigint default 0, p_limit integer default 100)
returns table (id uuid, payload jsonb, version bigint, change_seq bigint, deleted boolean)
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if p_owner is null or not card_atlas_private.workspace_access(p_owner) then
    raise exception 'Workspace read access required' using errcode = '42501';
  end if;
  if p_after is null or p_after < 0 or p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'Invalid sync cursor or page size' using errcode = '22023';
  end if;
  return query select contact.id, contact.payload, contact.version, contact.change_seq, contact.deleted
    from public.contacts as contact where contact.owner_id = p_owner and contact.change_seq > p_after
    order by contact.change_seq limit p_limit;
end;
$$;

create function public.push_contact(p_id uuid, p_payload jsonb, p_expected_version bigint, p_deleted boolean)
returns table (id uuid, payload jsonb, version bigint, change_seq bigint, deleted boolean)
language sql security invoker set search_path = ''
as $$
  select * from public.push_workspace_contact((select auth.uid()), p_id, p_payload, p_expected_version, p_deleted);
$$;

create function public.pull_contacts(p_after bigint default 0, p_limit integer default 100)
returns table (id uuid, payload jsonb, version bigint, change_seq bigint, deleted boolean)
language sql stable security invoker set search_path = ''
as $$
  select * from public.pull_workspace_contacts((select auth.uid()), p_after, p_limit);
$$;

create function public.get_contact(p_id uuid)
returns table (id uuid, payload jsonb, version bigint, change_seq bigint, deleted boolean)
language sql stable security invoker set search_path = ''
as $$
  select contact.id, contact.payload, contact.version, contact.change_seq, contact.deleted
    from public.contacts as contact where contact.owner_id = (select auth.uid()) and contact.id = p_id;
$$;

create function public.ensure_personal_workspace()
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
begin
  if actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  insert into public.workspaces (owner_id) values (actor) on conflict do nothing;
  return actor;
end;
$$;

create function public.set_workspace_member(p_member uuid, p_role text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  previous_role text;
begin
  if actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_member is null or p_member = actor or (p_role is not null and p_role not in ('editor', 'viewer')) then
    raise exception 'Invalid member or role' using errcode = '22023';
  end if;

  insert into public.workspaces (owner_id) values (actor) on conflict do nothing;
  perform workspace.owner_id from public.workspaces as workspace where workspace.owner_id = actor for update;
  select member.role into previous_role from public.workspace_members as member
    where member.owner_id = actor and member.member_id = p_member;
  if previous_role is not distinct from p_role then
    return;
  end if;
  if p_role is null then
    delete from public.workspace_members where owner_id = actor and member_id = p_member;
    update public.contacts set assigned_to = null where owner_id = actor and assigned_to = p_member;
  else
    insert into public.workspace_members (owner_id, member_id, role) values (actor, p_member, p_role)
      on conflict (owner_id, member_id) do update set role = excluded.role;
  end if;
  insert into public.workspace_activity (owner_id, actor_id, entity_id, action, details)
    values (actor, actor, p_member, case when p_role is null then 'member.revoked' else 'member.updated' end,
      jsonb_build_object('role', p_role));
end;
$$;

create function public.assign_workspace_contact(p_id uuid, p_member uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
begin
  if actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  perform workspace.owner_id from public.workspaces as workspace where workspace.owner_id = actor for update;
  if p_member is not null and p_member <> actor and not exists (
    select 1 from public.workspace_members as member where member.owner_id = actor and member.member_id = p_member
  ) then
    raise exception 'Assignee must be a workspace member' using errcode = '22023';
  end if;
  update public.contacts set assigned_to = p_member
    where owner_id = actor and id = p_id and not deleted and assigned_to is distinct from p_member;
  if not found then
    return false;
  end if;
  insert into public.workspace_activity (owner_id, actor_id, entity_id, action, details)
    values (actor, actor, p_id, 'contact.assigned', jsonb_build_object('member_id', p_member));
  return true;
end;
$$;

create function public.purge_personal_contacts()
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  starting_seq bigint;
  purged bigint;
begin
  if actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select workspace.change_seq into starting_seq from public.workspaces as workspace
    where workspace.owner_id = actor for update;
  if not found then
    return 0;
  end if;

  with pending as (
    select contact.id, row_number() over (order by contact.id) as sequence_offset
      from public.contacts as contact where contact.owner_id = actor and not contact.deleted
  )
  update public.contacts as contact set payload = '{}'::jsonb, deleted = true, assigned_to = null,
    version = contact.version + 1, change_seq = starting_seq + pending.sequence_offset, updated_at = clock_timestamp()
    from pending where contact.owner_id = actor and contact.id = pending.id;
  get diagnostics purged = row_count;
  if purged > 0 then
    update public.workspaces set change_seq = starting_seq + purged where owner_id = actor;
    insert into public.workspace_activity (owner_id, actor_id, entity_id, action, details)
      values (actor, actor, actor, 'workspace.contacts_purged', jsonb_build_object('count', purged));
  end if;
  return purged;
end;
$$;

revoke all on function public.push_workspace_contact(uuid, uuid, jsonb, bigint, boolean),
  public.pull_workspace_contacts(uuid, bigint, integer), public.push_contact(uuid, jsonb, bigint, boolean),
  public.pull_contacts(bigint, integer), public.get_contact(uuid), public.set_workspace_member(uuid, text),
  public.ensure_personal_workspace(), public.assign_workspace_contact(uuid, uuid), public.purge_personal_contacts()
  from public, anon, authenticated;
grant execute on function public.push_workspace_contact(uuid, uuid, jsonb, bigint, boolean),
  public.pull_workspace_contacts(uuid, bigint, integer), public.push_contact(uuid, jsonb, bigint, boolean),
  public.pull_contacts(bigint, integer), public.get_contact(uuid), public.set_workspace_member(uuid, text),
  public.ensure_personal_workspace(), public.assign_workspace_contact(uuid, uuid), public.purge_personal_contacts()
  to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('card-images', 'card-images', false, 26214400,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
    'image/gif', 'image/bmp', 'image/tiff', 'image/x-adobe-dng', 'image/avif'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create function card_atlas_private.card_path_access(p_name text, p_write boolean default false)
returns boolean
language sql stable security invoker set search_path = ''
as $$
  select case when (storage.foldername(p_name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then card_atlas_private.workspace_access((storage.foldername(p_name))[1]::uuid, p_write)
    else false end;
$$;
revoke all on function card_atlas_private.card_path_access(text, boolean) from public, anon, authenticated;
grant execute on function card_atlas_private.card_path_access(text, boolean) to authenticated;

create policy card_image_read on storage.objects for select to authenticated
  using (bucket_id = 'card-images' and card_atlas_private.card_path_access(name));
create policy card_image_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'card-images' and card_atlas_private.card_path_access(name, true));
create policy card_image_update on storage.objects for update to authenticated
  using (bucket_id = 'card-images' and (storage.foldername(name))[1] = (select auth.uid()::text))
  with check (bucket_id = 'card-images' and (storage.foldername(name))[1] = (select auth.uid()::text));
create policy card_image_delete on storage.objects for delete to authenticated
  using (bucket_id = 'card-images' and (storage.foldername(name))[1] = (select auth.uid()::text));
