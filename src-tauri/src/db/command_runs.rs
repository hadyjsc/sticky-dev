use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::{Command, CommandRun};
use crate::shell::normalize_env_vars;

use super::shell_commands::{decode_env_vars, encode_env_vars};

const COLUMNS: &str = "id, note_id, command_id, title, kind, shell, wsl_distro, cwd, command_text, app_path, env_vars, run_mode, status, started_at, ended_at, exit_code";

pub const RUN_MODES: [&str; 3] = ["tab", "new-window", "app"];
pub const RUN_STATUSES: [&str; 5] = ["running", "completed", "stopped", "failed", "launched"];

fn map_run(row: &Row<'_>) -> rusqlite::Result<CommandRun> {
    Ok(CommandRun {
        id: row.get(0)?,
        note_id: row.get(1)?,
        command_id: row.get(2)?,
        title: row.get(3)?,
        kind: row.get(4)?,
        shell: row.get(5)?,
        wsl_distro: row.get(6)?,
        cwd: row.get(7)?,
        command_text: row.get(8)?,
        app_path: row.get(9)?,
        env_vars: decode_env_vars(&row.get::<_, String>(10)?)?,
        run_mode: row.get(11)?,
        status: row.get(12)?,
        started_at: row.get(13)?,
        ended_at: row.get(14)?,
        exit_code: row.get(15)?,
    })
}

pub fn get(conn: &Connection, id: i64) -> AppResult<CommandRun> {
    let sql = format!("SELECT {COLUMNS} FROM command_runs WHERE id = ?1");
    conn.query_row(&sql, [id], map_run)
        .optional()?
        .ok_or_else(|| AppError::NotFound("Command run not found.".to_owned()))
}

pub fn start(conn: &Connection, command: &Command, run_mode: &str) -> AppResult<CommandRun> {
    if !RUN_MODES.contains(&run_mode) {
        return Err(AppError::Validation(format!(
            "Unsupported run mode: {run_mode}"
        )));
    }
    let env_vars = normalize_env_vars(&command.env_vars)?;
    let env_json = encode_env_vars(&env_vars)?;
    conn.execute(
        "INSERT INTO command_runs
           (note_id, command_id, title, kind, shell, wsl_distro, cwd, command_text, app_path, env_vars, run_mode, status)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'running')",
        params![
            command.note_id,
            command.id,
            command.title,
            command.kind,
            command.shell,
            command.wsl_distro,
            command.cwd,
            command.command_text,
            command.app_path,
            env_json,
            run_mode
        ],
    )?;
    get(conn, conn.last_insert_rowid())
}

pub fn finish(conn: &Connection, id: i64, status: &str, exit_code: Option<i32>) -> AppResult<bool> {
    if !matches!(status, "completed" | "stopped" | "failed") {
        return Err(AppError::Validation(format!(
            "Unsupported final run status: {status}"
        )));
    }
    let changed = conn.execute(
        "UPDATE command_runs
         SET status = ?2, exit_code = ?3, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1 AND status = 'running'",
        params![id, status, exit_code],
    )?;
    Ok(changed > 0)
}

pub fn mark_launched(conn: &Connection, id: i64) -> AppResult<bool> {
    let changed = conn.execute(
        "UPDATE command_runs SET status = 'launched' WHERE id = ?1 AND status = 'running'",
        [id],
    )?;
    Ok(changed > 0)
}

