begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(36);

insert into auth.users (id, email) values
  ('10000000-0000-4000-8000-000000000001', 'atlas-owner@example.test'),
  ('10000000-0000-4000-8000-000000000002', 'atlas-viewer@example.test'),
  ('10000000-0000-4000-8000-000000000003', 'atlas-editor@example.test');

set local role anon;
select throws_ok($$select * from public.pull_contacts(0, 100)$$, '42501',
  'permission denied for function pull_contacts', 'Anonymous caller cannot use sync');
select throws_ok($$select public.ensure_personal_workspace()$$, '42501',
  'permission denied for function ensure_personal_workspace', 'Anonymous caller cannot create a workspace');

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';

select is(public.ensure_personal_workspace(), '10000000-0000-4000-8000-000000000001'::uuid,
  'A user can provision their personal workspace before syncing any contact');
select is((select version from public.push_contact('20000000-0000-4000-8000-000000000001',
  '{"fullName":"Fictional Owner Contact"}', 0, false)), 1::bigint, 'Owner creates a contact');
select is((select version from public.push_contact('20000000-0000-4000-8000-000000000001',
  '{"fullName":"Fictional Owner Contact"}', 0, false)), 1::bigint, 'Same retry preserves the version');
select is((select change_seq from public.push_contact('20000000-0000-4000-8000-000000000002',
  '{"fullName":"Fictional Second Contact"}', 0, false)), 2::bigint, 'Retry did not advance the cursor');
select is((select count(*) from public.pull_contacts(0, 1)), 1::bigint, 'Pull honors page size');
select is((select id from public.pull_contacts(1, 100)),
  '20000000-0000-4000-8000-000000000002'::uuid, 'Pull resumes after the supplied cursor');
select is_empty($$select * from public.push_contact('20000000-0000-4000-8000-000000000001',
  '{"fullName":"Stale Edit"}', 0, false)$$, 'Stale overwrite is rejected');
select is((select payload->>'fullName' from public.get_contact('20000000-0000-4000-8000-000000000001')),
  'Fictional Owner Contact', 'Get can load the current version after a conflict');
select throws_ok($$update public.contacts set payload = '{}'$$, '42501',
  'permission denied for table contacts', 'Direct updates cannot bypass version checks');

select lives_ok($$insert into storage.objects (bucket_id, name)
  values ('card-images', '10000000-0000-4000-8000-000000000001/front.jpg')$$,
  'Owner can insert a card image in their prefix');
select throws_ok($$insert into storage.objects (bucket_id, name)
  values ('card-images', 'invalid-prefix/front.jpg')$$, '42501',
  'new row violates row-level security policy for table "objects"', 'Malformed storage prefix is rejected');
select lives_ok($$select public.set_workspace_member('10000000-0000-4000-8000-000000000002', 'viewer')$$,
  'Owner grants read access');
select lives_ok($$select public.set_workspace_member('10000000-0000-4000-8000-000000000003', 'editor')$$,
  'Owner grants edit access');

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';

select is_empty($$select * from public.pull_contacts(0, 100)$$, 'Personal sync excludes team records');
select is((select count(*) from public.pull_workspace_contacts('10000000-0000-4000-8000-000000000001', 0, 100)),
  2::bigint, 'Viewer can pull their shared workspace');
select throws_ok($$select * from public.push_workspace_contact('10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001', '{}', 1, false)$$, '42501',
  'Workspace write access required', 'Viewer cannot write to their shared workspace');
select is((select count(*) from storage.objects where bucket_id = 'card-images'), 1::bigint,
  'Viewer can read shared card images');
select throws_ok($$insert into storage.objects (bucket_id, name)
  values ('card-images', '10000000-0000-4000-8000-000000000001/viewer.jpg')$$, '42501',
  'new row violates row-level security policy for table "objects"', 'Viewer cannot write shared card images');
select is_empty($$select * from public.workspace_activity
  where owner_id = '10000000-0000-4000-8000-000000000001'$$, 'Activity is visible only to the workspace owner');

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000003';

select is((select version from public.push_workspace_contact('10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001', '{"fullName":"Reviewed Fictional Contact"}', 1, false)),
  2::bigint, 'Editor can modify a shared contact');
select throws_ok($$select * from public.push_workspace_contact('10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001', null, 2, true)$$, '42501',
  'Only the workspace owner can delete contacts', 'An editor cannot delete a shared contact');
select lives_ok($$delete from storage.objects where bucket_id = 'card-images'$$,
  'An attempted delegated image deletion completes without changing visible rows');
select is((select count(*) from storage.objects where bucket_id = 'card-images'), 1::bigint,
  'An editor cannot delete an image in a delegated workspace');
select is(public.assign_workspace_contact('20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000003'), false, 'Editor cannot change assignment in another workspace');

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';

select is((select actor_id from public.workspace_activity where action = 'contact.updated'
  and entity_id = '20000000-0000-4000-8000-000000000001'),
  '10000000-0000-4000-8000-000000000003'::uuid, 'Owner can audit a collaborator edit');
select is(public.assign_workspace_contact('20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000003'), true, 'Owner can assign the contact to an editor');
select lives_ok($$select public.set_workspace_member('10000000-0000-4000-8000-000000000002', null)$$,
  'Owner can revoke workspace access');
select is((select payload from public.push_contact('20000000-0000-4000-8000-000000000001',
  '{"private":"delete this text"}', 2, true)), '{}'::jsonb, 'Delete removes the payload from the record');
select is_empty($$select * from public.push_contact('20000000-0000-4000-8000-000000000001',
  '{"fullName":"Offline edit before deletion"}', 2, false)$$, 'Stale edit cannot resurrect a tombstone');
select is(public.purge_personal_contacts(), 1::bigint, 'Purge redacts just the remaining live contact');
select is(public.purge_personal_contacts(), 0::bigint, 'Purge retries are safe');
select is((select count(*) from public.pull_contacts(0, 100) where deleted and payload = '{}'::jsonb),
  2::bigint, 'Purged records remain available as payload-free tombstones for other devices');

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';

select is_empty($$select * from public.contacts
  where owner_id = '10000000-0000-4000-8000-000000000001'$$, 'Revocation denies direct contact reads');
select is_empty($$select * from storage.objects where bucket_id = 'card-images'$$, 'Revocation denies card image reads');

select * from finish();
rollback;
