begin;
select plan(64);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.test'), ('00000000-0000-0000-0000-00000000000b', 'b@example.test'), ('00000000-0000-0000-0000-00000000000c', 'c@example.test');
insert into projects (id, user_id, name) values
  ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 'A'),
  ('00000000-0000-0000-0001-00000000000b', '00000000-0000-0000-0000-00000000000b', 'B');

-- Structure
select has_table('scene_drafts');
select has_table('scene_versions');
select col_is_pk('scene_drafts', 'project_id', 'one draft per project');
select col_type_is('scene_drafts', 'schema_version', 'text', 'draft schema_version is semver text');
select col_type_is('scene_versions', 'schema_version', 'text', 'version schema_version is semver text');
select is((select count(*) from pg_class where oid in ('scene_drafts'::regclass, 'scene_versions'::regclass) and relrowsecurity), 2::bigint, 'RLS enabled on both tables');
select has_trigger('scene_versions', 'scene_versions_immutable', 'immutability trigger exists');
select has_trigger('scene_versions', 'scene_versions_no_truncate', 'truncate trigger exists');

-- Rows
select lives_ok($$insert into scene_drafts (project_id, user_id, revision, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 1, '0.1.0', '{"schemaVersion":"0.1.0"}')$$, 'draft inserted');
select lives_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 1, '0.1.0', '{"schemaVersion":"0.1.0","v":1}')$$, 'version inserted');
select lives_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000b', '00000000-0000-0000-0000-00000000000b', 1, '0.1.0', '{"schemaVersion":"0.1.0"}')$$, 'version of B inserted');

-- Constraints (23514 = check_violation)
select throws_ok($$insert into scene_drafts (project_id, user_id, revision, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 2, '0.1.0', '{"schemaVersion":"0.1.0"}')$$, '23505', null, 'second draft rejected');
select throws_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 1, '0.1.0', '{"schemaVersion":"0.1.0"}')$$, '23505', null, 'duplicate version rejected');
select throws_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 0, '0.1.0', '{"schemaVersion":"0.1.0"}')$$, '23514', null, 'version must be > 0');
select throws_ok($$update scene_drafts set revision = 0 where project_id = '00000000-0000-0000-0001-00000000000a'$$, '23514', null, 'revision must be > 0');
select throws_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000b', 2, '0.1.0', '{"schemaVersion":"0.1.0"}')$$, '23503', null, 'version with another owner than its project');
select throws_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 9, '1', '{"schemaVersion":"1"}')$$, '23514', null, 'version schema_version 1 rejected');
select throws_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 9, 'abc', '{"schemaVersion":"abc"}')$$, '23514', null, 'version schema_version abc rejected');
select throws_ok($$update scene_drafts set schema_version = '1', data = '{"schemaVersion":"1"}' where project_id = '00000000-0000-0000-0001-00000000000a'$$, '23514', null, 'draft schema_version 1 rejected');
select throws_ok($$update scene_drafts set schema_version = 'abc', data = '{"schemaVersion":"abc"}' where project_id = '00000000-0000-0000-0001-00000000000a'$$, '23514', null, 'draft schema_version abc rejected');
select throws_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 9, '0.1.0', '{"schemaVersion":"0.2.0"}')$$, '23514', null, 'version data.schemaVersion must match');
select throws_ok($$update scene_drafts set schema_version = '0.2.0' where project_id = '00000000-0000-0000-0001-00000000000a'$$, '23514', null, 'draft data.schemaVersion must match');
select throws_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 9, '0.1.0', 'null')$$, '23514', null, 'version data: JSON null rejected');
select throws_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 9, '0.1.0', '[]')$$, '23514', null, 'version data: array rejected');
select throws_ok($$update scene_drafts set data = 'null' where project_id = '00000000-0000-0000-0001-00000000000a'$$, '23514', null, 'draft data: JSON null rejected');
select throws_ok($$update scene_drafts set data = '[]' where project_id = '00000000-0000-0000-0001-00000000000a'$$, '23514', null, 'draft data: array rejected');
select throws_ok($$update scene_drafts set data = jsonb_build_object('schemaVersion', '0.1.0', 'pad', repeat('x', 600000)) where project_id = '00000000-0000-0000-0001-00000000000a'$$, '23514', null, 'draft data over 512 KB rejected');
select throws_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 9, '0.1.0', jsonb_build_object('schemaVersion', '0.1.0', 'pad', repeat('x', 600000)))$$, '23514', null, 'version data over 512 KB rejected');

-- Drafts are mutable and keep updated_at fresh (now() is constant in a transaction: start from an old value)
select lives_ok($$update scene_drafts set updated_at = '2000-01-01' where project_id = '00000000-0000-0000-0001-00000000000a'$$, 'draft updated_at can be set');
select lives_ok($$update scene_drafts set revision = 2, data = '{"schemaVersion":"0.1.0","x":1}' where project_id = '00000000-0000-0000-0001-00000000000a'$$, 'draft is mutable');
select ok((select updated_at > '2000-01-01' from scene_drafts where project_id = '00000000-0000-0000-0001-00000000000a'), 'draft updated_at is refreshed on update');

-- Immutable versions (P0001 = raise_exception); this session is the table owner
select throws_ok($$update scene_versions set data = '{"schemaVersion":"0.1.0","hack":true}' where project_id = '00000000-0000-0000-0001-00000000000a'$$, 'P0001', 'scene_versions are immutable', 'version update rejected');
select throws_ok($$truncate scene_versions$$, 'P0001', 'scene_versions are immutable', 'version truncate rejected');
select is((select data->>'v' from scene_versions where project_id = '00000000-0000-0000-0001-00000000000a'), '1', 'version data intact');

