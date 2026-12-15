-- Whether area_m2 is usable (useful) or built floor area (D-29). Null with no area; rows saved
-- before this keep a null kind, read as useful.
alter table projects
  add column area_kind text check (area_kind in ('useful', 'built')),
  add constraint projects_area_kind_needs_area check (area_m2 is not null or area_kind is null);
