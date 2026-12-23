ALTER TABLE notes ADD COLUMN archived_at TEXT;

CREATE TABLE sticky_windows (
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL CHECK (slot >= 1),
  x INTEGER,
  y INTEGER,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 1 CHECK (pinned IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (note_id, slot)
);

CREATE TABLE note_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  todos TEXT NOT NULL DEFAULT '[]',
  code_blocks TEXT NOT NULL DEFAULT '[]',
  builtin INTEGER NOT NULL DEFAULT 0 CHECK (builtin IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO note_templates (id, name, title, todos, builtin) VALUES
  (1, 'Bug investigation', 'Bug investigation',
   '[{"title":"Reproduce the bug","bodyMarkdown":""},{"title":"Capture logs and stack trace","bodyMarkdown":""},{"title":"Identify the root cause","bodyMarkdown":""},{"title":"Write a failing test","bodyMarkdown":""},{"title":"Fix and verify","bodyMarkdown":""}]', 1),
  (2, 'Meeting notes', 'Meeting notes',
   '[{"title":"Share agenda","bodyMarkdown":""},{"title":"Record decisions","bodyMarkdown":""},{"title":"Assign follow-up actions","bodyMarkdown":""}]', 1),
  (3, 'Release checklist', 'Release checklist',
   '[{"title":"Update CHANGELOG","bodyMarkdown":""},{"title":"Run the full test suite","bodyMarkdown":""},{"title":"Build installers","bodyMarkdown":""},{"title":"Tag the release","bodyMarkdown":""},{"title":"Publish and verify the download","bodyMarkdown":""}]', 1);
