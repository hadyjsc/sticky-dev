use std::collections::HashSet;

use rusqlite::types::Type;
use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::{Command, EnvVar};
use crate::shell::normalize_env_vars;

use super::{clean_optional, clean_required};

const COLUMNS: &str = "id, note_id, title, shell, wsl_distro, cwd, command_text, env_vars, sort_order, created_at, updated_at, show_on_sticky";

pub const SHELLS: [&str; 5] = ["powershell", "cmd", "wsl", "bash", "zsh"];

pub(crate) fn decode_env_vars(raw: &str) -> rusqlite::Result<Vec<EnvVar>> {
    serde_json::from_str(raw)
        .map_err(|error| rusqlite::Error::FromSqlConversionFailure(0, Type::Text, Box::new(error)))
}

pub(crate) fn encode_env_vars(values: &[EnvVar]) -> AppResult<String> {
    serde_json::to_string(values)
        .map_err(|error| AppError::Data(format!("Could not encode environment variables: {error}")))
}

fn map_command(row: &Row<'_>) -> rusqlite::Result<Command> {
    Ok(Command {
        id: row.get(0)?,
        note_id: row.get(1)?,
        title: row.get(2)?,
        shell: row.get(3)?,
        wsl_distro: row.get(4)?,
        cwd: row.get(5)?,
        command_text: row.get(6)?,
        env_vars: decode_env_vars(&row.get::<_, String>(7)?)?,
        sort_order: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
        show_on_sticky: row.get(11)?,
    })
}

fn validate_shell(shell: &str) -> AppResult<()> {
    if SHELLS.contains(&shell) {
        Ok(())
    } else {
        Err(AppError::Validation(format!("Unsupported shell: {shell}")))
    }
}

fn clean_title(title: &str) -> AppResult<String> {
    clean_optional("Command title", title, 120)
}

fn clean_cwd(cwd: &str) -> AppResult<String> {
    clean_required("Working folder", cwd, 1000)
}

fn clean_command_text(command_text: &str) -> AppResult<String> {
    clean_required("Command", command_text, 8000)
}

fn clean_wsl_distro(shell: &str, wsl_distro: &str) -> AppResult<String> {
    if shell == "wsl" {
        clean_required("WSL distribution", wsl_distro, 120)
    } else {
        Ok(String::new())
    }
}

const ACTIVE_NOTE: &str = "note_id IN (SELECT id FROM notes WHERE deleted_at IS NULL)";

pub fn list(conn: &Connection) -> AppResult<Vec<Command>> {
    let sql = format!(
        "SELECT {COLUMNS} FROM commands WHERE {ACTIVE_NOTE} ORDER BY note_id, sort_order, id"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_command)?;
    let mut commands = Vec::new();
    for row in rows {
        commands.push(row?);
    }
    Ok(commands)
}

pub fn list_all(conn: &Connection) -> AppResult<Vec<Command>> {
    let sql = format!("SELECT {COLUMNS} FROM commands ORDER BY note_id, sort_order, id");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_command)?;
    let mut commands = Vec::new();
    for row in rows {
        commands.push(row?);
    }
    Ok(commands)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<Command> {
    let sql = format!("SELECT {COLUMNS} FROM commands WHERE id = ?1 AND {ACTIVE_NOTE}");
    conn.query_row(&sql, [id], map_command)
        .optional()?
        .ok_or_else(|| AppError::NotFound("Command not found.".to_owned()))
}

#[allow(clippy::too_many_arguments)]
pub fn create(
    conn: &Connection,
    note_id: i64,
    title: &str,
    shell: &str,
    wsl_distro: &str,
    cwd: &str,
    command_text: &str,
    env_vars: &[EnvVar],
) -> AppResult<Command> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1 AND deleted_at IS NULL)",
        [note_id],
        |row| row.get(0),
    )?;
    if !exists {
        return Err(AppError::Validation("Note no longer exists.".to_owned()));
    }
    let title = clean_title(title)?;
    let shell = shell.trim();
    validate_shell(shell)?;
    let wsl_distro = clean_wsl_distro(shell, wsl_distro)?;
    let cwd = clean_cwd(cwd)?;
    let command_text = clean_command_text(command_text)?;
    let env_vars = normalize_env_vars(env_vars)?;
    let env_json = encode_env_vars(&env_vars)?;
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM commands WHERE note_id = ?1",
        [note_id],
        |row| row.get(0),
    )?;
    conn.execute(
        "INSERT INTO commands
           (note_id, title, shell, wsl_distro, cwd, command_text, env_vars, sort_order)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            note_id,
            title,
            shell,
            wsl_distro,
            cwd,
            command_text,
            env_json,
            sort_order
        ],
    )?;
    get(conn, conn.last_insert_rowid())
}

