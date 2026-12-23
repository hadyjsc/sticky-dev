use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::Project;

use super::{clean_required, validate_color};

const COLUMNS: &str = "id, name, color, sort_order, created_at, updated_at, deleted_at";

fn map_project(row: &Row<'_>) -> rusqlite::Result<Project> {
    Ok(Project {
        id: row.get(0)?,
        name: row.get(1)?,
        color: row.get(2)?,
        sort_order: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
        deleted_at: row.get(6)?,
    })
}

fn collect(conn: &Connection, sql: &str) -> AppResult<Vec<Project>> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], map_project)?;
    let mut projects = Vec::new();
    for row in rows {
        projects.push(row?);
    }
    Ok(projects)
}

pub fn list(conn: &Connection) -> AppResult<Vec<Project>> {
    collect(
        conn,
        &format!("SELECT {COLUMNS} FROM projects WHERE deleted_at IS NULL ORDER BY sort_order, id"),
    )
}

pub fn list_all(conn: &Connection) -> AppResult<Vec<Project>> {
    collect(
        conn,
        &format!("SELECT {COLUMNS} FROM projects ORDER BY sort_order, id"),
    )
}

pub fn get(conn: &Connection, id: i64) -> AppResult<Project> {
    let sql = format!("SELECT {COLUMNS} FROM projects WHERE id = ?1 AND deleted_at IS NULL");
    conn.query_row(&sql, [id], map_project)
        .optional()?
        .ok_or_else(|| AppError::NotFound("Project not found.".to_owned()))
}

pub fn create(conn: &Connection, name: &str, color: &str) -> AppResult<Project> {
    let name = clean_required("Project name", name, 80)?;
    validate_color(color)?;
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM projects WHERE deleted_at IS NULL",
        [],
        |row| row.get(0),
    )?;
    conn.execute(
        "INSERT INTO projects (name, color, sort_order) VALUES (?1, ?2, ?3)",
        params![name, color, sort_order],
    )?;
    get(conn, conn.last_insert_rowid())
}

pub fn update(
    conn: &Connection,
    id: i64,
    name: Option<&str>,
    color: Option<&str>,
) -> AppResult<Project> {
    let current = get(conn, id)?;
    let name = match name {
        Some(value) => clean_required("Project name", value, 80)?,
        None => current.name,
    };
    let color = match color {
        Some(value) => {
            validate_color(value)?;
            value.to_owned()
        }
        None => current.color,
    };
    conn.execute(
        "UPDATE projects
         SET name = ?1, color = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?3",
        params![name, color, id],
    )?;
    get(conn, id)
}

pub fn reorder(conn: &mut Connection, ordered_ids: &[i64]) -> AppResult<()> {
    let existing: HashSet<i64> = {
        let mut stmt = conn.prepare("SELECT id FROM projects WHERE deleted_at IS NULL")?;
        let rows = stmt.query_map([], |row| row.get(0))?;
        let mut ids = HashSet::new();
        for row in rows {
            ids.insert(row?);
        }
        ids
    };
    let unique: HashSet<i64> = ordered_ids.iter().copied().collect();
    if unique.len() != ordered_ids.len() || unique != existing {
        return Err(AppError::Validation(
            "Project order is out of date. Reload and try again.".to_owned(),
        ));
    }

    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare(
            "UPDATE projects
             SET sort_order = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?2",
        )?;
        for (index, id) in ordered_ids.iter().enumerate() {
            stmt.execute(params![index as i64, id])?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn soft_delete(conn: &mut Connection, id: i64) -> AppResult<()> {
    let tx = conn.transaction()?;
    let mut now: String =
        tx.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |row| {
            row.get(0)
        })?;
    // The cascade stamp must not collide with a note deleted on its own in the same millisecond,
    // otherwise restore would bring that note back too.
    loop {
        let clash: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM notes WHERE project_id = ?1 AND deleted_at = ?2)",
            params![id, now],
            |row| row.get(0),
        )?;
        if !clash {
            break;
        }
        let stripped = now.trim_end_matches('Z');
        now = tx.query_row(
            "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', ?1, '+0.001 seconds')",
            [stripped],
            |row| row.get(0),
        )?;
    }
    let changed = tx.execute(
        "UPDATE projects SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
        params![now, id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound("Project not found.".to_owned()));
    }
    tx.execute(
        "UPDATE notes SET deleted_at = ?1, updated_at = ?1
         WHERE project_id = ?2 AND deleted_at IS NULL",
        params![now, id],
    )?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    #[test]
    fn reorder_updates_active_projects_and_rejects_bad_lists() {
        let conn = &mut open_in_memory().expect("in-memory database");
        let first = create(conn, "First", "amber").expect("first");
        let second = create(conn, "Second", "sage").expect("second");
        let third = create(conn, "Third", "cobalt").expect("third");

        reorder(conn, &[third.id, first.id, second.id]).expect("reorder");
        let names: Vec<String> = list(conn)
            .expect("projects")
            .into_iter()
            .map(|project| project.name)
            .collect();
        assert_eq!(names, vec!["Third", "First", "Second"]);

        assert!(reorder(conn, &[first.id, second.id]).is_err());
        assert!(reorder(conn, &[first.id, first.id, second.id]).is_err());
        assert!(reorder(conn, &[first.id, second.id, 9999]).is_err());

        soft_delete(conn, second.id).expect("soft delete");
        reorder(conn, &[first.id, third.id]).expect("reorder without deleted project");
        assert!(reorder(conn, &[first.id, second.id, third.id]).is_err());
    }
}
