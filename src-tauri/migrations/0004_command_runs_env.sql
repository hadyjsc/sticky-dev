ALTER TABLE commands ADD COLUMN env_vars TEXT NOT NULL DEFAULT '[]';

CREATE TABLE command_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  command_id INTEGER REFERENCES commands(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  shell TEXT NOT NULL CHECK (shell IN ('powershell', 'cmd', 'wsl')),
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

CREATE INDEX idx_command_runs_note_started ON command_runs(note_id, started_at DESC, id DESC);
CREATE INDEX idx_command_runs_command ON command_runs(command_id);
