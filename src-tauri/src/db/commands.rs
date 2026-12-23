use std::collections::HashSet;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State, WebviewWindow};

use crate::error::{AppError, AppResult};
use crate::files::attachments::cleanup_managed_files;
use crate::models::{
    CodeBlock, Command, CommandRun, EnvVar, Note, NoteTemplate, Project, TemplateCodeBlock,
    TemplateTodo, Todo, TrashData, WorkspaceData,
};
use crate::settings::Settings;
use crate::state::AppState;
use crate::sticky;
use crate::terminal;

use super::{
    attachments as attachments_db, code_blocks, command_runs, notes, projects, shell_commands,
    templates, todos, trash,
};

const WORKSPACE_CHANGED_EVENT: &str = "workspace-changed";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceChangedEvent {
    origin: String,
    kind: &'static str,
    note_id: Option<i64>,
}

pub(crate) fn emit_workspace_changed(
    app: &AppHandle,
    window: &WebviewWindow,
    kind: &'static str,
    note_id: Option<i64>,
) {
    let _ = app.emit(
        WORKSPACE_CHANGED_EVENT,
        WorkspaceChangedEvent {
            origin: window.label().to_owned(),
            kind,
            note_id,
        },
    );
}

#[tauri::command]
pub fn bootstrap(state: State<'_, AppState>) -> AppResult<WorkspaceData> {
    if let Some(message) = state.startup_error() {
        return Err(AppError::Data(message.to_owned()));
    }
    let conn = state.conn()?;
    Ok(WorkspaceData {
        projects: projects::list(&conn)?,
        notes: notes::list(&conn)?,
        todos: todos::list(&conn)?,
        code_blocks: code_blocks::list(&conn)?,
        attachments: attachments_db::list(&conn)?,
        commands: shell_commands::list(&conn)?,
        templates: templates::list(&conn)?,
        settings: state.settings()?,
        available_shells: crate::shell::available_shells()
            .iter()
            .map(|shell| (*shell).to_owned())
            .collect(),
    })
}

#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: Settings,
) -> AppResult<Settings> {
    let previous = state.settings()?;
    let next = settings.validate()?;
    let shortcut_changed = previous.global_shortcut_enabled != next.global_shortcut_enabled;
    let saved = state.save_settings(next)?;
    if shortcut_changed {
        if let Err(error) = crate::shortcuts::sync(&app, saved.global_shortcut_enabled) {
            let _ = state.save_settings(previous);
            return Err(error);
        }
    }
    Ok(saved)
}

#[tauri::command]
pub fn take_pending_action(state: State<'_, AppState>) -> Option<String> {
    state.take_pending_action()
}

#[tauri::command]
pub fn create_project(
    state: State<'_, AppState>,
    name: String,
    color: String,
) -> AppResult<Project> {
    let conn = state.conn()?;
    projects::create(&conn, &name, &color)
}

#[tauri::command]
pub fn update_project(
    state: State<'_, AppState>,
    id: i64,
    name: Option<String>,
    color: Option<String>,
) -> AppResult<Project> {
    let conn = state.conn()?;
    projects::update(&conn, id, name.as_deref(), color.as_deref())
}

#[tauri::command]
pub fn reorder_projects(state: State<'_, AppState>, ordered_ids: Vec<i64>) -> AppResult<()> {
    let mut conn = state.conn()?;
    projects::reorder(&mut conn, &ordered_ids)
}

#[tauri::command]
pub fn delete_project(app: AppHandle, state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let note_ids = {
        let mut conn = state.conn()?;
        let note_ids: HashSet<i64> = notes::list(&conn)?
            .into_iter()
            .filter(|note| note.project_id == id)
            .map(|note| note.id)
            .collect();
        projects::soft_delete(&mut conn, id)?;
        note_ids
    };
    terminal::stop_for_notes(&app, &state, &note_ids);
    sticky::close_for_notes(&app, &note_ids);
    Ok(())
}

