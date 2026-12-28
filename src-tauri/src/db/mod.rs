pub mod attachments;
pub mod code_blocks;
pub mod command_groups;
pub mod command_runs;
pub mod commands;
pub mod notes;
pub mod projects;
pub mod shell_commands;
pub mod sticky_windows;
pub mod templates;
pub mod todos;
pub mod trash;

use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::Connection;

use crate::backup;
use crate::error::{AppError, AppResult};

pub const COLORS: [&str; 6] = ["amber", "sage", "cobalt", "rose", "violet", "slate"];

pub const CODE_LANGUAGES: [&str; 19] = [
    "typescript",
    "javascript",
    "bash",
    "powershell",
    "sql",
    "json",
    "rust",
    "python",
    "markdown",
    "html",
    "css",
    "yaml",
    "toml",
    "csharp",
    "cpp",
    "java",
    "go",
    "dockerfile",
    "text",
];

const MIGRATIONS: &[(u32, &str)] = &[
    (1, include_str!("../../migrations/0001_init.sql")),
    (2, include_str!("../../migrations/0002_titles.sql")),
    (3, include_str!("../../migrations/0003_soft_delete.sql")),
    (
        4,
        include_str!("../../migrations/0004_command_runs_env.sql"),
    ),
    (
        5,
        include_str!("../../migrations/0005_organize_capture.sql"),
    ),
    (
        6,
        include_str!("../../migrations/0006_cross_platform_shells.sql"),
    ),
    (7, include_str!("../../migrations/0007_note_body.sql")),
    (
        8,
        include_str!("../../migrations/0008_note_content_html.sql"),
    ),
    (
        9,
        include_str!("../../migrations/0009_sticky_visibility.sql"),
    ),
    (10, include_str!("../../migrations/0010_command_groups.sql")),
    (11, include_str!("../../migrations/0011_app_commands.sql")),
    (
        12,
        include_str!("../../migrations/0012_repair_app_command_constraints.sql"),
    ),
];

pub fn latest_version() -> i64 {
    MIGRATIONS
        .last()
        .map(|(version, _)| i64::from(*version))
        .unwrap_or(0)
}

pub fn open(path: &Path) -> AppResult<Connection> {
    open_with_migrations(path, MIGRATIONS)
}

pub(crate) fn open_with_migrations(
    path: &Path,
    migrations: &[(u32, &str)],
) -> AppResult<Connection> {
    let conn = Connection::open(path)?;
    configure(&conn)?;
    let current = user_version(&conn)?;
    let latest = migrations
        .last()
        .map(|(version, _)| i64::from(*version))
        .unwrap_or(0);
    if current > latest {
        return Err(AppError::Data(format!(
            "This workspace was saved by a newer version of StickyDev (database version {current}; this version supports up to {latest}). Install the newer version to open it. Your data was not changed."
        )));
    }
    if current == latest {
        return Ok(conn);
    }
    let backup_path = if has_existing_schema(&conn, current)? {
        let backups_dir = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
            .map(|parent| parent.join("backups"))
            .unwrap_or_else(|| PathBuf::from("backups"));
        Some(backup::create_snapshot(
            &conn,
            &backups_dir,
            "pre-migration",
            current,
        )?)
    } else {
        None
    };
    let migration_result = migrate_pending(&conn, migrations, current);
    match migration_result {
        Ok(()) => Ok(conn),
        Err(error) => {
            drop(conn);
            match backup_path {
                Some(backup_path) => {
                    let name = backup_path
                        .file_name()
                        .map(|value| value.to_string_lossy().into_owned())
                        .unwrap_or_else(|| "backup".to_owned());
                    if let Err(restore_error) = restore_snapshot(&backup_path, path) {
                        return Err(AppError::Data(format!(
                            "{error} Restoring the database from backups/{name} also failed: {restore_error}"
                        )));
                    }
                    Err(AppError::Data(format!(
                        "{error} Your workspace was restored from backups/{name} and no changes were kept."
                    )))
                }
                None => Err(error),
            }
        }
    }
}

#[cfg(test)]
pub fn open_in_memory() -> AppResult<Connection> {
    let conn = Connection::open_in_memory()?;
    configure(&conn)?;
    migrate_pending(&conn, MIGRATIONS, 0)?;
    Ok(conn)
}

