-- The room type the classifier suggests for a photo (D-37). A hint, never a decision: the editor turns
-- it into a room only when the user has not chosen one. `other` is never predicted. The list of
-- types mirrors RoomType (app/scene/models.py, minus `other`); keep them in step.
alter table project_files
  add column room_hint text check (room_hint in ('living', 'kitchen', 'living_kitchen', 'bedroom', 'bathroom', 'hallway', 'dining', 'office', 'storage', 'terrace')),
  add column room_hint_confidence real check (room_hint_confidence between 0 and 1),
  add column room_hint_model text check (char_length(room_hint_model) between 1 and 100),
  add constraint project_files_room_hint_photo_only check (room_hint is null or kind = 'photo'),
  add constraint project_files_room_hint_together check (
    (room_hint is null) = (room_hint_confidence is null) and (room_hint is null) = (room_hint_model is null)
  );
