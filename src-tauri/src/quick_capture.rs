use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::error::{AppError, AppResult};

pub const QUICK_CAPTURE_LABEL: &str = "quick-capture";
pub const QUICK_CAPTURE_RESET_EVENT: &str = "quick-capture-reset";
const QUICK_CAPTURE_TITLE: &str = "Quick capture";
const QUICK_CAPTURE_WIDTH: f64 = 420.0;
const QUICK_CAPTURE_HEIGHT: f64 = 328.0;

fn require_quick_capture(window: &WebviewWindow) -> AppResult<()> {
    if window.label() == QUICK_CAPTURE_LABEL {
        Ok(())
    } else {
        Err(AppError::Validation(
            "This window is not the quick capture window.".to_owned(),
        ))
    }
}

pub async fn show_or_create(app: &AppHandle) -> AppResult<()> {
    if let Some(existing) = app.get_webview_window(QUICK_CAPTURE_LABEL) {
        existing.show()?;
        existing.unminimize()?;
        existing.set_focus()?;
        let _ = existing.emit(QUICK_CAPTURE_RESET_EVENT, ());
        return Ok(());
    }
    WebviewWindowBuilder::new(
        app,
        QUICK_CAPTURE_LABEL,
        WebviewUrl::App("index.html".into()),
    )
    .title(QUICK_CAPTURE_TITLE)
    .inner_size(QUICK_CAPTURE_WIDTH, QUICK_CAPTURE_HEIGHT)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .shadow(false)
    .visible(false)
    .center()
    .build()?;
    Ok(())
}

pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(QUICK_CAPTURE_LABEL) {
        let _ = window.destroy();
    }
}

#[tauri::command]
pub async fn open_quick_capture(app: AppHandle) -> AppResult<()> {
    show_or_create(&app).await
}

#[tauri::command]
pub async fn quick_capture_ready(window: WebviewWindow) -> AppResult<()> {
    require_quick_capture(&window)?;
    window.show()?;
    window.unminimize()?;
    window.set_focus()?;
    Ok(())
}

#[tauri::command]
pub async fn hide_quick_capture(window: WebviewWindow) -> AppResult<()> {
    require_quick_capture(&window)?;
    window.hide()?;
    Ok(())
}
