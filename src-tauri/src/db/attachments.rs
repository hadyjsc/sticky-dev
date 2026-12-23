use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::Attachment;

use super::clean_required;

const COLUMNS: &str = "id, note_id, mode, source_path, stored_path, original_name, mime_type, kind, size_bytes, sort_order, created_at, show_on_sticky";

const MODES: [&str; 2] = ["copy", "link"];
const KINDS: [&str; 7] = ["image", "pdf", "markdown", "code", "text", "csv", "other"];

pub struct NewAttachment<'a> {
    pub note_id: i64,
    pub mode: &'a str,
    pub source_path: &'a str,
    pub stored_path: Option<&'a str>,
    pub original_name: &'a str,
    pub mime_type: &'a str,
    pub kind: &'a str,
    pub size_bytes: i64,
}

fn map_attachment(row: &Row<'_>) -> rusqlite::Result<Attachment> {
    Ok(Attachment {
        id: row.get(0)?,
        note_id: row.get(1)?,
        mode: row.get(2)?,
        source_path: row.get(3)?,
        stored_path: row.get(4)?,
        original_name: row.get(5)?,
        mime_type: row.get(6)?,
        kind: row.get(7)?,
        size_bytes: row.get(8)?,
        sort_order: row.get(9)?,
        created_at: row.get(10)?,
        show_on_sticky: row.get(11)?,
    })
}

const ACTIVE_NOTE: &str = "note_id IN (SELECT id FROM notes WHERE deleted_at IS NULL)";

pub fn list(conn: &Connection) -> AppResult<Vec<Attachment>> {
    let sql = format!(
        "SELECT {COLUMNS} FROM attachments WHERE {ACTIVE_NOTE} ORDER BY note_id, sort_order, id"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_attachment)?;
    let mut attachments = Vec::new();
    for row in rows {
        attachments.push(row?);
    }
    Ok(attachments)
}

pub fn list_all(conn: &Connection) -> AppResult<Vec<Attachment>> {
    let sql = format!("SELECT {COLUMNS} FROM attachments ORDER BY note_id, sort_order, id");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_attachment)?;
    let mut attachments = Vec::new();
    for row in rows {
        attachments.push(row?);
    }
    Ok(attachments)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<Attachment> {
    let sql = format!("SELECT {COLUMNS} FROM attachments WHERE id = ?1 AND {ACTIVE_NOTE}");
    conn.query_row(&sql, [id], map_attachment)
        .optional()?
        .ok_or_else(|| AppError::NotFound("Attachment not found.".to_owned()))
}

pub fn create(conn: &Connection, input: NewAttachment<'_>) -> AppResult<Attachment> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1 AND deleted_at IS NULL)",
        [input.note_id],
        |row| row.get(0),
    )?;
    if !exists {
        return Err(AppError::Validation("Note no longer exists.".to_owned()));
    }
    if !MODES.contains(&input.mode) {
        return Err(AppError::Validation(format!(
            "Unknown attachment mode: {}",
            input.mode
        )));
    }
    if !KINDS.contains(&input.kind) {
        return Err(AppError::Validation(format!(
            "Unknown attachment kind: {}",
            input.kind
        )));
    }
    let original_name = clean_required("File name", input.original_name, 255)?;
    let mime_type = clean_required("File type", input.mime_type, 120)?;
    if input.source_path.trim().is_empty() {
        return Err(AppError::Validation(
            "Attachment path cannot be empty.".to_owned(),
        ));
    }
    if input.mode == "copy"
        && input
            .stored_path
            .map(str::trim)
            .unwrap_or_default()
            .is_empty()
    {
        return Err(AppError::Validation(
            "Copied attachment is missing its stored path.".to_owned(),
        ));
    }
    if input.size_bytes < 0 {
        return Err(AppError::Validation(
            "Attachment size is invalid.".to_owned(),
        ));
    }
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM attachments WHERE note_id = ?1",
        [input.note_id],
        |row| row.get(0),
    )?;
    conn.execute(
        "INSERT INTO attachments
           (note_id, mode, source_path, stored_path, original_name, mime_type, kind, size_bytes, sort_order)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            input.note_id,
            input.mode,
            input.source_path,
            input.stored_path,
            original_name,
            mime_type,
            input.kind,
            input.size_bytes,
            sort_order
        ],
    )?;
    get(conn, conn.last_insert_rowid())
}

