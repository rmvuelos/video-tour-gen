begin;
select plan(22);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@example.test');
insert into projects (id, user_id, name) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 'A');
insert into project_files (id, project_id, user_id, kind, original_filename, declared_mime, size_bytes) values
  ('00000000-0000-0000-0002-000000000001', '00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 'photo', '1.jpg', 'image/jpeg', 1);

insert into project_files (id, project_id, user_id, kind, original_filename, declared_mime, size_bytes) values
  ('00000000-0000-0000-0002-000000000002', '00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 'plan', 'p.pdf', 'application/pdf', 1);

select has_column('project_files', 'room_hint', 'room_hint exists');
select col_type_is('project_files', 'room_hint_confidence', 'real', 'confidence is real');
select col_is_null('project_files', 'room_hint_model', 'the model is null until a hint is written');
select is((select count(*) from project_files where room_hint is not null), 0::bigint, 'no hint by default');

select lives_ok($$update project_files set room_hint = 'kitchen', room_hint_confidence = 0.82, room_hint_model = 'siglip2-base-patch16-224@abc' where id = '00000000-0000-0000-0002-000000000001'$$, 'a full hint is accepted');
select lives_ok($$update project_files set room_hint_confidence = 1 where id = '00000000-0000-0000-0002-000000000001'$$, 'confidence 1 is the upper bound');
select lives_ok($$update project_files set room_hint = null, room_hint_confidence = null, room_hint_model = null where id = '00000000-0000-0000-0002-000000000001'$$, 'a hint can be cleared');

select throws_ok($$update project_files set room_hint = 'other', room_hint_confidence = 0.5, room_hint_model = 'm' where id = '00000000-0000-0000-0002-000000000001'$$, '23514', null, '`other` is never a hint');
select throws_ok($$update project_files set room_hint = 'garage', room_hint_confidence = 0.5, room_hint_model = 'm' where id = '00000000-0000-0000-0002-000000000001'$$, '23514', null, 'a type outside the scene types');
select throws_ok($$update project_files set room_hint = 'kitchen', room_hint_confidence = 1.01, room_hint_model = 'm' where id = '00000000-0000-0000-0002-000000000001'$$, '23514', null, 'confidence over 1');
select throws_ok($$update project_files set room_hint = 'kitchen', room_hint_confidence = -0.1, room_hint_model = 'm' where id = '00000000-0000-0000-0002-000000000001'$$, '23514', null, 'confidence under 0');
select throws_ok($$update project_files set room_hint = 'kitchen' where id = '00000000-0000-0000-0002-000000000001'$$, '23514', null, 'a type without confidence or model');
select throws_ok($$update project_files set room_hint_confidence = 0.5 where id = '00000000-0000-0000-0002-000000000001'$$, '23514', null, 'a confidence without a type');
select throws_ok($$update project_files set room_hint = 'kitchen', room_hint_confidence = 0.5, room_hint_model = '' where id = '00000000-0000-0000-0002-000000000001'$$, '23514', null, 'an empty model id');

-- A hint belongs to a photo
select throws_ok($$update project_files set room_hint = 'kitchen', room_hint_confidence = 0.5, room_hint_model = 'm' where id = '00000000-0000-0000-0002-000000000002'$$, '23514', null, 'a plan cannot carry a hint');
select throws_ok($$insert into project_files (project_id, user_id, kind, original_filename, declared_mime, size_bytes, room_hint, room_hint_confidence, room_hint_model) values ('00000000-0000-0000-0001-00000000000a', '00000000-0000-0000-0000-00000000000a', 'plan', 'q.pdf', 'application/pdf', 1, 'kitchen', 0.5, 'm')$$, '23514', null, 'a plan cannot be inserted with a hint');

-- The browser never writes them (writes go through the API with the service role, P-5)
select ok(not has_column_privilege('authenticated', 'project_files', 'room_hint', 'UPDATE'), 'authenticated cannot update room_hint');
select ok(not has_column_privilege('authenticated', 'project_files', 'room_hint_confidence', 'UPDATE'), 'authenticated cannot update the confidence');
select ok(not has_column_privilege('authenticated', 'project_files', 'room_hint_model', 'UPDATE'), 'authenticated cannot update the model');
select ok(not has_column_privilege('authenticated', 'project_files', 'room_hint', 'INSERT'), 'authenticated cannot insert room_hint');
select ok(not has_column_privilege('anon', 'project_files', 'room_hint', 'SELECT'), 'anon cannot read room_hint');
select ok(has_column_privilege('authenticated', 'project_files', 'room_hint', 'SELECT'), 'the owner reads it through RLS like the rest of the row');

select * from finish();
rollback;