pub fn list_for_note(conn: &Connection, note_id: i64) -> AppResult<Vec<CommandRun>> {
    let sql = format!(
        "SELECT {COLUMNS} FROM command_runs
         WHERE note_id = ?1 AND note_id IN (SELECT id FROM notes WHERE deleted_at IS NULL)
         ORDER BY started_at DESC, id DESC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([note_id], map_run)?;
    let mut runs = Vec::new();
    for row in rows {
        runs.push(row?);
    }
    Ok(runs)
}

pub fn list_all(conn: &Connection) -> AppResult<Vec<CommandRun>> {
    let sql = format!("SELECT {COLUMNS} FROM command_runs ORDER BY started_at DESC, id DESC");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_run)?;
    let mut runs = Vec::new();
    for row in rows {
        runs.push(row?);
    }
    Ok(runs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{notes, open_in_memory, projects, shell_commands};
    use crate::models::EnvVar;

    fn fixture_conn() -> (Connection, Command) {
        let conn = open_in_memory().expect("in-memory database");
        let project = projects::create(&conn, "Core API", "amber").expect("project");
        let note = notes::create(&conn, project.id).expect("note");
        let command = shell_commands::create(
            &conn,
            note.id,
            "Run tests",
            "powershell",
            "",
            "C:\\dev\\app",
            "npm test",
            &[EnvVar {
                key: "CI".to_owned(),
                value: "1".to_owned(),
            }],
        )
        .expect("command");
        (conn, command)
    }

    #[test]
    fn run_records_snapshots_and_final_exit_code() {
        let (conn, command) = fixture_conn();
        let started = start(&conn, &command, "tab").expect("start");
        assert_eq!(started.status, "running");
        assert_eq!(started.note_id, command.note_id);
        assert_eq!(started.command_id, Some(command.id));
        assert_eq!(started.title, "Run tests");
        assert_eq!(started.shell, "powershell");
        assert_eq!(started.cwd, "C:\\dev\\app");
        assert_eq!(started.command_text, "npm test");
        assert_eq!(started.env_vars, command.env_vars);
        assert_eq!(started.run_mode, "tab");
        assert!(started.ended_at.is_none());
        assert!(started.exit_code.is_none());

        assert!(finish(&conn, started.id, "completed", Some(0)).expect("finish"));
        let finished = get(&conn, started.id).expect("get");
        assert_eq!(finished.status, "completed");
        assert_eq!(finished.exit_code, Some(0));
        assert!(finished.ended_at.is_some());

        assert!(!finish(&conn, started.id, "stopped", None).expect("second finish"));
        let unchanged = get(&conn, started.id).expect("get");
        assert_eq!(unchanged.status, "completed");
        assert_eq!(unchanged.exit_code, Some(0));
    }

    #[test]
    fn history_keeps_snapshot_after_edit_and_delete_and_lists_newest_first() {
        let (conn, command) = fixture_conn();
        let first = start(&conn, &command, "tab").expect("first");
        finish(&conn, first.id, "failed", Some(2)).expect("finish first");

        let mut updated = command.clone();
        updated.command_text = "npm run build".to_owned();
        updated.title = "Build".to_owned();
        let second = start(&conn, &updated, "tab").expect("second");
        finish(&conn, second.id, "stopped", None).expect("finish second");

        let launched = start(&conn, &updated, "new-window").expect("launched");
        assert!(mark_launched(&conn, launched.id).expect("mark launched"));
        assert_eq!(get(&conn, launched.id).expect("get").status, "launched");

        let runs = list_for_note(&conn, command.note_id).expect("list");
        assert_eq!(runs.len(), 3);
        assert_eq!(runs[0].id, launched.id);
        assert_eq!(runs[1].id, second.id);
        assert_eq!(runs[2].id, first.id);
        assert_eq!(runs[2].command_text, "npm test");
        assert_eq!(runs[2].exit_code, Some(2));
        assert_eq!(runs[1].status, "stopped");
        assert!(runs[1].ended_at.is_some());

        shell_commands::delete(&conn, command.id).expect("delete command");
        let after_delete = list_for_note(&conn, command.note_id).expect("list after delete");
        assert_eq!(after_delete.len(), 3);
        assert!(after_delete.iter().all(|run| run.command_id.is_none()));

        conn.execute("DELETE FROM notes WHERE id = ?1", [command.note_id])
            .expect("hard delete note");
        assert!(list_for_note(&conn, command.note_id)
            .expect("list after note delete")
            .is_empty());
    }

    #[test]
    fn rejects_unknown_modes_and_statuses() {
        let (conn, command) = fixture_conn();
        assert!(start(&conn, &command, "detached").is_err());
        let run = start(&conn, &command, "tab").expect("start");
        assert!(finish(&conn, run.id, "launched", None).is_err());
        assert!(finish(&conn, run.id, "running", None).is_err());
    }
}