/// Connection used only to keep the app shell alive when the real database failed to open.
/// `bootstrap` refuses to read from it and returns the startup error instead.
pub fn open_fallback() -> AppResult<Connection> {
    let conn = Connection::open_in_memory()?;
    configure(&conn)?;
    Ok(conn)
}

fn configure(conn: &Connection) -> AppResult<()> {
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.busy_timeout(Duration::from_secs(5))?;
    Ok(())
}

fn user_version(conn: &Connection) -> AppResult<i64> {
    Ok(conn.pragma_query_value(None, "user_version", |row| row.get(0))?)
}

fn has_existing_schema(conn: &Connection, version: i64) -> AppResult<bool> {
    if version > 0 {
        return Ok(true);
    }
    let tables: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
        [],
        |row| row.get(0),
    )?;
    Ok(tables > 0)
}

fn migrate_pending(conn: &Connection, migrations: &[(u32, &str)], current: i64) -> AppResult<()> {
    let mut version = current;
    for (next, sql) in migrations {
        let next = i64::from(*next);
        if next > version {
            apply_migration(conn, next, sql)?;
            version = next;
        }
    }
    Ok(())
}

fn apply_migration(conn: &Connection, version: i64, sql: &str) -> AppResult<()> {
    // Table rebuilds need foreign key enforcement off so the old parent table can be
    // dropped without cascading to child rows. The pragma is a no-op inside a
    // transaction, so it is toggled around the transaction, and verify_database runs
    // the foreign key check before the transaction commits.
    conn.pragma_update(None, "foreign_keys", "OFF")?;
    let result: AppResult<()> = (|| {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", version)?;
        verify_database(&tx)?;
        tx.commit()?;
        Ok(())
    })();
    let restore = conn.pragma_update(None, "foreign_keys", "ON");
    result?;
    restore?;
    Ok(())
}

pub(crate) fn verify_database(conn: &Connection) -> AppResult<()> {
    let integrity: String = conn.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
    if !integrity.eq_ignore_ascii_case("ok") {
        return Err(AppError::Data(format!(
            "Database integrity check failed: {integrity}."
        )));
    }
    let violations: i64 =
        conn.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
            row.get(0)
        })?;
    if violations > 0 {
        return Err(AppError::Data(format!(
            "Database foreign key check failed with {violations} broken reference(s)."
        )));
    }
    Ok(())
}

fn restore_snapshot(backup_path: &Path, db_path: &Path) -> AppResult<()> {
    let mut temp_name = db_path.as_os_str().to_owned();
    temp_name.push(".restore-tmp");
    let temp_path = PathBuf::from(temp_name);
    std::fs::copy(backup_path, &temp_path)?;
    if let Err(error) = std::fs::rename(&temp_path, db_path) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(error.into());
    }
    Ok(())
}

pub(crate) fn validate_color(color: &str) -> AppResult<()> {
    if COLORS.contains(&color) {
        Ok(())
    } else {
        Err(AppError::Validation(format!("Unknown color: {color}")))
    }
}

pub(crate) fn validate_language(language: &str) -> AppResult<()> {
    if CODE_LANGUAGES.contains(&language) {
        Ok(())
    } else {
        Err(AppError::Validation(format!(
            "Unsupported code language: {language}"
        )))
    }
}

pub(crate) fn check_len(field: &str, value: &str, max_chars: usize) -> AppResult<()> {
    if value.chars().count() > max_chars {
        Err(AppError::Validation(format!(
            "{field} is too long (maximum {max_chars} characters)."
        )))
    } else {
        Ok(())
    }
}

pub(crate) fn clean_optional(field: &str, value: &str, max_chars: usize) -> AppResult<String> {
    let trimmed = value.trim();
    check_len(field, trimmed, max_chars)?;
    Ok(trimmed.to_owned())
}