#[allow(clippy::too_many_arguments)]
pub fn update(
    conn: &Connection,
    id: i64,
    title: Option<&str>,
    shell: Option<&str>,
    wsl_distro: Option<&str>,
    cwd: Option<&str>,
    command_text: Option<&str>,
    env_vars: Option<&[EnvVar]>,
    show_on_sticky: Option<bool>,
) -> AppResult<Command> {
    let current = get(conn, id)?;
    let title = match title {
        Some(value) => clean_title(value)?,
        None => current.title,
    };
    let shell = match shell {
        Some(value) => {
            let trimmed = value.trim();
            validate_shell(trimmed)?;
            trimmed.to_owned()
        }
        None => current.shell,
    };
    let wsl_distro = match wsl_distro {
        Some(value) => clean_wsl_distro(&shell, value)?,
        None if shell == "wsl" => clean_required("WSL distribution", &current.wsl_distro, 120)?,
        None => String::new(),
    };
    let cwd = match cwd {
        Some(value) => clean_cwd(value)?,
        None => current.cwd,
    };
    let command_text = match command_text {
        Some(value) => clean_command_text(value)?,
        None => current.command_text,
    };
    let env_vars = match env_vars {
        Some(values) => normalize_env_vars(values)?,
        None => current.env_vars,
    };
    let env_json = encode_env_vars(&env_vars)?;
    let show_on_sticky = show_on_sticky.unwrap_or(current.show_on_sticky);
    conn.execute(
        "UPDATE commands
         SET title = ?1, shell = ?2, wsl_distro = ?3, cwd = ?4, command_text = ?5,
             env_vars = ?6, show_on_sticky = ?7,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?8",
        params![
            title,
            shell,
            wsl_distro,
            cwd,
            command_text,
            env_json,
            show_on_sticky,
            id
        ],
    )?;
    get(conn, id)
}

