begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(6);

delete from card_atlas_private.provider_user_daily;
delete from card_atlas_private.provider_project_daily;

insert into auth.users (id, email) values
  ('10000000-0000-4000-8000-000000000011', 'atlas-cloud-user@example.test'),
  ('10000000-0000-4000-8000-000000000012', 'atlas-cloud-other@example.test');

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000011';
select throws_ok($$select public.reserve_cloud_ocr('10000000-0000-4000-8000-000000000011')$$,
  '42501', 'permission denied for function reserve_cloud_ocr', 'Mobile tokens cannot alter provider quotas');
select throws_ok($$select public.reserve_relationship_ai('10000000-0000-4000-8000-000000000011')$$,
  '42501', 'permission denied for function reserve_relationship_ai', 'Mobile tokens cannot change AI quotas');

set local role service_role;
select is((select count(*) from generate_series(1, 16) as n
  where case when n > 0 then public.reserve_cloud_ocr('10000000-0000-4000-8000-000000000011') else false end),
  15::bigint, 'A single account can reserve at most 15 requests a day');
select is(public.reserve_cloud_ocr('10000000-0000-4000-8000-000000000012'), true,
  'One user reaching the personal limit does not block others');

reset role;
update card_atlas_private.provider_project_daily set requests = 100 where feature = 'cloud_ocr';
set local role service_role;
select is(public.reserve_cloud_ocr('10000000-0000-4000-8000-000000000012'), false,
  'Project limit applies across users');
select is((select count(*) from generate_series(1, 6) as n
  where case when n > 0 then public.reserve_relationship_ai('10000000-0000-4000-8000-000000000012') else false end),
  5::bigint, 'Relationship AI uses an independent quota');

select * from finish();
rollback;
