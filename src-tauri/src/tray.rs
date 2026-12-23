use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

struct TrayState(#[allow(dead_code)] TrayIcon);

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let new_note = MenuItem::with_id(app, "tray-new-note", "New note", true, None::<&str>)?;
    let quick_capture = MenuItem::with_id(
        app,
        "tray-quick-capture",
        "Quick capture",
        true,
        None::<&str>,
    )?;
    let open = MenuItem::with_id(app, "tray-open", "Open StickyDev", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "tray-quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&new_note, &quick_capture, &open, &separator, &quit])?;

    let mut builder = TrayIconBuilder::new()
        .tooltip("StickyDev")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-new-note" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    crate::trigger_main_action(&app, "new-note").await;
                });
            }
            "tray-quick-capture" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = crate::quick_capture::show_or_create(&app).await;
                });
            }
            "tray-open" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = crate::sticky::show_or_create_main(&app).await;
                });
            }
            "tray-quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle().clone();
                tauri::async_runtime::spawn(async move {
                    let _ = crate::sticky::show_or_create_main(&app).await;
                });
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let tray = builder.build(app)?;
    app.manage(TrayState(tray));
    Ok(())
}