-- Project statuses and job types
select lives_ok($$update projects set status = 'analyzing' where id = '00000000-0000-0000-0001-00000000000a'$$, 'status analyzing');
select lives_ok($$update projects set status = 'preflight' where id = '00000000-0000-0000-0001-00000000000a'$$, 'status preflight');
select lives_ok($$update projects set status = 'approved' where id = '00000000-0000-0000-0001-00000000000a'$$, 'status approved');
select lives_ok($$update projects set status = 'needs_fix' where id = '00000000-0000-0000-0001-00000000000a'$$, 'old status still accepted');
select throws_ok($$update projects set status = 'bogus' where id = '00000000-0000-0000-0001-00000000000a'$$, '23514', null, 'unknown status rejected');
select lives_ok($$insert into jobs (project_id, user_id, type, status) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 'analyze', 'queued')$$, 'job type analyze');
select lives_ok($$insert into jobs (project_id, user_id, type, status) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 'ingest', 'queued')$$, 'ingest and analyze jobs coexist');
select throws_ok($$insert into jobs (project_id, user_id, type, status) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 'analyze', 'running')$$, '23505', null, 'second active analyze job rejected');
select throws_ok($$insert into jobs (project_id, user_id, type, status) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 'bogus', 'queued')$$, '23514', null, 'unknown job type rejected');

-- The backend connects as postgres (DATABASE_URL from the local stack); service_role is checked too
select throws_ok($$update scene_versions set data = data where project_id = '00000000-0000-0000-0001-00000000000a'$$, 'P0001', 'scene_versions are immutable', 'postgres: version update rejected');
select lives_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 3, '0.1.0', '{"schemaVersion":"0.1.0"}')$$, 'postgres: can insert versions');
select lives_ok($$update scene_drafts set revision = revision + 1 where project_id = '00000000-0000-0000-0001-00000000000a'$$, 'postgres: can update drafts');
set local role service_role;
select throws_ok($$update scene_versions set data = data where project_id = '00000000-0000-0000-0001-00000000000a'$$, 'P0001', 'scene_versions are immutable', 'service_role: version update rejected');
select lives_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 4, '0.1.0', '{"schemaVersion":"0.1.0"}')$$, 'service_role: can insert versions');
select lives_ok($$update scene_drafts set revision = revision + 1 where project_id = '00000000-0000-0000-0001-00000000000a'$$, 'service_role: can update drafts');
reset role;

-- RLS as user A
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';
select is((select count(*) from scene_drafts), 1::bigint, 'A sees own draft');
select is((select count(*) from scene_versions), 3::bigint, 'A sees only own versions');
select is((select count(*) from scene_drafts where user_id <> auth.uid()) + (select count(*) from scene_versions where user_id <> auth.uid()), 0::bigint, 'A never sees B rows');
select throws_ok($$insert into scene_drafts (project_id, user_id, revision, schema_version, data) values ('00000000-0000-0000-0001-00000000000b', '00000000-0000-0000-0000-00000000000a', 1, '0.1.0', '{"schemaVersion":"0.1.0"}')$$, '42501', null, 'authenticated cannot insert drafts');
select throws_ok($$insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 7, '0.1.0', '{"schemaVersion":"0.1.0"}')$$, '42501', null, 'authenticated cannot insert versions');
select throws_ok($$update scene_drafts set revision = 9$$, '42501', null, 'authenticated cannot update drafts');
select throws_ok($$update scene_versions set version = 9$$, '42501', null, 'authenticated cannot update versions');
select throws_ok($$delete from scene_versions$$, '42501', null, 'authenticated cannot delete versions');

-- RLS as user B
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}';
select is((select count(*) from scene_drafts), 0::bigint, 'B sees no draft of A');
select is((select count(*) from scene_versions), 1::bigint, 'B sees only own version');

-- anon: no read
set local role anon;
select throws_ok($$select count(*) from scene_drafts$$, '42501', null, 'anon cannot read drafts');
select throws_ok($$select count(*) from scene_versions$$, '42501', null, 'anon cannot read versions');
reset role;

-- Cascades (DELETE stays allowed on versions)
delete from projects where id = '00000000-0000-0000-0001-00000000000a';
select is((select count(*) from scene_drafts where project_id = '00000000-0000-0000-0001-00000000000a'), 0::bigint, 'deleting a project deletes its drafts');
select is((select count(*) from scene_versions where project_id = '00000000-0000-0000-0001-00000000000a'), 0::bigint, 'deleting a project deletes its versions');
insert into projects (id, user_id, name) values ('00000000-0000-0000-0001-00000000000c', '00000000-0000-0000-0000-00000000000c', 'C');
insert into scene_drafts (project_id, user_id, revision, schema_version, data) values ('00000000-0000-0000-0001-00000000000c', '00000000-0000-0000-0000-00000000000c', 1, '0.1.0', '{"schemaVersion":"0.1.0"}');
insert into scene_versions (project_id, user_id, version, schema_version, data) values ('00000000-0000-0000-0001-00000000000c', '00000000-0000-0000-0000-00000000000c', 1, '0.1.0', '{"schemaVersion":"0.1.0"}');
delete from auth.users where id = '00000000-0000-0000-0000-00000000000c';
select is((select count(*) from scene_drafts where user_id = '00000000-0000-0000-0000-00000000000c') + (select count(*) from scene_versions where user_id = '00000000-0000-0000-0000-00000000000c'), 0::bigint, 'deleting a user deletes drafts and versions');

select * from finish();
rollback;
