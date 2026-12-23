use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::Note;

use super::{check_len, validate_color};

const COLUMNS: &str =
    "id, project_id, title, color, pinned, sort_order, trusted_for_commands, created_at, updated_at, deleted_at, archived_at, body_html";

fn map_note(row: &Row<'_>) -> rusqlite::Result<Note> {
    Ok(Note {
        id: row.get(0)?,
        project_id: row.get(1)?,
        title: row.get(2)?,
        color: row.get(3)?,
        pinned: row.get(4)?,
        sort_order: row.get(5)?,
        trusted_for_commands: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
        deleted_at: row.get(9)?,
        archived_at: row.get(10)?,
        body_html: row.get(11)?,
    })
}

fn collect(conn: &Connection, sql: &str) -> AppResult<Vec<Note>> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], map_note)?;
    let mut notes = Vec::new();
    for row in rows {
        notes.push(row?);
    }
    Ok(notes)
}

pub fn list(conn: &Connection) -> AppResult<Vec<Note>> {
    collect(
        conn,
        &format!(
            "SELECT {COLUMNS} FROM notes
             WHERE deleted_at IS NULL
               AND project_id IN (SELECT id FROM projects WHERE deleted_at IS NULL)
             ORDER BY project_id, sort_order, id"
        ),
    )
}

pub fn list_all(conn: &Connection) -> AppResult<Vec<Note>> {
    collect(
        conn,
        &format!("SELECT {COLUMNS} FROM notes ORDER BY project_id, sort_order, id"),
    )
}

pub fn get(conn: &Connection, id: i64) -> AppResult<Note> {
    let sql = format!("SELECT {COLUMNS} FROM notes WHERE id = ?1 AND deleted_at IS NULL");
    conn.query_row(&sql, [id], map_note)
        .optional()?
        .ok_or_else(|| AppError::NotFound("Note not found.".to_owned()))
}

pub fn create(conn: &Connection, project_id: i64) -> AppResult<Note> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1 AND deleted_at IS NULL)",
        [project_id],
        |row| row.get(0),
    )?;
    if !exists {
        return Err(AppError::Validation("Project no longer exists.".to_owned()));
    }
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM notes
         WHERE project_id = ?1 AND deleted_at IS NULL",
        [project_id],
        |row| row.get(0),
    )?;
    conn.execute(
        "INSERT INTO notes (project_id, title, sort_order) VALUES (?1, 'Untitled note', ?2)",
        params![project_id, sort_order],
    )?;
    get(conn, conn.last_insert_rowid())
}

#[derive(Default)]
pub struct NoteUpdate<'a> {
    pub title: Option<&'a str>,
    pub color: Option<&'a str>,
    pub pinned: Option<bool>,
    pub trusted_for_commands: Option<bool>,
    pub archived: Option<bool>,
    pub body_html: Option<&'a str>,
}

pub fn update(conn: &Connection, id: i64, patch: NoteUpdate<'_>) -> AppResult<Note> {
    let NoteUpdate {
        title,
        color,
        pinned,
        trusted_for_commands,
        archived,
        body_html,
    } = patch;
    let current = get(conn, id)?;
    let title = match title {
        Some(value) => {
            check_len("Note title", value, 200)?;
            value.to_owned()
        }
        None => current.title,
    };
    let color = match color {
        Some(value) => {
            validate_color(value)?;
            value.to_owned()
        }
        None => current.color,
    };
    let pinned = pinned.unwrap_or(current.pinned);
    let trusted_for_commands = trusted_for_commands.unwrap_or(current.trusted_for_commands);
    let body_html = match body_html {
        Some(value) => {
            check_len("Note content", value, 100_000)?;
            value.to_owned()
        }
        None => current.body_html,
    };
    let archived_at = match archived {
        Some(true) => current.archived_at.or_else(|| {
            conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |row| {
                row.get(0)
            })
            .ok()
        }),
        Some(false) => None,
        None => current.archived_at,
    };
    conn.execute(
        "UPDATE notes
         SET title = ?1, color = ?2, pinned = ?3, trusted_for_commands = ?4, archived_at = ?5,
             body_html = ?6, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?7",
        params![
            title,
            color,
            pinned,
            trusted_for_commands,
            archived_at,
            body_html,
            id
        ],
    )?;
    get(conn, id)
}

pub fn soft_delete(conn: &Connection, id: i64) -> AppResult<()> {
    let changed = conn.execute(
        "UPDATE notes
         SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1 AND deleted_at IS NULL",
        [id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound("Note not found.".to_owned()));
    }
    Ok(())
}