pub fn reorder(conn: &mut Connection, note_id: i64, ordered_ids: &[i64]) -> AppResult<()> {
    let existing: HashSet<i64> = {
        let mut stmt = conn.prepare(
            "SELECT c.id FROM commands c
             JOIN notes n ON n.id = c.note_id
             WHERE c.note_id = ?1 AND n.deleted_at IS NULL",
        )?;
        let rows = stmt.query_map([note_id], |row| row.get(0))?;
        let mut ids = HashSet::new();
        for row in rows {
            ids.insert(row?);
        }
        ids
    };
    let unique: HashSet<i64> = ordered_ids.iter().copied().collect();
    if unique.len() != ordered_ids.len() || unique != existing {
        return Err(AppError::Validation(
            "Command order is out of date. Reload and try again.".to_owned(),
        ));
    }

    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare(
            "UPDATE commands
             SET sort_order = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?2 AND note_id = ?3",
        )?;
        for (index, id) in ordered_ids.iter().enumerate() {
            stmt.execute(params![index as i64, id, note_id])?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn delete(conn: &Connection, id: i64) -> AppResult<()> {
    let changed = conn.execute("DELETE FROM commands WHERE id = ?1", [id])?;
    if changed == 0 {
        return Err(AppError::NotFound("Command not found.".to_owned()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{notes, open_in_memory, projects};

    #[test]
    fn command_crud_normalizes_fields_and_rejects_empty_values() {
        let conn = open_in_memory().expect("in-memory database");
        let project = projects::create(&conn, "Core API", "amber").expect("project");
        let note = notes::create(&conn, project.id).expect("note");

        let created = create(
            &conn,
            note.id,
            "  Run Integration Server  ",
            "powershell",
            "ignored",
            "  C:\\dev\\app  ",
            "  npm run dev  ",
            &[EnvVar {
                key: " API_TOKEN ".to_owned(),
                value: "dev token".to_owned(),
            }],
        )
        .expect("command");
        assert_eq!(created.title, "Run Integration Server");
        assert_eq!(created.shell, "powershell");
        assert_eq!(created.wsl_distro, "");
        assert_eq!(created.cwd, "C:\\dev\\app");
        assert_eq!(created.command_text, "npm run dev");
        assert_eq!(
            created.env_vars,
            vec![EnvVar {
                key: "API_TOKEN".to_owned(),
                value: "dev token".to_owned(),
            }]
        );

        let renamed = update(
            &conn,
            created.id,
            Some("  Start API  "),
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .expect("rename");
        assert_eq!(renamed.title, "Start API");
        assert_eq!(renamed.env_vars, created.env_vars);
        assert!(renamed.show_on_sticky);
        let hidden = update(
            &conn,
            created.id,
            None,
            None,
            None,
            None,
            None,
            None,
            Some(false),
        )
        .expect("hide from sticky");
        assert!(!hidden.show_on_sticky);
        let edited = update(
            &conn,
            created.id,
            None,
            None,
            None,
            None,
            Some("npm start"),
            None,
            None,
        )
        .expect("edit command");
        assert_eq!(edited.command_text, "npm start");
        assert!(
            !edited.show_on_sticky,
            "unrelated updates preserve sticky visibility"
        );
        let cleared = update(
            &conn,
            created.id,
            Some("   "),
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .expect("clear title");
        assert_eq!(cleared.title, "");

        let as_wsl = update(
            &conn,
            created.id,
            None,
            Some("wsl"),
            Some("Ubuntu"),
            None,
            None,
            None,
            None,
        )
        .expect("switch to wsl");
        assert_eq!(as_wsl.wsl_distro, "Ubuntu");

        let re_env = update(
            &conn,
            created.id,
            None,
            None,
            None,
            None,
            None,
            Some(&[EnvVar {
                key: "MODE".to_owned(),
                value: "test".to_owned(),
            }]),
            None,
        )
        .expect("update env");
        assert_eq!(re_env.env_vars.len(), 1);
        assert_eq!(re_env.env_vars[0].key, "MODE");
        let cleared_env = update(
            &conn,
            created.id,
            None,
            None,
            None,
            None,
            None,
            Some(&[]),
            None,
        )
        .expect("clear env");
        assert!(cleared_env.env_vars.is_empty());

        let back_to_cmd = update(
            &conn,
            created.id,
            None,
            Some("cmd"),
            None,
            None,
            None,
            None,
            None,
        )
        .expect("switch to cmd");
        assert_eq!(back_to_cmd.wsl_distro, "");

        assert!(update(
            &conn,
            created.id,
            None,
            None,
            None,
            Some("   "),
            None,
            None,
            None
        )
        .is_err());
        assert!(update(
            &conn,
            created.id,
            None,
            None,
            None,
            None,
            Some("  "),
            None,
            None
        )
        .is_err());
        assert!(update(
            &conn,
            created.id,
            None,
            Some("fish"),
            None,
            None,
            None,
            None,
            None
        )
        .is_err());
        assert!(update(
            &conn,
            created.id,
            None,
            None,
            None,
            None,
            None,
            Some(&[EnvVar {
                key: "BAD KEY".to_owned(),
                value: "x".to_owned(),
            }]),
            None
        )
        .is_err());
        assert!(create(
            &conn,
            note.id,
            &"x".repeat(121),
            "powershell",
            "",
            "C:\\dev\\app",
            "npm test",
            &[]
        )
        .is_err());

        delete(&conn, created.id).expect("delete");
        assert!(get(&conn, created.id).is_err());
    }

    #[test]
    fn reorder_updates_command_order_and_rejects_stale_lists() {
        let conn = &mut open_in_memory().expect("in-memory database");
        let project = projects::create(conn, "Core API", "amber").expect("project");
        let note = notes::create(conn, project.id).expect("note");
        let first = create(
            conn,
            note.id,
            "First",
            "powershell",
            "",
            "C:\\dev",
            "npm test",
            &[],
        )
        .expect("first");
        let second = create(
            conn,
            note.id,
            "Second",
            "cmd",
            "",
            "C:\\dev",
            "npm run build",
            &[],
        )
        .expect("second");

        reorder(conn, note.id, &[second.id, first.id]).expect("reorder");
        let ordered: Vec<i64> = list(conn)
            .expect("commands")
            .into_iter()
            .filter(|command| command.note_id == note.id)
            .map(|command| command.id)
            .collect();
        assert_eq!(ordered, vec![second.id, first.id]);

        assert!(reorder(conn, note.id, &[first.id]).is_err());
        assert!(reorder(conn, note.id, &[first.id, first.id]).is_err());
        assert!(reorder(conn, note.id, &[first.id, 9999]).is_err());
    }
}
