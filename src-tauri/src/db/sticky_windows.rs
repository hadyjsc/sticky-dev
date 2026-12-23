use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::StickyWindowState;

const COLUMNS: &str = "note_id, slot, x, y, width, height, pinned";

pub const MIN_WIDTH: i64 = 240;
pub const MAX_WIDTH: i64 = 4000;
pub const MIN_HEIGHT: i64 = 200;
pub const MAX_HEIGHT: i64 = 4000;
pub const MAX_SLOT: i64 = 20;
pub const MAX_COORDINATE: i64 = 100_000;

fn map_window(row: &Row<'_>) -> rusqlite::Result<StickyWindowState> {
    Ok(StickyWindowState {
        note_id: row.get(0)?,
        slot: row.get(1)?,
        x: row.get(2)?,
        y: row.get(3)?,
        width: row.get(4)?,
        height: row.get(5)?,
        pinned: row.get::<_, i64>(6)? != 0,
    })
}

#[cfg(test)]
pub fn list(conn: &Connection) -> AppResult<Vec<StickyWindowState>> {
    let sql = format!(
        "SELECT {COLUMNS} FROM sticky_windows
         WHERE note_id IN (SELECT id FROM notes WHERE deleted_at IS NULL)
         ORDER BY note_id, slot"
    );
    collect(conn, &sql)
}

pub fn list_all(conn: &Connection) -> AppResult<Vec<StickyWindowState>> {
    let sql = format!("SELECT {COLUMNS} FROM sticky_windows ORDER BY note_id, slot");
    collect(conn, &sql)
}

fn collect(conn: &Connection, sql: &str) -> AppResult<Vec<StickyWindowState>> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], map_window)?;
    let mut windows = Vec::new();
    for row in rows {
        windows.push(row?);
    }
    Ok(windows)
}

pub fn get(conn: &Connection, note_id: i64, slot: i64) -> AppResult<Option<StickyWindowState>> {
    let sql = format!("SELECT {COLUMNS} FROM sticky_windows WHERE note_id = ?1 AND slot = ?2");
    Ok(conn
        .query_row(&sql, params![note_id, slot], map_window)
        .optional()?)
}

fn validate(state: &StickyWindowState) -> AppResult<()> {
    if !(1..=MAX_SLOT).contains(&state.slot) {
        return Err(AppError::Validation(
            "Sticky window slot is out of range.".to_owned(),
        ));
    }
    if !(MIN_WIDTH..=MAX_WIDTH).contains(&state.width)
        || !(MIN_HEIGHT..=MAX_HEIGHT).contains(&state.height)
    {
        return Err(AppError::Validation(
            "Sticky window size is out of range.".to_owned(),
        ));
    }
    for coordinate in [state.x, state.y].into_iter().flatten() {
        if !(-MAX_COORDINATE..=MAX_COORDINATE).contains(&coordinate) {
            return Err(AppError::Validation(
                "Sticky window position is out of range.".to_owned(),
            ));
        }
    }
    Ok(())
}

pub fn save(conn: &Connection, state: &StickyWindowState) -> AppResult<StickyWindowState> {
    validate(state)?;
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1 AND deleted_at IS NULL)",
        [state.note_id],
        |row| row.get(0),
    )?;
    if !exists {
        return Err(AppError::Validation("Note no longer exists.".to_owned()));
    }
    conn.execute(
        "INSERT INTO sticky_windows (note_id, slot, x, y, width, height, pinned)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(note_id, slot) DO UPDATE SET
           x = excluded.x, y = excluded.y, width = excluded.width, height = excluded.height,
           pinned = excluded.pinned, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![
            state.note_id,
            state.slot,
            state.x,
            state.y,
            state.width,
            state.height,
            i64::from(state.pinned)
        ],
    )?;
    get(conn, state.note_id, state.slot)?
        .ok_or_else(|| AppError::Data("Sticky window state was not saved.".to_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{notes, open_in_memory, projects};

    fn state(note_id: i64, slot: i64) -> StickyWindowState {
        StickyWindowState {
            note_id,
            slot,
            x: Some(120),
            y: Some(80),
            width: 344,
            height: 424,
            pinned: true,
        }
    }

    #[test]
    fn save_upserts_geometry_and_pin_state_per_slot() {
        let conn = open_in_memory().expect("in-memory database");
        let project = projects::create(&conn, "Docs", "sage").expect("project");
        let note = notes::create(&conn, project.id).expect("note");
        assert!(get(&conn, note.id, 1).expect("lookup").is_none());

        let saved = save(&conn, &state(note.id, 1)).expect("save");
        assert_eq!(saved, state(note.id, 1));

        let updated = save(
            &conn,
            &StickyWindowState {
                note_id: note.id,
                slot: 1,
                x: None,
                y: None,
                width: 420,
                height: 500,
                pinned: false,
            },
        )
        .expect("update");
        assert_eq!(updated.x, None);
        assert_eq!(updated.width, 420);
        assert!(!updated.pinned);
        assert_eq!(list(&conn).expect("windows").len(), 1);

        save(&conn, &state(note.id, 2)).expect("second slot");
        assert_eq!(list(&conn).expect("windows").len(), 2);
    }

    #[test]
    fn save_rejects_bad_ranges_and_missing_notes() {
        let conn = open_in_memory().expect("in-memory database");
        let project = projects::create(&conn, "Docs", "sage").expect("project");
        let note = notes::create(&conn, project.id).expect("note");

        let mut bad_slot = state(note.id, 1);
        bad_slot.slot = 0;
        assert!(save(&conn, &bad_slot).is_err());
        let mut too_small = state(note.id, 1);
        too_small.width = 100;
        assert!(save(&conn, &too_small).is_err());
        let mut too_tall = state(note.id, 1);
        too_tall.height = 9000;
        assert!(save(&conn, &too_tall).is_err());
        let mut far_away = state(note.id, 1);
        far_away.x = Some(500_000);
        assert!(save(&conn, &far_away).is_err());
        assert!(save(&conn, &state(9999, 1)).is_err());

        save(&conn, &state(note.id, 1)).expect("save");
        notes::soft_delete(&conn, note.id).expect("delete");
        assert!(list(&conn).expect("active").is_empty());
        assert_eq!(list_all(&conn).expect("all").len(), 1);
        assert!(save(&conn, &state(note.id, 1)).is_err());
    }
}
