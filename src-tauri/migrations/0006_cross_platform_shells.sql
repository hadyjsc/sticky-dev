-- Widen the shell constraint for cross-platform commands. Tables are rebuilt with
-- foreign key enforcement off so the old parent table can be dropped without
-- touching child rows; the migration runner verifies integrity before commit.

CREATE TABLE commands_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  shell TEXT NOT NULL CHECK (shell IN ('powershell', 'cmd', 'wsl', 'bash', 'zsh')),
  wsl_distro TEXT NOT NULL DEFAULT '',
  cwd TEXT NOT NULL,
  command_text TEXT NOT NULL,
  env_vars TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO commands_new
  (id, note_id, title, shell, wsl_distro, cwd, command_text, env_vars, sort_order, created_at, updated_at)
SELECT id, note_id, title, shell, wsl_distro, cwd, command_text, env_vars, sort_order, created_at, updated_at
FROM commands;

CREATE TABLE command_runs_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  command_id INTEGER REFERENCES commands(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  shell TEXT NOT NULL CHECK (shell IN ('powershell', 'cmd', 'wsl', 'bash', 'zsh')),
  wsl_distro TEXT NOT NULL DEFAULT '',
  cwd TEXT NOT NULL,
  command_text TEXT NOT NULL,
  env_vars TEXT NOT NULL DEFAULT '[]',
  run_mode TEXT NOT NULL CHECK (run_mode IN ('tab', 'new-window')),
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'stopped', 'failed', 'launched')),
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ended_at TEXT,
  exit_code INTEGER
);

INSERT INTO command_runs_new
  (id, note_id, command_id, title, shell, wsl_distro, cwd, command_text, env_vars,
   run_mode, status, started_at, ended_at, exit_code)
SELECT id, note_id, command_id, title, shell, wsl_distro, cwd, command_text, env_vars,
       run_mode, status, started_at, ended_at, exit_code
FROM command_runs;

DROP TABLE command_runs;
DROP TABLE commands;
ALTER TABLE commands_new RENAME TO commands;
ALTER TABLE command_runs_new RENAME TO command_runs;

CREATE INDEX idx_commands_note_sort ON commands(note_id, sort_order, id);
CREATE INDEX idx_command_runs_note_started ON command_runs(note_id, started_at DESC, id DESC);
CREATE INDEX idx_command_runs_command ON command_runs(command_id);
