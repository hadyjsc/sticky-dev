use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::Todo;

use super::{check_len, clean_required};

const COLUMNS: &str =
    "id, note_id, title, body_markdown, status, sort_order, created_at, updated_at, show_on_sticky";

fn map_todo(row: &Row<'_>) -> rusqlite::Result<Todo> {
    Ok(Todo {
        id: row.get(0)?,
        note_id: row.get(1)?,
        title: row.get(2)?,
        body_markdown: row.get(3)?,
        status: row.get(4)?,
        sort_order: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
        show_on_sticky: row.get(8)?,
    })
}

const ACTIVE_NOTE: &str = "note_id IN (SELECT id FROM notes WHERE deleted_at IS NULL)";

pub fn list(conn: &Connection) -> AppResult<Vec<Todo>> {
    let sql =
        format!("SELECT {COLUMNS} FROM todos WHERE {ACTIVE_NOTE} ORDER BY note_id, sort_order, id");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_todo)?;
    let mut todos = Vec::new();
    for row in rows {
        todos.push(row?);
    }
    Ok(todos)
}

pub fn list_all(conn: &Connection) -> AppResult<Vec<Todo>> {
    let sql = format!("SELECT {COLUMNS} FROM todos ORDER BY note_id, sort_order, id");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_todo)?;
    let mut todos = Vec::new();
    for row in rows {
        todos.push(row?);
    }
    Ok(todos)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<Todo> {
    let sql = format!("SELECT {COLUMNS} FROM todos WHERE id = ?1 AND {ACTIVE_NOTE}");
    conn.query_row(&sql, [id], map_todo)
        .optional()?
        .ok_or_else(|| AppError::NotFound("Todo not found.".to_owned()))
}

pub fn create(
    conn: &Connection,
    note_id: i64,
    title: &str,
    body_markdown: &str,
) -> AppResult<Todo> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1 AND deleted_at IS NULL)",
        [note_id],
        |row| row.get(0),
    )?;
    if !exists {
        return Err(AppError::Validation("Note no longer exists.".to_owned()));
    }
    let title = clean_required("Todo title", title, 300)?;
    check_len("Todo description", body_markdown, 100_000)?;
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MIN(sort_order) - 1, 0) FROM todos WHERE note_id = ?1",
        [note_id],
        |row| row.get(0),
    )?;
    conn.execute(
        "INSERT INTO todos (note_id, title, body_markdown, sort_order) VALUES (?1, ?2, ?3, ?4)",
        params![note_id, title, body_markdown, sort_order],
    )?;
    get(conn, conn.last_insert_rowid())
}

pub fn update(
    conn: &Connection,
    id: i64,
    title: Option<&str>,
    body_markdown: Option<&str>,
    status: Option<&str>,
    show_on_sticky: Option<bool>,
) -> AppResult<Todo> {
    let current = get(conn, id)?;
    let title = match title {
        Some(value) => clean_required("Todo title", value, 300)?,
        None => current.title,
    };
    let body_markdown = match body_markdown {
        Some(value) => {
            check_len("Todo description", value, 100_000)?;
            value.to_owned()
        }
        None => current.body_markdown,
    };
    let status = match status {
        Some(value) => {
            if value != "open" && value != "done" {
                return Err(AppError::Validation(format!(
                    "Unknown todo status: {value}"
                )));
            }
            value.to_owned()
        }
        None => current.status,
    };
    let show_on_sticky = show_on_sticky.unwrap_or(current.show_on_sticky);
    conn.execute(
        "UPDATE todos
         SET title = ?1, body_markdown = ?2, status = ?3, show_on_sticky = ?4,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?5",
        params![title, body_markdown, status, show_on_sticky, id],
    )?;
    get(conn, id)
}

pub fn delete(conn: &Connection, id: i64) -> AppResult<()> {
    let changed = conn.execute("DELETE FROM todos WHERE id = ?1", [id])?;
    if changed == 0 {
        return Err(AppError::NotFound("Todo not found.".to_owned()));
    }
    Ok(())
}

pub fn reorder(conn: &mut Connection, note_id: i64, ordered_ids: &[i64]) -> AppResult<()> {
    let existing: HashSet<i64> = {
        let mut stmt = conn.prepare("SELECT id FROM todos WHERE note_id = ?1")?;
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
            "Todo order is out of date. Reload and try again.".to_owned(),
        ));
    }

    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare(
            "UPDATE todos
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
