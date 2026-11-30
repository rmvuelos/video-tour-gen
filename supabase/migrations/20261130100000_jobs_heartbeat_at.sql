-- Last sign of life of the worker running the job (D-25): a `running` job without a recent beat
-- lost its worker. Null until the first beat; the claim stamps it.
alter table jobs add column heartbeat_at timestamptz;
