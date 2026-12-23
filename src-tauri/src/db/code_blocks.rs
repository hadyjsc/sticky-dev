use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::CodeBlock;

use super::{check_len, clean_optional, validate_language};

const COLUMNS: &str =
    "id, note_id, title, language, code, sort_order, created_at, updated_at, show_on_sticky";

fn map_code_block(row: &Row<'_>) -> rusqlite::Result<CodeBlock> {
    Ok(CodeBlock {
        id: row.get(0)?,
        note_id: row.get(1)?,
        title: row.get(2)?,
        language: row.get(3)?,
        code: row.get(4)?,
        sort_order: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
        show_on_sticky: row.get(8)?,
    })
}

const ACTIVE_NOTE: &str = "note_id IN (SELECT id FROM notes WHERE deleted_at IS NULL)";

pub fn list(conn: &Connection) -> AppResult<Vec<CodeBlock>> {
    let sql = format!(
        "SELECT {COLUMNS} FROM code_blocks WHERE {ACTIVE_NOTE} ORDER BY note_id, sort_order, id"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_code_block)?;
    let mut blocks = Vec::new();
    for row in rows {
        blocks.push(row?);
    }
    Ok(blocks)
}

pub fn list_all(conn: &Connection) -> AppResult<Vec<CodeBlock>> {
    let sql = format!("SELECT {COLUMNS} FROM code_blocks ORDER BY note_id, sort_order, id");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_code_block)?;
    let mut blocks = Vec::new();
    for row in rows {
        blocks.push(row?);
    }
    Ok(blocks)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<CodeBlock> {
    let sql = format!("SELECT {COLUMNS} FROM code_blocks WHERE id = ?1 AND {ACTIVE_NOTE}");
    conn.query_row(&sql, [id], map_code_block)
        .optional()?
        .ok_or_else(|| AppError::NotFound("Code block not found.".to_owned()))
}

pub fn create(
    conn: &Connection,
    note_id: i64,
    title: &str,
    language: &str,
    code: &str,
) -> AppResult<CodeBlock> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1 AND deleted_at IS NULL)",
        [note_id],
        |row| row.get(0),
    )?;
    if !exists {
        return Err(AppError::Validation("Note no longer exists.".to_owned()));
    }
    let title = clean_optional("Code title", title, 120)?;
    validate_language(language)?;
    check_len("Code snippet", code, 200_000)?;
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM code_blocks WHERE note_id = ?1",
        [note_id],
        |row| row.get(0),
    )?;
    conn.execute(
        "INSERT INTO code_blocks (note_id, title, language, code, sort_order)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![note_id, title, language, code, sort_order],
    )?;
    get(conn, conn.last_insert_rowid())
}

pub fn update(
    conn: &Connection,
    id: i64,
    title: Option<&str>,
    language: Option<&str>,
    code: Option<&str>,
    show_on_sticky: Option<bool>,
) -> AppResult<CodeBlock> {
    let current = get(conn, id)?;
    let title = match title {
        Some(value) => clean_optional("Code title", value, 120)?,
        None => current.title,
    };
    let language = match language {
        Some(value) => {
            validate_language(value)?;
            value.to_owned()
        }
        None => current.language,
    };
    let code = match code {
        Some(value) => {
            check_len("Code snippet", value, 200_000)?;
            value.to_owned()
        }
        None => current.code,
    };
    let show_on_sticky = show_on_sticky.unwrap_or(current.show_on_sticky);
    conn.execute(
        "UPDATE code_blocks
         SET title = ?1, language = ?2, code = ?3, show_on_sticky = ?4,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?5",
        params![title, language, code, show_on_sticky, id],
    )?;
    get(conn, id)
}

pub fn reorder(conn: &mut Connection, note_id: i64, ordered_ids: &[i64]) -> AppResult<()> {
    let existing: HashSet<i64> = {
        let mut stmt = conn.prepare(
            "SELECT cb.id FROM code_blocks cb
             JOIN notes n ON n.id = cb.note_id
             WHERE cb.note_id = ?1 AND n.deleted_at IS NULL",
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
            "Code snippet order is out of date. Reload and try again.".to_owned(),
        ));
    }

    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare(
            "UPDATE code_blocks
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
    let changed = conn.execute("DELETE FROM code_blocks WHERE id = ?1", [id])?;
    if changed == 0 {
        return Err(AppError::NotFound("Code block not found.".to_owned()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{notes, open_in_memory, projects};

    #[test]
    fn code_block_title_is_optional_trimmed_and_limited() {
        let conn = open_in_memory().expect("in-memory database");
        let project = projects::create(&conn, "Core API", "amber").expect("project");
        let note = notes::create(&conn, project.id).expect("note");

        let created = create(
            &conn,
            note.id,
            "  Fetch helper  ",
            "typescript",
            "export {}",
        )
        .expect("code block");
        assert_eq!(created.title, "Fetch helper");
        assert_eq!(created.language, "typescript");

        let renamed = update(
            &conn,
            created.id,
            Some("  Retry helper  "),
            None,
            None,
            None,
        )
        .expect("rename");
        assert_eq!(renamed.title, "Retry helper");
        assert!(renamed.show_on_sticky);
        let hidden =
            update(&conn, created.id, None, None, None, Some(false)).expect("hide from sticky");
        assert!(!hidden.show_on_sticky);
        let edited =
            update(&conn, created.id, None, None, Some("changed"), None).expect("edit code");
        assert!(edited.code == "changed");
        assert!(
            !edited.show_on_sticky,
            "unrelated updates preserve sticky visibility"
        );
        let cleared = update(&conn, created.id, Some("  "), None, None, None).expect("clear title");
        assert_eq!(cleared.title, "");

        let too_long = "x".repeat(121);
        assert!(create(&conn, note.id, &too_long, "typescript", "").is_err());
        assert!(update(&conn, created.id, Some(&too_long), None, None, None).is_err());
    }

    #[test]
    fn reorder_keeps_snippets_scoped_to_their_note() {
        let conn = &mut open_in_memory().expect("in-memory database");
        let project = projects::create(conn, "Core API", "amber").expect("project");
        let note = notes::create(conn, project.id).expect("note");
        let other = notes::create(conn, project.id).expect("other note");
        let first = create(conn, note.id, "First", "typescript", "a").expect("first");
        let second = create(conn, note.id, "Second", "typescript", "b").expect("second");
        let foreign = create(conn, other.id, "Foreign", "typescript", "c").expect("foreign");

        reorder(conn, note.id, &[second.id, first.id]).expect("reorder");
        let titles: Vec<String> = list(conn)
            .expect("blocks")
            .into_iter()
            .filter(|block| block.note_id == note.id)
            .map(|block| block.title)
            .collect();
        assert_eq!(titles, vec!["Second", "First"]);

        assert!(reorder(conn, note.id, &[first.id]).is_err());
        assert!(reorder(conn, note.id, &[first.id, first.id]).is_err());
        assert!(reorder(conn, note.id, &[first.id, foreign.id]).is_err());
        let missing = reorder(conn, 9999, &[first.id]).expect_err("missing note");
        assert!(missing.to_string().contains("out of date"));
    }
}
