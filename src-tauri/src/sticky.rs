use std::collections::HashSet;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::db::{notes, shell_commands, sticky_windows};
use crate::error::{AppError, AppResult};
use crate::models::StickyWindowState;
use crate::state::AppState;

pub const STICKY_LABEL_PREFIX: &str = "sticky-";
const MAIN_LABEL: &str = "main";
const STICKY_RUN_EVENT: &str = "sticky-run-command";
const MAIN_TITLE: &str = "StickyDev";
const MAIN_WIDTH: f64 = 1280.0;
const MAIN_HEIGHT: f64 = 800.0;
const MAIN_MIN_WIDTH: f64 = 1024.0;
const MAIN_MIN_HEIGHT: f64 = 680.0;
const WINDOW_TITLE_PREFIX: &str = "StickyDev: ";
const STICKY_DEFAULT_WIDTH: i64 = 344;
const STICKY_DEFAULT_HEIGHT: i64 = 424;
const STICKY_MIN_WIDTH: f64 = 260.0;
const STICKY_MIN_HEIGHT: f64 = 240.0;
const MAX_TITLE_CHARS: usize = 200;

pub fn sticky_label(note_id: i64, slot: i64) -> String {
    if slot <= 1 {
        format!("{STICKY_LABEL_PREFIX}{note_id}")
    } else {
        format!("{STICKY_LABEL_PREFIX}{note_id}-{slot}")
    }
}

pub fn parse_sticky_label(label: &str) -> Option<(i64, i64)> {
    let rest = label.strip_prefix(STICKY_LABEL_PREFIX)?;
    let mut parts = rest.split('-');
    let note_part = parts.next()?;
    let slot_part = parts.next();
    if parts.next().is_some() {
        return None;
    }
    if note_part.is_empty() || !note_part.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let note_id = note_part.parse::<i64>().ok().filter(|id| *id > 0)?;
    let slot = match slot_part {
        None => 1,
        Some(value) => {
            if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
                return None;
            }
            let parsed = value.parse::<i64>().ok()?;
            if !(2..=sticky_windows::MAX_SLOT).contains(&parsed) {
                return None;
            }
            parsed
        }
    };
    Some((note_id, slot))
}

fn note_window_title(title: &str) -> String {
    let cleaned = title
        .chars()
        .map(|ch| if ch.is_control() { ' ' } else { ch })
        .collect::<String>();
    let trimmed = cleaned.trim();
    let short: String = trimmed.chars().take(MAX_TITLE_CHARS).collect();
    let display = if trimmed.is_empty() {
        "Untitled note"
    } else {
        short.as_str()
    };
    format!("{WINDOW_TITLE_PREFIX}{display}")
}

fn require_sticky_slot(window: &WebviewWindow) -> AppResult<(i64, i64)> {
    parse_sticky_label(window.label())
        .ok_or_else(|| AppError::Validation("This window is not a floating note.".to_owned()))
}

fn first_open_sticky_slot<F>(mut is_open: F) -> Option<i64>
where
    F: FnMut(i64) -> bool,
{
    (1..=sticky_windows::MAX_SLOT).find(|slot| is_open(*slot))
}

fn clamp_state(
    note_id: i64,
    slot: i64,
    x: Option<i64>,
    y: Option<i64>,
    width: i64,
    height: i64,
    pinned: bool,
) -> StickyWindowState {
    let clamp = |value: Option<i64>| {
        value.map(|inner| {
            inner.clamp(
                -sticky_windows::MAX_COORDINATE,
                sticky_windows::MAX_COORDINATE,
            )
        })
    };
    StickyWindowState {
        note_id,
        slot,
        x: clamp(x),
        y: clamp(y),
        width: width.clamp(sticky_windows::MIN_WIDTH, sticky_windows::MAX_WIDTH),
        height: height.clamp(sticky_windows::MIN_HEIGHT, sticky_windows::MAX_HEIGHT),
        pinned,
    }
}

