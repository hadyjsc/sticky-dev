use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{AppError, AppResult};
use crate::models::{TrashData, TrashedNote, TrashedProject};

pub fn list(conn: &Connection) -> AppResult<TrashData> {
    let mut project_stmt = conn.prepare(
        "SELECT p.id, p.name, p.color, p.deleted_at,
                (SELECT COUNT(*) FROM notes n WHERE n.project_id = p.id AND n.deleted_at = p.deleted_at)
         FROM projects p
         WHERE p.deleted_at IS NOT NULL
         ORDER BY p.deleted_at DESC, p.id DESC",
    )?;
    let project_rows = project_stmt.query_map([], |row| {
        Ok(TrashedProject {
            id: row.get(0)?,
            name: row.get(1)?,
            color: row.get(2)?,
            deleted_at: row.get(3)?,
            note_count: row.get(4)?,
        })
    })?;
    let mut projects = Vec::new();
    for row in project_rows {
        projects.push(row?);
    }

    let mut note_stmt = conn.prepare(
        "SELECT n.id, n.project_id, p.name, n.title, n.color, n.deleted_at
         FROM notes n
         JOIN projects p ON p.id = n.project_id
         WHERE n.deleted_at IS NOT NULL AND p.deleted_at IS NULL
         ORDER BY n.deleted_at DESC, n.id DESC",
    )?;
    let note_rows = note_stmt.query_map([], |row| {
        Ok(TrashedNote {
            id: row.get(0)?,
            project_id: row.get(1)?,
            project_name: row.get(2)?,
            title: row.get(3)?,
            color: row.get(4)?,
            deleted_at: row.get(5)?,
        })
    })?;
    let mut notes = Vec::new();
    for row in note_rows {
        notes.push(row?);
    }

    Ok(TrashData { projects, notes })
}

pub fn restore_project(conn: &mut Connection, id: i64) -> AppResult<()> {
    let tx = conn.transaction()?;
    let deleted_at: Option<String> = tx
        .query_row(
            "SELECT deleted_at FROM projects WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(deleted_at) = deleted_at else {
        return Err(AppError::NotFound("Deleted project not found.".to_owned()));
    };
    tx.execute(
        "UPDATE projects
         SET deleted_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1",
        [id],
    )?;
    tx.execute(
        "UPDATE notes
         SET deleted_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE project_id = ?1 AND deleted_at = ?2",
        params![id, deleted_at],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn restore_note(conn: &Connection, id: i64) -> AppResult<()> {
    let row: Option<(i64,)> = conn
        .query_row(
            "SELECT n.project_id FROM notes n
             JOIN projects p ON p.id = n.project_id
             WHERE n.id = ?1 AND n.deleted_at IS NOT NULL",
            [id],
            |row| Ok((row.get(0)?,)),
        )
        .optional()?;
    let Some((project_id,)) = row else {
        return Err(AppError::NotFound("Deleted note not found.".to_owned()));
    };
    let project_active: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1 AND deleted_at IS NULL)",
        [project_id],
        |row| row.get(0),
    )?;
    if !project_active {
        return Err(AppError::Validation(
            "Restore its project first, or delete the project permanently.".to_owned(),
        ));
    }
    conn.execute(
        "UPDATE notes
         SET deleted_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1",
        [id],
    )?;
    Ok(())
}

fn require_deleted_note(conn: &Connection, id: i64) -> AppResult<()> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1 AND deleted_at IS NOT NULL)",
        [id],
        |row| row.get(0),
    )?;
    if exists {
        Ok(())
    } else {
        Err(AppError::NotFound("Deleted note not found.".to_owned()))
    }
}

pub fn purge_note(conn: &Connection, id: i64) -> AppResult<()> {
    require_deleted_note(conn, id)?;
    conn.execute("DELETE FROM notes WHERE id = ?1", [id])?;
    Ok(())
}