pub fn move_to_project(conn: &mut Connection, id: i64, project_id: i64) -> AppResult<Note> {
    let note = get(conn, id)?;
    let target_exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1 AND deleted_at IS NULL)",
        [project_id],
        |row| row.get(0),
    )?;
    if !target_exists {
        return Err(AppError::Validation(
            "Choose a project that still exists.".to_owned(),
        ));
    }
    if note.project_id == project_id {
        return Err(AppError::Validation(
            "This note is already in that project.".to_owned(),
        ));
    }
    let tx = conn.transaction()?;
    let sort_order: i64 = tx.query_row(
        "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM notes
         WHERE project_id = ?1 AND deleted_at IS NULL",
        [project_id],
        |row| row.get(0),
    )?;
    tx.execute(
        "UPDATE notes
         SET project_id = ?1, sort_order = ?2,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?3",
        params![project_id, sort_order, id],
    )?;
    tx.commit()?;
    get(conn, id)
}

pub fn reorder(conn: &mut Connection, project_id: i64, ordered_ids: &[i64]) -> AppResult<()> {
    let existing: HashSet<i64> = {
        let mut stmt =
            conn.prepare("SELECT id FROM notes WHERE project_id = ?1 AND deleted_at IS NULL")?;
        let rows = stmt.query_map([project_id], |row| row.get(0))?;
        let mut ids = HashSet::new();
        for row in rows {
            ids.insert(row?);
        }
        ids
    };
    let unique: HashSet<i64> = ordered_ids.iter().copied().collect();
    if unique.len() != ordered_ids.len() || unique != existing {
        return Err(AppError::Validation(
            "Note order is out of date. Reload and try again.".to_owned(),
        ));
    }

    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare(
            "UPDATE notes
             SET sort_order = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?2 AND project_id = ?3",
        )?;
        for (index, id) in ordered_ids.iter().enumerate() {
            stmt.execute(params![index as i64, id, project_id])?;
        }
    }
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{open_in_memory, projects};

    #[test]
    fn move_to_project_appends_to_destination_and_rejects_bad_targets() {
        let conn = &mut open_in_memory().expect("in-memory database");
        let source = projects::create(conn, "Source", "amber").expect("source");
        let target = projects::create(conn, "Target", "cobalt").expect("target");
        let existing = create(conn, target.id).expect("existing target note");
        let moved = create(conn, source.id).expect("source note");

        let result = move_to_project(conn, moved.id, target.id).expect("move");
        assert_eq!(result.project_id, target.id);
        assert_eq!(result.sort_order, existing.sort_order + 1);

        let target_order: Vec<i64> = list(conn)
            .expect("notes")
            .into_iter()
            .filter(|note| note.project_id == target.id)
            .map(|note| note.id)
            .collect();
        assert_eq!(target_order, vec![existing.id, moved.id]);

        let same = move_to_project(conn, moved.id, target.id).expect_err("same project");
        assert!(same.to_string().contains("already in that project"));
        let missing = move_to_project(conn, moved.id, 9999).expect_err("missing target");
        assert!(missing.to_string().contains("still exists"));

        projects::soft_delete(conn, target.id).expect("delete target");
        let deleted = move_to_project(conn, moved.id, target.id).expect_err("deleted target");
        assert!(deleted.to_string().contains("Note not found"));
    }

    #[test]
    fn note_body_is_optional_and_persists_within_limit() {
        let conn = &mut open_in_memory().expect("in-memory database");
        let project = projects::create(conn, "Docs", "amber").expect("project");
        let note = create(conn, project.id).expect("note");
        assert_eq!(note.body_html, "");

        let body = "<h2>Heading</h2><ul><li><p>item</p></li></ul><p><a href=\"https://example.com\">link</a></p><table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table>";
        let saved = update(
            conn,
            note.id,
            NoteUpdate {
                body_html: Some(body),
                ..Default::default()
            },
        )
        .expect("body");
        assert_eq!(saved.body_html, body);
        assert_eq!(get(conn, note.id).expect("reload").body_html, body);

        let renamed = update(
            conn,
            note.id,
            NoteUpdate {
                title: Some("Renamed"),
                ..Default::default()
            },
        )
        .expect("rename keeps body");
        assert_eq!(renamed.title, "Renamed");
        assert_eq!(renamed.body_html, body);

        let too_long = "x".repeat(100_001);
        let error = update(
            conn,
            note.id,
            NoteUpdate {
                body_html: Some(&too_long),
                ..Default::default()
            },
        )
        .expect_err("overlong body");
        assert!(error.to_string().contains("Note content is too long"));
        assert_eq!(get(conn, note.id).expect("unchanged").body_html, body);
    }
}