fn window_state(
    window: &WebviewWindow,
    note_id: i64,
    slot: i64,
    pinned: bool,
) -> StickyWindowState {
    let scale = window.scale_factor().unwrap_or(1.0);
    let scale = if scale > 0.0 { scale } else { 1.0 };
    let position = window.outer_position().ok();
    let size = window.inner_size().ok();
    clamp_state(
        note_id,
        slot,
        position.map(|point| (f64::from(point.x) / scale).round() as i64),
        position.map(|point| (f64::from(point.y) / scale).round() as i64),
        size.map(|value| (f64::from(value.width) / scale).round() as i64)
            .unwrap_or(STICKY_DEFAULT_WIDTH),
        size.map(|value| (f64::from(value.height) / scale).round() as i64)
            .unwrap_or(STICKY_DEFAULT_HEIGHT),
        pinned,
    )
}

fn persist_bounds(app: &AppHandle, window: &WebviewWindow) {
    let Some((note_id, slot)) = parse_sticky_label(window.label()) else {
        return;
    };
    if !window.is_visible().unwrap_or(false) {
        return;
    }
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let Ok(conn) = state.conn() else {
        return;
    };
    let existing = sticky_windows::get(&conn, note_id, slot).unwrap_or_default();
    let pinned = existing.as_ref().map(|row| row.pinned).unwrap_or_else(|| {
        state
            .settings()
            .map(|settings| settings.sticky_always_on_top)
            .unwrap_or(true)
    });
    let next = window_state(window, note_id, slot, pinned);
    if let Some(current) = existing {
        if current.x == next.x
            && current.y == next.y
            && current.width == next.width
            && current.height == next.height
            && current.pinned == next.pinned
        {
            return;
        }
    }
    let _ = sticky_windows::save(&conn, &next);
}

#[tauri::command]
pub async fn open_sticky_note(
    app: AppHandle,
    state: State<'_, AppState>,
    note_id: i64,
) -> AppResult<()> {
    let note = {
        let conn = state.conn()?;
        notes::get(&conn, note_id)?
    };
    let existing = first_open_sticky_slot(|slot| {
        app.get_webview_window(&sticky_label(note_id, slot))
            .is_some()
    })
    .and_then(|slot| app.get_webview_window(&sticky_label(note_id, slot)));
    if let Some(existing) = existing {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }
    let mut slot = 1;
    while slot <= sticky_windows::MAX_SLOT
        && app
            .get_webview_window(&sticky_label(note_id, slot))
            .is_some()
    {
        slot += 1;
    }
    if slot > sticky_windows::MAX_SLOT {
        return Err(AppError::Validation(
            "This note already has the maximum number of floating windows open.".to_owned(),
        ));
    }
    let saved = {
        let conn = state.conn()?;
        sticky_windows::get(&conn, note_id, slot)?
    };
    let default_pinned = state
        .settings()
        .map(|settings| settings.sticky_always_on_top)
        .unwrap_or(true);
    let layout = match saved {
        Some(row) => clamp_state(
            note_id, slot, row.x, row.y, row.width, row.height, row.pinned,
        ),
        None => StickyWindowState {
            note_id,
            slot,
            x: None,
            y: None,
            width: STICKY_DEFAULT_WIDTH,
            height: STICKY_DEFAULT_HEIGHT,
            pinned: default_pinned,
        },
    };
    let label = sticky_label(note_id, slot);
    let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title(note_window_title(&note.title))
        .inner_size(layout.width as f64, layout.height as f64)
        .min_inner_size(STICKY_MIN_WIDTH, STICKY_MIN_HEIGHT)
        .resizable(true)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .always_on_top(layout.pinned)
        .shadow(false)
        .visible(false);
    builder = match (layout.x, layout.y) {
        (Some(x), Some(y)) => builder.position(x as f64, y as f64),
        _ => builder.center(),
    };
    let window = builder.build()?;
    let app_for_events = app.clone();
    let label_for_events = label.clone();
    window.on_window_event(move |event| {
        if matches!(
            event,
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)
        ) {
            if let Some(window) = app_for_events.get_webview_window(&label_for_events) {
                persist_bounds(&app_for_events, &window);
            }
        }
    });
    Ok(())
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StickyWindowInfo {
    pub note_id: i64,
    pub slot: i64,
}

