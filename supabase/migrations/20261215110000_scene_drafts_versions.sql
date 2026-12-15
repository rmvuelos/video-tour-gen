-- Canonical scene persistence (D-30..D-33): one mutable draft per project, immutable approved versions.
-- Writes go through the API/worker with the service role (P-5); clients only read their own rows.

create table scene_drafts (
  project_id uuid primary key,
  user_id uuid not null,
  -- Optimistic concurrency token, bumped on every save.
  revision integer not null check (revision > 0),
  schema_version text not null check (schema_version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  data jsonb not null,
  updated_at timestamptz not null default now(),
  -- 512 KB is the API cap on a scene.
  check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 524288),
  check (data->>'schemaVersion' = schema_version),
  foreign key (project_id, user_id) references projects (id, user_id) on delete cascade
);
create trigger scene_drafts_set_updated_at before update on scene_drafts
  for each row execute function set_updated_at();

create table scene_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  user_id uuid not null,
  version integer not null check (version > 0),
  schema_version text not null check (schema_version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  data jsonb not null,
  approved_at timestamptz not null default now(),
  unique (project_id, version),
  -- 512 KB is the API cap on a scene.
  check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 524288),
  check (data->>'schemaVersion' = schema_version),
  foreign key (project_id, user_id) references projects (id, user_id) on delete cascade
);

-- Append-only, also for the service role. DELETE stays allowed so the project cascade works; TRUNCATE is blocked.
create function scene_versions_block_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'scene_versions are immutable';
end $$;
create trigger scene_versions_immutable before update on scene_versions
  for each row execute function scene_versions_block_update();
create trigger scene_versions_no_truncate before truncate on scene_versions
  for each statement execute function scene_versions_block_update();

alter table scene_drafts enable row level security;
alter table scene_versions enable row level security;
create policy scene_drafts_select_own on scene_drafts for select to authenticated using ((select auth.uid()) = user_id);
create policy scene_versions_select_own on scene_versions for select to authenticated using ((select auth.uid()) = user_id);
revoke all on scene_drafts, scene_versions from anon, authenticated;
grant select on scene_drafts, scene_versions to authenticated;

-- Widen the checks (existing rows keep satisfying them).
alter table projects drop constraint projects_status_check,
  add constraint projects_status_check check (status in ('draft', 'ingesting', 'ready', 'needs_fix', 'analyzing', 'preflight', 'approved'));
alter table jobs drop constraint jobs_type_check,
  add constraint jobs_type_check check (type in ('ingest', 'analyze'));