pub fn purge_project(conn: &Connection, id: i64) -> AppResult<()> {
    let changed = conn.execute(
        "DELETE FROM projects WHERE id = ?1 AND deleted_at IS NOT NULL",
        [id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound("Deleted project not found.".to_owned()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{
        attachments, code_blocks, notes, open_in_memory, projects, shell_commands, todos,
    };

    fn seed(conn: &Connection) -> (i64, i64, i64) {
        let project = projects::create(conn, "Core API", "amber").expect("project");
        let note = notes::create(conn, project.id).expect("note");
        todos::create(conn, note.id, "Write tests", "Body").expect("todo");
        code_blocks::create(conn, note.id, "", "rust", "fn main() {}").expect("block");
        shell_commands::create(
            conn,
            note.id,
            "",
            "powershell",
            "",
            "C:\\dev",
            "npm test",
            &[],
        )
        .expect("command");
        attachments::create(
            conn,
            attachments::NewAttachment {
                note_id: note.id,
                mode: "link",
                source_path: "C:\\dev\\spec.md",
                stored_path: None,
                original_name: "spec.md",
                mime_type: "text/markdown",
                kind: "markdown",
                size_bytes: 12,
            },
        )
        .expect("attachment");
        (project.id, note.id, note.id)
    }

    #[test]
    fn soft_deleted_note_hides_children_and_restores_them() {
        let conn = open_in_memory().expect("in-memory database");
        let (project_id, note_id, _) = seed(&conn);
        let second = notes::create(&conn, project_id).expect("second note");

        notes::soft_delete(&conn, note_id).expect("soft delete");

        assert_eq!(notes::list(&conn).expect("notes").len(), 1);
        assert!(notes::get(&conn, note_id).is_err());
        assert!(todos::list(&conn).expect("todos").is_empty());
        assert!(code_blocks::list(&conn).expect("blocks").is_empty());
        assert!(attachments::list(&conn).expect("attachments").is_empty());
        assert!(shell_commands::list(&conn).expect("commands").is_empty());
        assert!(todos::create(&conn, note_id, "Nope", "").is_err());

        let trash = list(&conn).expect("trash");
        assert_eq!(trash.projects.len(), 0);
        assert_eq!(trash.notes.len(), 1);
        assert_eq!(trash.notes[0].project_name, "Core API");
        assert_eq!(trash.notes[0].id, note_id);

        restore_note(&conn, note_id).expect("restore");
        assert_eq!(notes::list(&conn).expect("notes").len(), 2);
        assert_eq!(todos::list(&conn).expect("todos").len(), 1);
        assert!(list(&conn).expect("trash").notes.is_empty());
        assert!(notes::get(&conn, second.id).is_ok());
    }

    #[test]
    fn soft_deleted_project_restores_its_notes_but_keeps_earlier_deletes_in_trash() {
        let mut conn = open_in_memory().expect("in-memory database");
        let project = projects::create(&conn, "Core API", "amber").expect("project");
        let kept = notes::create(&conn, project.id).expect("kept note");
        let earlier = notes::create(&conn, project.id).expect("earlier note");

        notes::soft_delete(&conn, earlier.id).expect("delete note first");
        projects::soft_delete(&mut conn, project.id).expect("delete project");

        assert!(projects::list(&conn).expect("projects").is_empty());
        assert!(notes::list(&conn).expect("notes").is_empty());
        let trash = list(&conn).expect("trash");
        assert_eq!(trash.projects.len(), 1);
        assert_eq!(trash.projects[0].note_count, 1);
        assert!(
            trash.notes.is_empty(),
            "notes of a deleted project are listed with the project"
        );

        restore_project(&mut conn, project.id).expect("restore project");
        let active_notes: Vec<i64> = notes::list(&conn)
            .expect("notes")
            .into_iter()
            .map(|note| note.id)
            .collect();
        assert_eq!(active_notes, vec![kept.id]);

        let trash = list(&conn).expect("trash");
        assert!(trash.projects.is_empty());
        assert_eq!(trash.notes.len(), 1);
        assert_eq!(trash.notes[0].id, earlier.id);

        restore_note(&conn, earlier.id).expect("restore individual note");
        assert_eq!(notes::list(&conn).expect("notes").len(), 2);
    }

    #[test]
    fn purge_removes_deleted_rows_and_cascades_permanently() {
        let mut conn = open_in_memory().expect("in-memory database");
        let (project_id, note_id, _) = seed(&conn);

        assert!(
            purge_note(&conn, note_id).is_err(),
            "active notes cannot be purged"
        );
        notes::soft_delete(&conn, note_id).expect("soft delete");
        assert!(restore_note(&conn, note_id).is_ok());
        notes::soft_delete(&conn, note_id).expect("soft delete again");
        purge_note(&conn, note_id).expect("purge note");
        fn count(conn: &Connection, table: &str) -> i64 {
            conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .expect("count")
        }
        assert_eq!(count(&conn, "notes"), 0);
        assert_eq!(count(&conn, "todos"), 0);
        assert_eq!(count(&conn, "code_blocks"), 0);
        assert_eq!(count(&conn, "attachments"), 0);
        assert_eq!(count(&conn, "commands"), 0);
        assert!(count(&conn, "projects") == 1, "project stays active");
        assert!(projects::get(&conn, project_id).is_ok());

        let other = notes::create(&conn, project_id).expect("other note");
        notes::soft_delete(&conn, other.id).expect("delete other");
        projects::soft_delete(&mut conn, project_id).expect("delete project");
        purge_project(&conn, project_id).expect("purge project");
        assert_eq!(count(&conn, "projects"), 0);
        assert_eq!(count(&conn, "notes"), 0);

        // A deleted note needs an active project to be restored individually.
        let project = projects::create(&conn, "Docs", "sage").expect("project");
        let note = notes::create(&conn, project.id).expect("note");
        notes::soft_delete(&conn, note.id).expect("delete note");
        projects::soft_delete(&mut conn, project.id).expect("delete project");
        assert!(restore_note(&conn, note.id).is_err());
    }
}
