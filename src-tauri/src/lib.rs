mod apps;
mod backup;
mod db;
mod encryption;
mod error;
mod files;
mod models;
mod quick_capture;
mod settings;
mod shell;
mod shortcuts;
mod state;
mod sticky;
mod terminal;
mod tray;
mod update;

use tauri::{Emitter, Manager, RunEvent};

use crate::error::AppError;
use crate::state::AppState;

pub(crate) async fn trigger_main_action(app: &tauri::AppHandle, action: &str) {
    if let Some(state) = app.try_state::<AppState>() {
        state.set_pending_action(action);
    }
    if sticky::show_or_create_main(app).await.is_ok() {
        let _ = app.emit_to("main", "tray-action", action);
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = quick_capture::show_or_create(&app).await;
                        });
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|error| AppError::AppData(error.to_string()))?;
            std::fs::create_dir_all(&data_dir)?;
            let db_path = data_dir.join("stickydev.db");
            let state = match db::open(&db_path) {
                Ok(conn) => AppState::new(conn, data_dir),
                Err(error) => {
                    let fallback = db::open_fallback()?;
                    AppState::broken(fallback, data_dir, error.to_string())
                }
            };
            let shortcut_enabled = state
                .settings()
                .map(|settings| settings.global_shortcut_enabled)
                .unwrap_or(false);
            app.manage(state);
            app.manage(update::UpdateState::from_app(app.handle()));
            tray::setup(app.handle())?;
            if shortcut_enabled {
                if let Err(error) = shortcuts::sync(app.handle(), true) {
                    eprintln!("StickyDev: {error}");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db::commands::bootstrap,
            db::commands::update_settings,
            db::commands::take_pending_action,
            db::commands::create_project,
            db::commands::update_project,
            db::commands::delete_project,
            db::commands::reorder_projects,
            db::commands::create_note,
            db::commands::update_note,
            db::commands::delete_note,
            db::commands::move_note,
            db::commands::reorder_notes,
            db::commands::list_trash,
            db::commands::restore_project,
            db::commands::restore_note,
            db::commands::purge_project,
            db::commands::purge_note,
            db::commands::create_todo,
            db::commands::update_todo,
            db::commands::delete_todo,
            db::commands::reorder_todos,
            db::commands::create_code_block,
            db::commands::update_code_block,
            db::commands::delete_code_block,
            db::commands::reorder_code_blocks,
            db::commands::create_command,
            db::commands::update_command,
            db::commands::delete_command,
            db::commands::reorder_commands,
            db::commands::create_command_group,
            db::commands::update_command_group,
            db::commands::delete_command_group,
            db::commands::set_command_group,
            db::commands::reorder_group_commands,
            db::commands::reorder_attachments,
            db::commands::list_command_runs,
            db::commands::create_template,
            db::commands::delete_template,
            db::commands::create_note_from_template,
            files::attachments::add_attachment_copy,
            files::attachments::add_attachment_link,
            files::attachments::delete_attachment,
            files::attachments::read_attachment_bytes,
            files::attachments::read_attachment_text,
            files::attachments::open_attachment_default,
            files::attachments::rename_attachment,
            files::attachments::update_attachment_visibility,
            files::attachments::relink_attachment,
            files::open::open_external_link,
            files::open::open_data_folder,
            backup::export_backup,
            backup::inspect_backup,
            backup::import_backup,
            backup::backup_is_encrypted,
            terminal::start_terminal,
            terminal::write_terminal,
            terminal::resize_terminal,
            terminal::terminal_is_running,
            terminal::stop_terminal,
            terminal::stop_all_terminals,
            shell::distros::list_wsl_distros,
            shell::launch::run_command_in_new_window,
            apps::list_installed_apps,
            apps::inspect_app,
            apps::run_app_command,
            sticky::open_sticky_note,
            sticky::sticky_window_info,
            sticky::sticky_ready,
            sticky::set_sticky_always_on_top,
            sticky::start_sticky_drag,
            sticky::set_sticky_window_title,
            sticky::dock_sticky_window,
            sticky::close_sticky_window,
            sticky::open_main_window,
            sticky::run_command_in_main,
            sticky::take_pending_command_runs,
            quick_capture::open_quick_capture,
            quick_capture::quick_capture_ready,
            quick_capture::hide_quick_capture,
            update::update_status,
            update::check_for_update,
            update::download_update,
            update::install_update,
            update::dismiss_update,
        ])
        .build(tauri::generate_context!())
        .expect("error while building StickyDev")
        .run(|app_handle, event| match event {
            RunEvent::ExitRequested { api, code, .. } => {
                if code.is_none() {
                    api.prevent_exit();
                }
            }
            RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::Destroyed,
                ..
            } if label == "main" => {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    terminal::stop_all_silent(&state);
                }
            }
            RunEvent::Exit => {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    terminal::stop_all_silent(&state);
                }
            }
            _ => {}
        });
}
