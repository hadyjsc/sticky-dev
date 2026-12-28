use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::{Command, CommandGroup};

use super::{clean_required, shell_commands};

const COLUMNS: &str = "id, note_id, title, sort_order, created_at, updated_at";

fn map_group(row: &Row<'_>) -> rusqlite::Result<CommandGroup> {
    Ok(CommandGroup {
        id: row.get(0)?,
        note_id: row.get(1)?,
        title: row.get(2)?,
        sort_order: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
    })
}

const ACTIVE_NOTE: &str = "note_id IN (SELECT id FROM notes WHERE deleted_at IS NULL)";

pub fn list(conn: &Connection) -> AppResult<Vec<CommandGroup>> {
    let sql = format!(
        "SELECT {COLUMNS} FROM command_groups WHERE {ACTIVE_NOTE} ORDER BY note_id, sort_order, id"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_group)?;
    let mut groups = Vec::new();
    for row in rows {
        groups.push(row?);
    }
    Ok(groups)
}

pub fn list_all(conn: &Connection) -> AppResult<Vec<CommandGroup>> {
    let sql = format!("SELECT {COLUMNS} FROM command_groups ORDER BY note_id, sort_order, id");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_group)?;
    let mut groups = Vec::new();
    for row in rows {
        groups.push(row?);
    }
    Ok(groups)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<CommandGroup> {
    let sql = format!("SELECT {COLUMNS} FROM command_groups WHERE id = ?1 AND {ACTIVE_NOTE}");
    conn.query_row(&sql, [id], map_group)
        .optional()?
        .ok_or_else(|| AppError::NotFound("Command group not found.".to_owned()))
}

fn clean_title(title: &str) -> AppResult<String> {
    clean_required("Command group title", title, 120)
}

pub fn create(conn: &Connection, note_id: i64, title: &str) -> AppResult<CommandGroup> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1 AND deleted_at IS NULL)",
        [note_id],
        |row| row.get(0),
    )?;
    if !exists {
        return Err(AppError::Validation("Note no longer exists.".to_owned()));
    }
    let title = clean_title(title)?;
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM command_groups WHERE note_id = ?1",
        [note_id],
        |row| row.get(0),
    )?;
    conn.execute(
        "INSERT INTO command_groups (note_id, title, sort_order) VALUES (?1, ?2, ?3)",
        params![note_id, title, sort_order],
    )?;
    get(conn, conn.last_insert_rowid())
}

pub fn update(conn: &Connection, id: i64, title: &str) -> AppResult<CommandGroup> {
    get(conn, id)?;
    let title = clean_title(title)?;
    conn.execute(
        "UPDATE command_groups
         SET title = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?2",
        params![title, id],
    )?;
    get(conn, id)
}

pub fn set_command(
    conn: &mut Connection,
    command_id: i64,
    group_id: Option<i64>,
) -> AppResult<Command> {
    let command = shell_commands::get(conn, command_id)?;
    if command.group_id == group_id {
        return Ok(command);
    }
    let tx = conn.transaction()?;
    let group_order = match group_id {
        Some(group_id) => {
            let group = get(&tx, group_id)?;
            if group.note_id != command.note_id {
                return Err(AppError::Validation(
                    "Command groups belong to one note.".to_owned(),
                ));
            }
            tx.query_row(
                "SELECT COALESCE(MAX(group_order) + 1, 0) FROM commands WHERE group_id = ?1",
                [group_id],
                |row| row.get(0),
            )?
        }
        None => 0,
    };
    tx.execute(
        "UPDATE commands
         SET group_id = ?1, group_order = ?2,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?3",
        params![group_id, group_order, command_id],
    )?;
    tx.commit()?;
    shell_commands::get(conn, command_id)
}

