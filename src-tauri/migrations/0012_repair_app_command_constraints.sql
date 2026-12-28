-- Repair databases stamped as schema v11 by a build that added the application
-- columns with ALTER TABLE, which left the shell-only CHECK constraints in place.
-- Both tables are rebuilt so app commands keep an empty shell and app launches can
-- record the app run mode. Existing rows keep their stored kind and app fields.

CREATE TABLE commands_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'shell' CHECK (kind IN ('shell', 'app')),
  shell TEXT NOT NULL DEFAULT '' CHECK (
    (kind = 'shell' AND shell IN ('powershell', 'cmd', 'wsl', 'bash', 'zsh'))
    OR (kind = 'app' AND shell = '')
  ),
  wsl_distro TEXT NOT NULL DEFAULT '',
  cwd TEXT NOT NULL DEFAULT '',
  command_text TEXT NOT NULL DEFAULT '',
  app_path TEXT NOT NULL DEFAULT '',
  app_icon TEXT NOT NULL DEFAULT '',
  env_vars TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  show_on_sticky INTEGER NOT NULL DEFAULT 1 CHECK (show_on_sticky IN (0, 1)),
  group_id INTEGER REFERENCES command_groups(id) ON DELETE SET NULL,
  group_order INTEGER NOT NULL DEFAULT 0
);

INSERT INTO commands_new
  (id, note_id, title, kind, shell, wsl_distro, cwd, command_text, app_path, app_icon,
   env_vars, sort_order, created_at, updated_at, show_on_sticky, group_id, group_order)
SELECT id, note_id, title, kind, shell, wsl_distro, cwd, command_text, app_path, app_icon,
       env_vars, sort_order, created_at, updated_at, show_on_sticky, group_id, group_order
FROM commands;

CREATE TABLE command_runs_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  command_id INTEGER REFERENCES commands(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'shell' CHECK (kind IN ('shell', 'app')),
  shell TEXT NOT NULL DEFAULT '' CHECK (
    (kind = 'shell' AND shell IN ('powershell', 'cmd', 'wsl', 'bash', 'zsh'))
    OR (kind = 'app' AND shell = '')
  ),
  wsl_distro TEXT NOT NULL DEFAULT '',
  cwd TEXT NOT NULL DEFAULT '',
  command_text TEXT NOT NULL DEFAULT '',
  app_path TEXT NOT NULL DEFAULT '',
  env_vars TEXT NOT NULL DEFAULT '[]',
  run_mode TEXT NOT NULL CHECK (run_mode IN ('tab', 'new-window', 'app')),
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'stopped', 'failed', 'launched')),
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ended_at TEXT,
  exit_code INTEGER
);

INSERT INTO command_runs_new
  (id, note_id, command_id, title, kind, shell, wsl_distro, cwd, command_text, app_path,
   env_vars, run_mode, status, started_at, ended_at, exit_code)
SELECT id, note_id, command_id, title, kind, shell, wsl_distro, cwd, command_text, app_path,
       env_vars, run_mode, status, started_at, ended_at, exit_code
FROM command_runs;

DROP TABLE command_runs;
DROP TABLE commands;
ALTER TABLE commands_new RENAME TO commands;
ALTER TABLE command_runs_new RENAME TO command_runs;

CREATE INDEX idx_commands_note_sort ON commands(note_id, sort_order, id);
CREATE INDEX idx_commands_group_order ON commands(group_id, group_order, id);
CREATE INDEX idx_command_runs_note_started ON command_runs(note_id, started_at DESC, id DESC);
CREATE INDEX idx_command_runs_command ON command_runs(command_id);