pub fn set_visibility(conn: &Connection, id: i64, show_on_sticky: bool) -> AppResult<Attachment> {
    get(conn, id)?;
    conn.execute(
        "UPDATE attachments SET show_on_sticky = ?1 WHERE id = ?2",
        params![show_on_sticky, id],
    )?;
    get(conn, id)
}

pub fn rename(conn: &Connection, id: i64, name: &str) -> AppResult<Attachment> {
    get(conn, id)?;
    let original_name = clean_required("File name", name, 255)?;
    conn.execute(
        "UPDATE attachments SET original_name = ?1 WHERE id = ?2",
        params![original_name, id],
    )?;
    get(conn, id)
}

pub fn update_link(
    conn: &Connection,
    id: i64,
    source_path: &str,
    mime_type: &str,
    kind: &str,
    size_bytes: i64,
) -> AppResult<Attachment> {
    let existing = get(conn, id)?;
    if existing.mode != "link" {
        return Err(AppError::Validation(
            "Only linked files can be relinked.".to_owned(),
        ));
    }
    let source_path = source_path.trim();
    if source_path.is_empty() {
        return Err(AppError::Validation("Choose a file to attach.".to_owned()));
    }
    let mime_type = clean_required("File type", mime_type, 120)?;
    if !KINDS.contains(&kind) {
        return Err(AppError::Validation(format!(
            "Unknown attachment kind: {kind}"
        )));
    }
    if size_bytes < 0 {
        return Err(AppError::Validation(
            "Attachment size is invalid.".to_owned(),
        ));
    }
    conn.execute(
        "UPDATE attachments
         SET source_path = ?1, mime_type = ?2, kind = ?3, size_bytes = ?4
         WHERE id = ?5",
        params![source_path, mime_type, kind, size_bytes, id],
    )?;
    get(conn, id)
}

pub fn reorder(conn: &mut Connection, note_id: i64, ordered_ids: &[i64]) -> AppResult<()> {
    let existing: HashSet<i64> = {
        let mut stmt = conn.prepare(
            "SELECT a.id FROM attachments a
             JOIN notes n ON n.id = a.note_id
             WHERE a.note_id = ?1 AND n.deleted_at IS NULL",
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
            "Attachment order is out of date. Reload and try again.".to_owned(),
        ));
    }

    let tx = conn.transaction()?;
    {
        let mut stmt =
            tx.prepare("UPDATE attachments SET sort_order = ?1 WHERE id = ?2 AND note_id = ?3")?;
        for (index, id) in ordered_ids.iter().enumerate() {
            stmt.execute(params![index as i64, id, note_id])?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn delete(conn: &Connection, id: i64) -> AppResult<Attachment> {
    let existing = get(conn, id)?;
    conn.execute("DELETE FROM attachments WHERE id = ?1", [id])?;
    Ok(existing)
}

pub fn stored_paths_for_note(conn: &Connection, note_id: i64) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT stored_path FROM attachments
         WHERE mode = 'copy' AND stored_path IS NOT NULL AND note_id = ?1",
    )?;
    let rows = stmt.query_map([note_id], |row| row.get(0))?;
    let mut paths = Vec::new();
    for row in rows {
        paths.push(row?);
    }
    Ok(paths)
}

