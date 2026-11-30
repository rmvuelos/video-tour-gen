begin;
select plan(3);

select has_column('jobs', 'heartbeat_at', 'jobs.heartbeat_at exists');
select col_type_is('jobs', 'heartbeat_at', 'timestamp with time zone', 'heartbeat_at is timestamptz');
select col_is_null('jobs', 'heartbeat_at', 'heartbeat_at is null until a worker beats');

select * from finish();
rollback;