#[tauri::command]
pub fn create_note(state: State<'_, AppState>, project_id: i64) -> AppResult<Note> {
    let conn = state.conn()?;
    notes::create(&conn, project_id)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn update_note(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    title: Option<String>,
    color: Option<String>,
    pinned: Option<bool>,
    trusted_for_commands: Option<bool>,
    archived: Option<bool>,
    body_html: Option<String>,
) -> AppResult<Note> {
    let note = {
        let conn = state.conn()?;
        notes::update(
            &conn,
            id,
            notes::NoteUpdate {
                title: title.as_deref(),
                color: color.as_deref(),
                pinned,
                trusted_for_commands,
                archived,
                body_html: body_html.as_deref(),
            },
        )?
    };
    emit_workspace_changed(&app, &window, "note", Some(id));
    Ok(note)
}

#[tauri::command]
pub fn move_note(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    project_id: i64,
) -> AppResult<Note> {
    let note = {
        let mut conn = state.conn()?;
        notes::move_to_project(&mut conn, id, project_id)?
    };
    emit_workspace_changed(&app, &window, "note", Some(id));
    Ok(note)
}

#[tauri::command]
pub fn delete_note(app: AppHandle, state: State<'_, AppState>, id: i64) -> AppResult<()> {
    {
        let conn = state.conn()?;
        notes::soft_delete(&conn, id)?;
    }
    let note_ids = HashSet::from([id]);
    terminal::stop_for_notes(&app, &state, &note_ids);
    sticky::close_for_notes(&app, &note_ids);
    Ok(())
}

#[tauri::command]
pub fn list_trash(state: State<'_, AppState>) -> AppResult<TrashData> {
    if let Some(message) = state.startup_error() {
        return Err(AppError::Data(message.to_owned()));
    }
    let conn = state.conn()?;
    trash::list(&conn)
}

#[tauri::command]
pub fn restore_project(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    if let Some(message) = state.startup_error() {
        return Err(AppError::Data(message.to_owned()));
    }
    let mut conn = state.conn()?;
    trash::restore_project(&mut conn, id)
}

#[tauri::command]
pub fn restore_note(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    if let Some(message) = state.startup_error() {
        return Err(AppError::Data(message.to_owned()));
    }
    let conn = state.conn()?;
    trash::restore_note(&conn, id)
}

#[tauri::command]
pub fn purge_note(app: AppHandle, state: State<'_, AppState>, id: i64) -> AppResult<()> {
    if let Some(message) = state.startup_error() {
        return Err(AppError::Data(message.to_owned()));
    }
    let stored_paths = {
        let conn = state.conn()?;
        let paths = attachments_db::stored_paths_for_note(&conn, id)?;
        trash::purge_note(&conn, id)?;
        paths
    };
    let note_ids = HashSet::from([id]);
    terminal::stop_for_notes(&app, &state, &note_ids);
    sticky::close_for_notes(&app, &note_ids);
    cleanup_managed_files(&state.attachments_dir(), &stored_paths);
    Ok(())
}

#[tauri::command]
pub fn purge_project(app: AppHandle, state: State<'_, AppState>, id: i64) -> AppResult<()> {
    if let Some(message) = state.startup_error() {
        return Err(AppError::Data(message.to_owned()));
    }
    let (stored_paths, note_ids) = {
        let conn = state.conn()?;
        let note_ids: HashSet<i64> = notes::list_all(&conn)?
            .into_iter()
            .filter(|note| note.project_id == id)
            .map(|note| note.id)
            .collect();
        let paths = attachments_db::stored_paths_for_project(&conn, id)?;
        trash::purge_project(&conn, id)?;
        (paths, note_ids)
    };
    terminal::stop_for_notes(&app, &state, &note_ids);
    sticky::close_for_notes(&app, &note_ids);
    cleanup_managed_files(&state.attachments_dir(), &stored_paths);
    Ok(())
}

#[tauri::command]
pub fn reorder_notes(
    state: State<'_, AppState>,
    project_id: i64,
    ordered_ids: Vec<i64>,
) -> AppResult<()> {
    let mut conn = state.conn()?;
    notes::reorder(&mut conn, project_id, &ordered_ids)
}

#[tauri::command]
pub fn create_todo(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    note_id: i64,
    title: String,
    body_markdown: String,
) -> AppResult<Todo> {
    let todo = {
        let conn = state.conn()?;
        todos::create(&conn, note_id, &title, &body_markdown)?
    };
    emit_workspace_changed(&app, &window, "todos", Some(note_id));
    Ok(todo)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn update_todo(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    title: Option<String>,
    body_markdown: Option<String>,
    status: Option<String>,
    show_on_sticky: Option<bool>,
) -> AppResult<Todo> {
    let todo = {
        let conn = state.conn()?;
        todos::update(
            &conn,
            id,
            title.as_deref(),
            body_markdown.as_deref(),
            status.as_deref(),
            show_on_sticky,
        )?
    };
    emit_workspace_changed(&app, &window, "todos", Some(todo.note_id));
    Ok(todo)
}

#[tauri::command]
pub fn delete_todo(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
) -> AppResult<()> {
    let note_id = {
        let conn = state.conn()?;
        let note_id = todos::get(&conn, id)?.note_id;
        todos::delete(&conn, id)?;
        note_id
    };
    emit_workspace_changed(&app, &window, "todos", Some(note_id));
    Ok(())
}

#[tauri::command]
pub fn reorder_todos(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    note_id: i64,
    ordered_ids: Vec<i64>,
) -> AppResult<()> {
    {
        let mut conn = state.conn()?;
        todos::reorder(&mut conn, note_id, &ordered_ids)?;
    }
    emit_workspace_changed(&app, &window, "todos", Some(note_id));
    Ok(())
}

#[tauri::command]
pub fn create_code_block(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    note_id: i64,
    title: String,
    language: String,
    code: String,
) -> AppResult<CodeBlock> {
    let block = {
        let conn = state.conn()?;
        code_blocks::create(&conn, note_id, &title, &language, &code)?
    };
    emit_workspace_changed(&app, &window, "code", Some(note_id));
    Ok(block)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn update_code_block(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    title: Option<String>,
    language: Option<String>,
    code: Option<String>,
    show_on_sticky: Option<bool>,
) -> AppResult<CodeBlock> {
    let block = {
        let conn = state.conn()?;
        code_blocks::update(
            &conn,
            id,
            title.as_deref(),
            language.as_deref(),
            code.as_deref(),
            show_on_sticky,
        )?
    };
    emit_workspace_changed(&app, &window, "code", Some(block.note_id));
    Ok(block)
}

#[tauri::command]
pub fn delete_code_block(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
) -> AppResult<()> {
    let note_id = {
        let conn = state.conn()?;
        let note_id = code_blocks::get(&conn, id)?.note_id;
        code_blocks::delete(&conn, id)?;
        note_id
    };
    emit_workspace_changed(&app, &window, "code", Some(note_id));
    Ok(())
}

#[tauri::command]
pub fn reorder_code_blocks(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    note_id: i64,
    ordered_ids: Vec<i64>,
) -> AppResult<()> {
    {
        let mut conn = state.conn()?;
        code_blocks::reorder(&mut conn, note_id, &ordered_ids)?;
    }
    emit_workspace_changed(&app, &window, "code", Some(note_id));
    Ok(())
}

#[tauri::command]
pub fn reorder_commands(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    note_id: i64,
    ordered_ids: Vec<i64>,
) -> AppResult<()> {
    {
        let mut conn = state.conn()?;
        shell_commands::reorder(&mut conn, note_id, &ordered_ids)?;
    }
    emit_workspace_changed(&app, &window, "commands", Some(note_id));
    Ok(())
}

#[tauri::command]
pub fn reorder_attachments(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    note_id: i64,
    ordered_ids: Vec<i64>,
) -> AppResult<()> {
    {
        let mut conn = state.conn()?;
        attachments_db::reorder(&mut conn, note_id, &ordered_ids)?;
    }
    emit_workspace_changed(&app, &window, "attachments", Some(note_id));
    Ok(())
}

#[tauri::command]
pub fn create_template(
    state: State<'_, AppState>,
    name: String,
    title: String,
    body_html: String,
    todos: Vec<TemplateTodo>,
    code_blocks: Vec<TemplateCodeBlock>,
) -> AppResult<NoteTemplate> {
    let conn = state.conn()?;
    templates::create(&conn, &name, &title, &body_html, &todos, &code_blocks)
}

#[tauri::command]
pub fn delete_template(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    let conn = state.conn()?;
    templates::delete(&conn, id)
}

#[tauri::command]
pub fn create_note_from_template(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    project_id: i64,
    template_id: i64,
) -> AppResult<Note> {
    let note = {
        let mut conn = state.conn()?;
        templates::instantiate(&mut conn, project_id, template_id)?
    };
    emit_workspace_changed(&app, &window, "note", Some(note.id));
    Ok(note)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn create_command(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    note_id: i64,
    title: String,
    shell: String,
    wsl_distro: String,
    cwd: String,
    command_text: String,
    env_vars: Vec<EnvVar>,
) -> AppResult<Command> {
    let command = {
        let conn = state.conn()?;
        shell_commands::create(
            &conn,
            note_id,
            &title,
            &shell,
            &wsl_distro,
            &cwd,
            &command_text,
            &env_vars,
        )?
    };
    emit_workspace_changed(&app, &window, "commands", Some(note_id));
    Ok(command)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn update_command(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    title: Option<String>,
    shell: Option<String>,
    wsl_distro: Option<String>,
    cwd: Option<String>,
    command_text: Option<String>,
    env_vars: Option<Vec<EnvVar>>,
    show_on_sticky: Option<bool>,
) -> AppResult<Command> {
    let command = {
        let conn = state.conn()?;
        shell_commands::update(
            &conn,
            id,
            title.as_deref(),
            shell.as_deref(),
            wsl_distro.as_deref(),
            cwd.as_deref(),
            command_text.as_deref(),
            env_vars.as_deref(),
            show_on_sticky,
        )?
    };
    emit_workspace_changed(&app, &window, "commands", Some(command.note_id));
    Ok(command)
}

#[tauri::command]
pub fn list_command_runs(state: State<'_, AppState>, note_id: i64) -> AppResult<Vec<CommandRun>> {
    let conn = state.conn()?;
    command_runs::list_for_note(&conn, note_id)
}

#[tauri::command]
pub fn delete_command(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
) -> AppResult<()> {
    let note_id = {
        let conn = state.conn()?;
        let note_id = shell_commands::get(&conn, id)?.note_id;
        shell_commands::delete(&conn, id)?;
        note_id
    };
    terminal::stop_for_command(&app, &state, id);
    emit_workspace_changed(&app, &window, "commands", Some(note_id));
    Ok(())
}