pub fn stored_paths_for_project(conn: &Connection, project_id: i64) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT a.stored_path FROM attachments a
         JOIN notes n ON n.id = a.note_id
         WHERE a.mode = 'copy' AND a.stored_path IS NOT NULL AND n.project_id = ?1",
    )?;
    let rows = stmt.query_map([project_id], |row| row.get(0))?;
    let mut paths = Vec::new();
    for row in rows {
        paths.push(row?);
    }
    Ok(paths)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{notes, open_in_memory, projects};

    fn insert(
        conn: &Connection,
        note_id: i64,
        mode: &str,
        source_path: &str,
        name: &str,
    ) -> Attachment {
        create(
            conn,
            NewAttachment {
                note_id,
                mode,
                source_path,
                stored_path: if mode == "copy" {
                    Some(r"C:\data\attachments\stored.bin")
                } else {
                    None
                },
                original_name: name,
                mime_type: "text/plain",
                kind: "text",
                size_bytes: 12,
            },
        )
        .expect("attachment")
    }

    #[test]
    fn rename_trims_names_and_rejects_empty_values() {
        let conn = open_in_memory().expect("in-memory database");
        let project = projects::create(&conn, "Docs", "sage").expect("project");
        let note = notes::create(&conn, project.id).expect("note");
        let attachment = insert(&conn, note.id, "link", r"C:\files\a.txt", "a.txt");

        let renamed = rename(&conn, attachment.id, "  API notes.txt  ").expect("rename");
        assert_eq!(renamed.original_name, "API notes.txt");
        assert_eq!(renamed.source_path, attachment.source_path);
        assert!(rename(&conn, attachment.id, "   ").is_err());
        assert!(rename(&conn, attachment.id, &"x".repeat(256)).is_err());
        assert!(rename(&conn, 9999, "missing").is_err());
    }

    #[test]
    fn visibility_can_be_hidden_and_shown_again() {
        let conn = open_in_memory().expect("in-memory database");
        let project = projects::create(&conn, "Docs", "sage").expect("project");
        let note = notes::create(&conn, project.id).expect("note");
        let attachment = insert(&conn, note.id, "link", r"C:\files\a.txt", "a.txt");
        assert!(attachment.show_on_sticky);

        let hidden = set_visibility(&conn, attachment.id, false).expect("hide");
        assert!(!hidden.show_on_sticky);
        let renamed = rename(&conn, attachment.id, "b.txt").expect("rename");
        assert!(!renamed.show_on_sticky);
        let shown = set_visibility(&conn, attachment.id, true).expect("show");
        assert!(shown.show_on_sticky);
        assert!(set_visibility(&conn, 9999, false).is_err());
    }

    #[test]
    fn update_link_only_changes_linked_attachments_and_keeps_name() {
        let conn = open_in_memory().expect("in-memory database");
        let project = projects::create(&conn, "Docs", "sage").expect("project");
        let note = notes::create(&conn, project.id).expect("note");
        let linked = insert(&conn, note.id, "link", r"C:\files\old.txt", "Renamed label");
        let copied = insert(&conn, note.id, "copy", r"C:\files\src.txt", "src.txt");

        let relinked = update_link(
            &conn,
            linked.id,
            r"C:\moved\new.png",
            "image/png",
            "image",
            2048,
        )
        .expect("relink");
        assert_eq!(relinked.source_path, r"C:\moved\new.png");
        assert_eq!(relinked.mime_type, "image/png");
        assert_eq!(relinked.kind, "image");
        assert_eq!(relinked.size_bytes, 2048);
        assert_eq!(relinked.original_name, "Renamed label");
        assert_eq!(relinked.mode, "link");

        let copy_error = update_link(
            &conn,
            copied.id,
            r"C:\moved\new.png",
            "image/png",
            "image",
            1,
        )
        .expect_err("copied attachment");
        assert!(copy_error.to_string().contains("Only linked files"));

        assert!(update_link(&conn, linked.id, "  ", "image/png", "image", 1).is_err());
        assert!(update_link(&conn, linked.id, r"C:\a", "image/png", "bogus", 1).is_err());
        assert!(update_link(&conn, linked.id, r"C:\a", "image/png", "image", -1).is_err());
    }

    #[test]
    fn reorder_updates_attachment_order_and_rejects_stale_lists() {
        let conn = &mut open_in_memory().expect("in-memory database");
        let project = projects::create(conn, "Docs", "sage").expect("project");
        let note = notes::create(conn, project.id).expect("note");
        let first = insert(conn, note.id, "link", r"C:\files\a.txt", "a.txt");
        let second = insert(conn, note.id, "link", r"C:\files\b.txt", "b.txt");

        reorder(conn, note.id, &[second.id, first.id]).expect("reorder");
        let ordered: Vec<i64> = list(conn)
            .expect("attachments")
            .into_iter()
            .filter(|item| item.note_id == note.id)
            .map(|item| item.id)
            .collect();
        assert_eq!(ordered, vec![second.id, first.id]);

        assert!(reorder(conn, note.id, &[first.id]).is_err());
        assert!(reorder(conn, note.id, &[first.id, first.id]).is_err());
        assert!(reorder(conn, note.id, &[first.id, 9999]).is_err());
    }
}