pub fn reorder(conn: &mut Connection, group_id: i64, ordered_ids: &[i64]) -> AppResult<()> {
    let group = get(conn, group_id)?;
    let existing: HashSet<i64> = {
        let mut stmt = conn.prepare("SELECT id FROM commands WHERE group_id = ?1")?;
        let rows = stmt.query_map([group_id], |row| row.get(0))?;
        let mut ids = HashSet::new();
        for row in rows {
            ids.insert(row?);
        }
        ids
    };
    let unique: HashSet<i64> = ordered_ids.iter().copied().collect();
    if unique.len() != ordered_ids.len() || unique != existing {
        return Err(AppError::Validation(
            "Group command order is out of date. Reload and try again.".to_owned(),
        ));
    }

    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare(
            "UPDATE commands
             SET group_order = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?2 AND group_id = ?3 AND note_id = ?4",
        )?;
        for (index, id) in ordered_ids.iter().enumerate() {
            stmt.execute(params![index as i64, id, group_id, group.note_id])?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn delete(conn: &mut Connection, id: i64) -> AppResult<()> {
    get(conn, id)?;
    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE commands
         SET group_id = NULL, group_order = 0,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE group_id = ?1",
        [id],
    )?;
    tx.execute("DELETE FROM command_groups WHERE id = ?1", [id])?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{notes, open_in_memory, projects};

    fn create_command(conn: &Connection, note_id: i64, title: &str, text: &str) -> Command {
        shell_commands::create(conn, note_id, title, "powershell", "", "C:\\dev", text, &[])
            .expect("command")
    }

    #[test]
    fn group_crud_trims_and_validates_titles() {
        let conn = &mut open_in_memory().expect("in-memory database");
        let project = projects::create(conn, "Core API", "amber").expect("project");
        let note = notes::create(conn, project.id).expect("note");

        let group = create(conn, note.id, "  WebMethod  ").expect("group");
        assert_eq!(group.title, "WebMethod");
        assert_eq!(group.note_id, note.id);
        assert!(create(conn, note.id, "   ").is_err());
        assert!(create(conn, note.id, &"x".repeat(121)).is_err());

        let renamed = update(conn, group.id, "  WebMethod local  ").expect("rename");
        assert_eq!(renamed.title, "WebMethod local");
        assert!(update(conn, group.id, "").is_err());

        let second = create(conn, note.id, "Tests").expect("second group");
        let listed: Vec<i64> = list(conn)
            .expect("groups")
            .into_iter()
            .map(|item| item.id)
            .collect();
        assert_eq!(listed, vec![group.id, second.id]);

        delete(conn, group.id).expect("delete");
        assert!(get(conn, group.id).is_err());
    }

    #[test]
    fn commands_join_a_group_in_order_and_return_ungrouped_on_delete() {
        let conn = &mut open_in_memory().expect("in-memory database");
        let project = projects::create(conn, "Core API", "amber").expect("project");
        let note = notes::create(conn, project.id).expect("note");
        let other_note = notes::create(conn, project.id).expect("other note");
        let group = create(conn, note.id, "WebMethod").expect("group");
        let other_group = create(conn, other_note.id, "Other").expect("other group");
        let redis = create_command(conn, note.id, "Redis", "wsl redis");
        let app = create_command(conn, note.id, "", "is");

        let first = set_command(conn, redis.id, Some(group.id)).expect("assign first");
        assert_eq!(first.group_id, Some(group.id));
        assert_eq!(first.group_order, 0);
        let second = set_command(conn, app.id, Some(group.id)).expect("assign second");
        assert_eq!(second.group_id, Some(group.id));
        assert_eq!(second.group_order, 1);
        assert!(
            set_command(conn, app.id, Some(group.id))
                .expect("same group")
                .group_order
                == 1,
            "assigning to the same group keeps the order"
        );
        assert!(
            set_command(conn, app.id, Some(other_group.id)).is_err(),
            "commands cannot join a group from another note"
        );

        reorder(conn, group.id, &[app.id, redis.id]).expect("reorder group");
        let first = shell_commands::get(conn, redis.id).expect("redis");
        let second = shell_commands::get(conn, app.id).expect("app");
        assert_eq!(first.group_order, 1);
        assert_eq!(second.group_order, 0);
        assert!(reorder(conn, group.id, &[redis.id]).is_err());
        assert!(reorder(conn, group.id, &[redis.id, redis.id]).is_err());
        assert!(reorder(conn, group.id, &[redis.id, 9999]).is_err());

        delete(conn, group.id).expect("delete group");
        let redis = shell_commands::get(conn, redis.id).expect("redis after delete");
        let app = shell_commands::get(conn, app.id).expect("app after delete");
        assert_eq!(redis.group_id, None);
        assert_eq!(redis.group_order, 0);
        assert_eq!(app.group_id, None);
        assert_eq!(app.group_order, 0);
    }

    #[test]
    fn deleting_a_note_cascades_to_its_command_groups() {
        let conn = &mut open_in_memory().expect("in-memory database");
        let project = projects::create(conn, "Core API", "amber").expect("project");
        let note = notes::create(conn, project.id).expect("note");
        let group = create(conn, note.id, "WebMethod").expect("group");
        create_command(conn, note.id, "Redis", "wsl redis");
        conn.execute("DELETE FROM notes WHERE id = ?1", [note.id])
            .expect("delete note");
        assert!(
            list_all(conn).expect("groups").is_empty(),
            "deleting a note removes its command groups"
        );
        assert!(
            conn.query_row(
                "SELECT COUNT(*) FROM command_groups WHERE id = ?1",
                [group.id],
                |row| row.get::<_, i64>(0)
            )
            .expect("group count")
                == 0
        );
    }
}