#[tauri::command]
pub fn sticky_window_info(window: WebviewWindow) -> AppResult<StickyWindowInfo> {
    let (note_id, slot) = require_sticky_slot(&window)?;
    Ok(StickyWindowInfo { note_id, slot })
}

#[tauri::command]
pub fn sticky_ready(window: WebviewWindow) -> AppResult<()> {
    require_sticky_slot(&window)?;
    window.show()?;
    window.unminimize()?;
    window.set_focus()?;
    Ok(())
}

#[tauri::command]
pub fn set_sticky_always_on_top(
    app: AppHandle,
    window: WebviewWindow,
    pinned: bool,
) -> AppResult<()> {
    let (note_id, slot) = require_sticky_slot(&window)?;
    window.set_always_on_top(pinned)?;
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(conn) = state.conn() {
            let next = window_state(&window, note_id, slot, pinned);
            let _ = sticky_windows::save(&conn, &next);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn start_sticky_drag(window: WebviewWindow) -> AppResult<()> {
    require_sticky_slot(&window)?;
    window.start_dragging()?;
    Ok(())
}

#[tauri::command]
pub fn set_sticky_window_title(window: WebviewWindow, title: String) -> AppResult<()> {
    require_sticky_slot(&window)?;
    window.set_title(&note_window_title(&title))?;
    Ok(())
}

fn focus_main(app: &AppHandle) -> bool {
    if let Some(main) = app.get_webview_window(MAIN_LABEL) {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
        return true;
    }
    false
}

pub(crate) async fn show_or_create_main(app: &AppHandle) -> AppResult<()> {
    if focus_main(app) {
        return Ok(());
    }
    let main = WebviewWindowBuilder::new(app, MAIN_LABEL, WebviewUrl::App("index.html".into()))
        .title(MAIN_TITLE)
        .inner_size(MAIN_WIDTH, MAIN_HEIGHT)
        .min_inner_size(MAIN_MIN_WIDTH, MAIN_MIN_HEIGHT)
        .resizable(true)
        .fullscreen(false)
        .disable_drag_drop_handler()
        .center()
        .build()?;
    let _ = main.set_focus();
    Ok(())
}

#[tauri::command]
pub async fn open_main_window(app: AppHandle, window: WebviewWindow) -> AppResult<()> {
    require_sticky_slot(&window)?;
    show_or_create_main(&app).await
}

#[tauri::command]
pub async fn run_command_in_main(
    app: AppHandle,
    window: WebviewWindow,
    command_id: i64,
) -> AppResult<()> {
    let (note_id, _) = require_sticky_slot(&window)?;
    {
        let state = app.state::<AppState>();
        let conn = state.conn()?;
        let command = shell_commands::get(&conn, command_id)?;
        if command.note_id != note_id {
            return Err(AppError::Validation(
                "This command does not belong to this note.".to_owned(),
            ));
        }
    }
    show_or_create_main(&app).await?;
    app.state::<AppState>()
        .push_pending_command_run(command_id)?;
    let _ = app.emit_to(MAIN_LABEL, STICKY_RUN_EVENT, command_id);
    Ok(())
}

#[tauri::command]
pub fn take_pending_command_runs(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> AppResult<Vec<i64>> {
    if window.label() != MAIN_LABEL {
        return Err(AppError::Validation(
            "Only the main window can read pending command runs.".to_owned(),
        ));
    }
    state.take_pending_command_runs()
}

#[tauri::command]
pub async fn dock_sticky_window(app: AppHandle, window: WebviewWindow) -> AppResult<()> {
    require_sticky_slot(&window)?;
    show_or_create_main(&app).await?;
    window.destroy()?;
    Ok(())
}

#[tauri::command]
pub async fn close_sticky_window(window: WebviewWindow) -> AppResult<()> {
    require_sticky_slot(&window)?;
    window.destroy()?;
    Ok(())
}

pub fn close_for_notes(app: &AppHandle, note_ids: &HashSet<i64>) {
    if note_ids.is_empty() {
        return;
    }
    for (label, window) in app.webview_windows() {
        if let Some((note_id, _)) = parse_sticky_label(&label) {
            if note_ids.contains(&note_id) {
                let _ = window.destroy();
            }
        }
    }
}

pub fn close_all(app: &AppHandle) {
    for (label, window) in app.webview_windows() {
        if parse_sticky_label(&label).is_some() {
            let _ = window.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sticky_labels_parse_only_positive_note_ids_and_valid_slots() {
        assert_eq!(sticky_label(7, 1), "sticky-7");
        assert_eq!(sticky_label(7, 2), "sticky-7-2");
        assert_eq!(parse_sticky_label("sticky-42"), Some((42, 1)));
        assert_eq!(parse_sticky_label("sticky-42-3"), Some((42, 3)));
        assert_eq!(parse_sticky_label("sticky-42-1"), None);
        assert_eq!(parse_sticky_label("sticky-42-0"), None);
        assert_eq!(parse_sticky_label("sticky-42-99"), None);
        assert_eq!(parse_sticky_label("sticky-42-2-3"), None);
        assert_eq!(parse_sticky_label("sticky-0"), None);
        assert_eq!(parse_sticky_label("sticky-"), None);
        assert_eq!(parse_sticky_label("sticky-4x"), None);
        assert_eq!(parse_sticky_label("sticky--4"), None);
        assert_eq!(parse_sticky_label("quick-capture"), None);
        assert_eq!(parse_sticky_label("main"), None);
    }

    #[test]
    fn window_title_trims_controls_and_falls_back() {
        assert_eq!(
            note_window_title("  Deploy checklist  "),
            "StickyDev: Deploy checklist"
        );
        assert_eq!(note_window_title("   "), "StickyDev: Untitled note");
        assert_eq!(note_window_title("line\nbreak"), "StickyDev: line break");
        let long = "a".repeat(250);
        assert_eq!(
            note_window_title(&long).chars().count(),
            "StickyDev: ".len() + MAX_TITLE_CHARS
        );
    }

    #[test]
    fn first_open_sticky_slot_picks_the_lowest_open_slot() {
        assert_eq!(first_open_sticky_slot(|slot| slot == 3), Some(3));
        assert_eq!(
            first_open_sticky_slot(|slot| slot == 2 || slot == 4),
            Some(2)
        );
        assert_eq!(first_open_sticky_slot(|_| false), None);
    }

    #[test]
    fn saved_window_states_are_clamped_to_supported_bounds() {
        let clamped = clamp_state(5, 2, Some(500_000), Some(-500_000), 10, 99_999, true);
        assert_eq!(clamped.note_id, 5);
        assert_eq!(clamped.slot, 2);
        assert_eq!(clamped.x, Some(sticky_windows::MAX_COORDINATE));
        assert_eq!(clamped.y, Some(-sticky_windows::MAX_COORDINATE));
        assert_eq!(clamped.width, sticky_windows::MIN_WIDTH);
        assert_eq!(clamped.height, sticky_windows::MAX_HEIGHT);
        assert!(clamped.pinned);

        let none = clamp_state(5, 1, None, None, 344, 424, false);
        assert_eq!(none.x, None);
        assert_eq!(none.y, None);
        assert_eq!(none.width, 344);
        assert!(!none.pinned);
    }
}
