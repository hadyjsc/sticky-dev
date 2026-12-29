CREATE TABLE command_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_command_groups_note_sort ON command_groups(note_id, sort_order, id);

ALTER TABLE commands ADD COLUMN group_id INTEGER REFERENCES command_groups(id) ON DELETE SET NULL;
ALTER TABLE commands ADD COLUMN group_order INTEGER NOT NULL DEFAULT 0;

CREATE INDEX idx_commands_group_order ON commands(group_id, group_order, id);
