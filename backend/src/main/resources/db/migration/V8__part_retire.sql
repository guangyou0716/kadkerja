-- A part the workshop no longer stocks can be retired: it stays in the list, its history and the
-- old quote lines that used it stay as they were, but it cannot be picked for a new quote line.
-- Null = in use (every part that existed before this migration).
alter table part add column retired_at timestamp with time zone;