pub(crate) fn clean_required(field: &str, value: &str, max_chars: usize) -> AppResult<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(format!("{field} cannot be empty.")));
    }
    check_len(field, trimmed, max_chars)?;
    Ok(trimmed.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn fixture_path(name: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join(name)
    }

    fn temp_dir(label: &str) -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "stickydev-db-{label}-{}-{nanos}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    fn table_count(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
            row.get(0)
        })
        .expect("count")
    }

    #[test]
    fn v12_repair_accepts_app_commands_and_app_runs_on_a_legacy_v11_database() {
        let dir = temp_dir("legacy-v11");
        let db_path = dir.join("stickydev.db");
        fs::copy(fixture_path("v8.db"), &db_path).expect("copy fixture");
        let legacy = Connection::open(&db_path).expect("raw open");
        legacy
            .execute_batch(
                "PRAGMA foreign_keys = OFF;
                 CREATE TABLE IF NOT EXISTS command_groups (
                   id INTEGER PRIMARY KEY AUTOINCREMENT,
                   note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
                   title TEXT NOT NULL,
                   sort_order INTEGER NOT NULL DEFAULT 0,
                   created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                   updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                 );
                 ALTER TABLE commands ADD COLUMN show_on_sticky INTEGER NOT NULL DEFAULT 1 CHECK (show_on_sticky IN (0, 1));
                 ALTER TABLE commands ADD COLUMN group_id INTEGER REFERENCES command_groups(id) ON DELETE SET NULL;
                 ALTER TABLE commands ADD COLUMN group_order INTEGER NOT NULL DEFAULT 0;
                 ALTER TABLE commands ADD COLUMN kind TEXT NOT NULL DEFAULT 'shell' CHECK (kind IN ('shell', 'app'));
                 ALTER TABLE commands ADD COLUMN app_path TEXT NOT NULL DEFAULT '';
                 ALTER TABLE commands ADD COLUMN app_icon TEXT NOT NULL DEFAULT '';
                 ALTER TABLE command_runs ADD COLUMN kind TEXT NOT NULL DEFAULT 'shell' CHECK (kind IN ('shell', 'app'));
                 ALTER TABLE command_runs ADD COLUMN app_path TEXT NOT NULL DEFAULT '';
                 PRAGMA user_version = 11;",
            )
            .expect("legacy v11 schema");
        assert!(
            legacy
                .execute(
                    "INSERT INTO commands (note_id, title, shell, cwd, command_text) VALUES (1, 'App', '', '', 'C:\\\\Apps\\\\tool.exe')",
                    [],
                )
                .is_err(),
            "legacy schema should still reject an app command"
        );
        drop(legacy);

        let conn = open(&db_path).expect("upgrade legacy v11 database");
        assert_eq!(user_version(&conn).expect("version"), latest_version());
        let project = projects::create(&conn, "Core API", "amber").expect("project");
        let note = notes::create(&conn, project.id).expect("note");
        conn.execute(
            "INSERT INTO commands (note_id, title, kind, shell, wsl_distro, cwd, command_text, app_path, app_icon)
             VALUES (?1, 'Open editor', 'app', '', '', '', 'C:\\\\Apps\\\\Code.exe', 'C:\\\\Apps\\\\Code.exe', 'data:image/png;base64,iVBORw0KGgo=')",
            [note.id],
        )
        .expect("app command insert");
        let command_id: i64 = conn
            .query_row(
                "SELECT id FROM commands WHERE title = 'Open editor'",
                [],
                |row| row.get(0),
            )
            .expect("app command id");
        conn.execute(
            "INSERT INTO command_runs (note_id, command_id, title, kind, shell, wsl_distro, cwd, command_text, app_path, run_mode, status)
             VALUES (?1, ?2, 'Open editor', 'app', '', '', '', 'C:\\\\Apps\\\\Code.exe', 'C:\\\\Apps\\\\Code.exe', 'app', 'launched')",
            rusqlite::params![note.id, command_id],
        )
        .expect("app run insert");
        verify_database(&conn).expect("integrity after repair");
    }

    #[test]
    fn migration_creates_core_tables_and_sets_version() {
        let conn = open_in_memory().expect("in-memory database");
        let version: i64 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("user_version");
        assert_eq!(version, latest_version());
        for (table, column) in [
            ("code_blocks", "title"),
            ("commands", "title"),
            ("commands", "env_vars"),
            ("projects", "deleted_at"),
            ("notes", "deleted_at"),
            ("notes", "archived_at"),
            ("notes", "body_html"),
            ("note_templates", "body_html"),
            ("todos", "show_on_sticky"),
            ("code_blocks", "show_on_sticky"),
            ("attachments", "show_on_sticky"),
            ("commands", "show_on_sticky"),
            ("commands", "group_id"),
            ("commands", "group_order"),
            ("commands", "kind"),
            ("commands", "app_path"),
            ("commands", "app_icon"),
            ("command_runs", "kind"),
            ("command_runs", "app_path"),
        ] {
            let has_column: bool = conn
                .query_row(
                    &format!(
                        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('{table}') WHERE name = ?1)"
                    ),
                    [column],
                    |row| row.get(0),
                )
                .expect("column lookup");
            assert!(has_column, "{table}.{column} should exist");
        }

        for table in [
            "projects",
            "notes",
            "todos",
            "code_blocks",
            "attachments",
            "commands",
            "command_groups",
            "command_runs",
            "sticky_windows",
            "note_templates",
        ] {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    [table],
                    |row| row.get(0),
                )
                .expect("table lookup");
            assert!(exists, "{table} should exist");
        }
    }

    #[test]
    fn shell_rebuild_keeps_foreign_keys_and_accepts_unix_shells() {
        let conn = open_in_memory().expect("in-memory database");
        let project = projects::create(&conn, "Core API", "amber").expect("project");
        let note = notes::create(&conn, project.id).expect("note");
        for (index, shell) in shell_commands::SHELLS.iter().enumerate() {
            conn.execute(
                "INSERT INTO commands (note_id, title, shell, wsl_distro, cwd, command_text, sort_order)
                 VALUES (?1, ?2, ?3, '', '/tmp', 'echo ok', ?4)",
                rusqlite::params![note.id, format!("cmd {index}"), shell, index as i64],
            )
            .unwrap_or_else(|error| panic!("insert {shell}: {error}"));
        }
        assert!(conn
            .execute(
                "INSERT INTO commands (note_id, shell, cwd, command_text)
                 VALUES (?1, 'fish', '/tmp', 'x')",
                [note.id],
            )
            .is_err());

        let command_id: i64 = conn
            .query_row("SELECT id FROM commands WHERE shell = 'bash'", [], |row| {
                row.get(0)
            })
            .expect("bash command id");
        conn.execute(
            "INSERT INTO command_runs (note_id, command_id, shell, cwd, command_text, run_mode, status)
             VALUES (?1, ?2, 'bash', '/tmp', 'echo ok', 'tab', 'running')",
            rusqlite::params![note.id, command_id],
        )
        .expect("run for bash command");
        conn.execute("DELETE FROM commands WHERE id = ?1", [command_id])
            .expect("delete command");
        let run_command: Option<i64> = conn
            .query_row(
                "SELECT command_id FROM command_runs WHERE note_id = ?1",
                [note.id],
                |row| row.get(0),
            )
            .expect("run history row");
        assert_eq!(
            run_command, None,
            "deleting a command must keep run history and clear command_id"
        );

        conn.execute("DELETE FROM notes WHERE id = ?1", [note.id])
            .expect("delete note");
        let commands: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM commands WHERE note_id = ?1",
                [note.id],
                |row| row.get(0),
            )
            .expect("commands");
        assert_eq!(commands, 0, "deleting a note must cascade to commands");
        let runs: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM command_runs WHERE note_id = ?1",
                [note.id],
                |row| row.get(0),
            )
            .expect("runs");
        assert_eq!(runs, 0, "deleting a note must cascade to command runs");
    }

    #[test]
    fn reorder_rejects_incomplete_or_duplicate_id_lists() {
        let conn = &mut open_in_memory().expect("in-memory database");
        let project = projects::create(conn, "Docs", "sage").expect("project");
        let first = notes::create(conn, project.id).expect("first note");
        let second = notes::create(conn, project.id).expect("second note");

        notes::reorder(conn, project.id, &[second.id, first.id]).expect("valid reorder");
        let ordered = notes::list(conn).expect("notes");
        assert_eq!(ordered.first().map(|note| note.id), Some(second.id));

        assert!(notes::reorder(conn, project.id, &[first.id]).is_err());
        assert!(notes::reorder(conn, project.id, &[first.id, first.id]).is_err());
    }

    const FIXTURES: &[(&str, i64)] = &[
        ("v1.db", 1),
        ("v2.db", 2),
        ("v3.db", 3),
        ("v4.db", 4),
        ("v5.db", 5),
        ("v6.db", 6),
        ("v7.db", 7),
        ("v8.db", 8),
    ];

    #[test]
    fn every_fixture_upgrades_to_latest_with_data_intact() {
        for (name, fixture_version) in FIXTURES {
            let source = fixture_path(name);
            assert!(source.is_file(), "missing fixture {}", source.display());
            let dir = temp_dir("fixture");
            let db_path = dir.join("stickydev.db");
            fs::copy(&source, &db_path).expect("copy fixture");

            let raw = Connection::open(&db_path).expect("raw open");
            let before: Vec<i64> = [
                "projects",
                "notes",
                "todos",
                "code_blocks",
                "attachments",
                "commands",
            ]
            .iter()
            .map(|table| table_count(&raw, table))
            .collect();
            let raw_version: i64 = raw
                .pragma_query_value(None, "user_version", |row| row.get(0))
                .expect("version");
            let before_runs = if *fixture_version >= 4 {
                table_count(&raw, "command_runs")
            } else {
                0
            };
            let before_windows = if *fixture_version >= 5 {
                table_count(&raw, "sticky_windows")
            } else {
                0
            };
            let before_templates = if *fixture_version >= 5 {
                table_count(&raw, "note_templates")
            } else {
                0
            };
            drop(raw);
            assert_eq!(raw_version, *fixture_version, "{name} version");

            let conn =
                open(&db_path).unwrap_or_else(|error| panic!("{name} upgrade failed: {error}"));
            let version = user_version(&conn).expect("user_version");
            assert_eq!(version, latest_version(), "{name} should be at latest");
            verify_database(&conn).expect("integrity after upgrade");

            let after: Vec<i64> = [
                "projects",
                "notes",
                "todos",
                "code_blocks",
                "attachments",
                "commands",
            ]
            .iter()
            .map(|table| table_count(&conn, table))
            .collect();
            assert_eq!(after, before, "{name} row counts must survive the upgrade");
            assert_eq!(
                table_count(&conn, "command_runs"),
                before_runs,
                "{name} run history counts must survive the upgrade"
            );
            assert_eq!(
                table_count(&conn, "sticky_windows"),
                before_windows,
                "{name} sticky window counts must survive the upgrade"
            );
            assert_eq!(
                table_count(&conn, "note_templates"),
                before_templates.max(3),
                "{name} template counts must survive the upgrade"
            );

            let title: String = conn
                .query_row("SELECT name FROM projects WHERE id = 1", [], |row| {
                    row.get(0)
                })
                .expect("project 1");
            assert_eq!(title, "Core API");
            let note_title: String = conn
                .query_row("SELECT title FROM notes WHERE id = 1", [], |row| row.get(0))
                .expect("note 1");
            assert_eq!(note_title, "Auth middleware refactor");
            let expected_command_title = if *fixture_version >= 2 {
                "Run Integration Server"
            } else {
                ""
            };
            let command_title: String = conn
                .query_row("SELECT title FROM commands WHERE id = 1", [], |row| {
                    row.get(0)
                })
                .expect("command 1");
            assert_eq!(command_title, expected_command_title);
            for table in ["todos", "code_blocks", "attachments", "commands"] {
                let hidden: i64 = conn
                    .query_row(
                        &format!("SELECT COUNT(*) FROM {table} WHERE show_on_sticky = 0"),
                        [],
                        |row| row.get(0),
                    )
                    .expect("visibility default count");
                assert_eq!(
                    hidden, 0,
                    "{name}: existing {table} rows default to visible on sticky"
                );
            }
            let (group_id, group_order): (Option<i64>, i64) = conn
                .query_row(
                    "SELECT group_id, group_order FROM commands WHERE id = 1",
                    [],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .expect("command 1 group columns");
            assert_eq!(
                group_id, None,
                "{name}: existing commands start outside groups"
            );
            assert_eq!(
                group_order, 0,
                "{name}: existing commands start with group order 0"
            );
            assert_eq!(
                table_count(&conn, "command_groups"),
                0,
                "{name}: upgraded fixtures start with no command groups"
            );
            let env_json: String = conn
                .query_row("SELECT env_vars FROM commands WHERE id = 1", [], |row| {
                    row.get(0)
                })
                .expect("command 1 env");
            let expected_env = if *fixture_version >= 4 {
                r#"[{"key":"API_TOKEN","value":"dev-token"}]"#
            } else {
                "[]"
            };
            assert_eq!(env_json, expected_env, "{name} env vars");
            if *fixture_version >= 4 {
                let (status, exit_code): (String, Option<i32>) = conn
                    .query_row(
                        "SELECT status, exit_code FROM command_runs WHERE id = 1",
                        [],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .expect("fixture run");
                assert_eq!(status, "completed");
                assert_eq!(exit_code, Some(0));
            }
            let expected_block_title = if *fixture_version >= 2 {
                "Fetch helper"
            } else {
                ""
            };
            let block_title: String = conn
                .query_row("SELECT title FROM code_blocks WHERE id = 1", [], |row| {
                    row.get(0)
                })
                .expect("block 1");
            assert_eq!(block_title, expected_block_title);

            if *fixture_version >= 5 {
                let archived_at: Option<String> = conn
                    .query_row("SELECT archived_at FROM notes WHERE id = 2", [], |row| {
                        row.get(0)
                    })
                    .expect("note 2 archive");
                assert_eq!(archived_at.as_deref(), Some("2026-02-03T09:00:00.000Z"));
                let pinned: bool = conn
                    .query_row(
                        "SELECT pinned FROM sticky_windows WHERE note_id = 1 AND slot = 1",
                        [],
                        |row| row.get(0),
                    )
                    .expect("sticky window");
                assert!(pinned);
                let template_name: String = conn
                    .query_row("SELECT name FROM note_templates WHERE id = 4", [], |row| {
                        row.get(0)
                    })
                    .expect("template 4");
                assert_eq!(template_name, "My standup");
            } else {
                let archived_at: Option<String> = conn
                    .query_row("SELECT archived_at FROM notes WHERE id = 2", [], |row| {
                        row.get(0)
                    })
                    .expect("note 2 archive");
                assert_eq!(archived_at, None, "{name} should not archive notes");
            }

            if *fixture_version >= 6 {
                let (shell, title): (String, String) = conn
                    .query_row(
                        "SELECT shell, title FROM commands WHERE id = 4",
                        [],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .expect("bash command");
                assert_eq!(shell, "bash");
                assert_eq!(title, "Run crate tests");
                let (run_shell, run_status): (String, String) = conn
                    .query_row(
                        "SELECT shell, status FROM command_runs WHERE id = 2",
                        [],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .expect("bash command run");
                assert_eq!(run_shell, "bash");
                assert_eq!(run_status, "launched");
            }

            if *fixture_version >= 8 {
                let note_body: String = conn
                    .query_row("SELECT body_html FROM notes WHERE id = 1", [], |row| {
                        row.get(0)
                    })
                    .expect("note 1 body");
                assert!(
                    note_body.contains("<h2>Auth notes</h2>"),
                    "{name}: {note_body}"
                );
                let template_body: String = conn
                    .query_row(
                        "SELECT body_html FROM note_templates WHERE id = 4",
                        [],
                        |row| row.get(0),
                    )
                    .expect("template 4 body");
                assert_eq!(
                    template_body,
                    "<h2>Standup</h2><p>What I shipped yesterday.</p>"
                );
            } else if *fixture_version == 7 {
                let note_body: String = conn
                    .query_row("SELECT body_html FROM notes WHERE id = 1", [], |row| {
                        row.get(0)
                    })
                    .expect("note 1 body");
                assert!(note_body.contains("## Auth notes"), "{name}: {note_body}");
                let template_body: String = conn
                    .query_row(
                        "SELECT body_html FROM note_templates WHERE id = 4",
                        [],
                        |row| row.get(0),
                    )
                    .expect("template 4 body");
                assert_eq!(template_body, "## Standup\n\nWhat I shipped yesterday.");
            } else {
                let note_body: String = conn
                    .query_row("SELECT body_html FROM notes WHERE id = 1", [], |row| {
                        row.get(0)
                    })
                    .expect("note 1 body");
                assert_eq!(note_body, "", "{name} should start with an empty note body");
            }

            if *fixture_version < latest_version() {
                let backups: Vec<_> = fs::read_dir(dir.join("backups"))
                    .expect("backups dir")
                    .map(|entry| entry.expect("entry").path())
                    .collect();
                assert_eq!(
                    backups.len(),
                    1,
                    "{name} should leave one pre-migration backup"
                );
                let backup = Connection::open(&backups[0]).expect("open backup");
                let backup_version: i64 = backup
                    .pragma_query_value(None, "user_version", |row| row.get(0))
                    .expect("backup version");
                assert_eq!(backup_version, *fixture_version);
                let backup_projects = table_count(&backup, "projects");
                assert_eq!(backup_projects, before[0]);
            }
        }
    }

    #[test]
    fn corrupt_migration_restores_the_pre_migration_backup() {
        let dir = temp_dir("corrupt");
        let db_path = dir.join("stickydev.db");
        fs::copy(fixture_path("v2.db"), &db_path).expect("copy fixture");

        let mut migrations: Vec<(u32, &str)> = MIGRATIONS[..2].to_vec();
        migrations.push((
            3,
            "ALTER TABLE notes ADD COLUMN deleted_at TEXT; THIS IS NOT SQL;",
        ));
        let error =
            open_with_migrations(&db_path, &migrations).expect_err("corrupt migration fails");
        let message = error.to_string();
        assert!(
            message.contains("restored from backups"),
            "message: {message}"
        );

        let raw = Connection::open(&db_path).expect("raw open");
        let version: i64 = raw
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("version");
        assert_eq!(version, 2, "database must be back at the last good version");
        assert_eq!(table_count(&raw, "projects"), 2);
        assert_eq!(table_count(&raw, "notes"), 3);
        drop(raw);

        let backups: Vec<_> = fs::read_dir(dir.join("backups"))
            .expect("backups dir")
            .map(|entry| entry.expect("entry").path())
            .collect();
        assert_eq!(backups.len(), 1);

        let conn = open(&db_path).expect("clean upgrade after restore");
        assert_eq!(user_version(&conn).expect("version"), latest_version());
        assert_eq!(table_count(&conn, "notes"), 3);
    }

    #[test]
    fn migration_that_breaks_foreign_keys_is_rolled_back_and_restored() {
        let dir = temp_dir("fk");
        let db_path = dir.join("stickydev.db");
        fs::copy(fixture_path("v2.db"), &db_path).expect("copy fixture");

        let mut migrations: Vec<(u32, &str)> = MIGRATIONS[..2].to_vec();
        migrations.push((
            3,
            "PRAGMA defer_foreign_keys = ON;
             INSERT INTO todos (note_id, title) VALUES (9999, 'Orphan todo');",
        ));
        let error = open_with_migrations(&db_path, &migrations).expect_err("broken fk fails");
        let message = error.to_string();
        assert!(
            message.contains("foreign key check failed"),
            "message: {message}"
        );

        let raw = Connection::open(&db_path).expect("raw open");
        let version: i64 = raw
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("version");
        assert_eq!(version, 2);
        let orphans: i64 = raw
            .query_row(
                "SELECT COUNT(*) FROM todos WHERE title = 'Orphan todo'",
                [],
                |row| row.get(0),
            )
            .expect("orphans");
        assert_eq!(
            orphans, 0,
            "rolled back migration must leave no rows behind"
        );
    }

    #[test]
    fn downgrade_guard_refuses_a_newer_database() {
        let dir = temp_dir("newer");
        let db_path = dir.join("stickydev.db");
        fs::copy(fixture_path("v3.db"), &db_path).expect("copy fixture");
        {
            let raw = Connection::open(&db_path).expect("raw open");
            raw.pragma_update(None, "user_version", latest_version() + 1)
                .expect("bump version");
        }
        let error = open(&db_path).expect_err("newer database is refused");
        assert!(error.to_string().contains("newer version"), "{error}");

        let raw = Connection::open(&db_path).expect("raw open");
        let version: i64 = raw
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("version");
        assert_eq!(version, latest_version() + 1);
        assert_eq!(table_count(&raw, "projects"), 3);
        assert!(
            !dir.join("backups").exists(),
            "refused open must not write anything"
        );
    }

    #[test]
    fn snapshot_retention_keeps_only_the_last_five() {
        let conn = open_in_memory().expect("in-memory database");
        let dir = temp_dir("retention");
        let backups = dir.join("backups");
        let mut created = Vec::new();
        for index in 0..7 {
            let path = backup::create_snapshot(&conn, &backups, "pre-migration", 2 + index)
                .expect("snapshot");
            created.push(path);
            std::thread::sleep(std::time::Duration::from_millis(3));
        }
        let mut remaining: Vec<String> = fs::read_dir(&backups)
            .expect("backups dir")
            .map(|entry| {
                entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        remaining.sort();
        assert_eq!(remaining.len(), backup::SNAPSHOT_KEEP);
        for old in &created[..2] {
            let name = old
                .file_name()
                .expect("name")
                .to_string_lossy()
                .into_owned();
            assert!(!remaining.contains(&name), "{name} should have been pruned");
        }
        for kept in &created[2..] {
            let name = kept
                .file_name()
                .expect("name")
                .to_string_lossy()
                .into_owned();
            assert!(remaining.contains(&name), "{name} should be kept");
        }
    }
}
