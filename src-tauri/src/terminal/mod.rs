use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
#[cfg(windows)]
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use base64::Engine as _;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtyPair, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::db::{command_runs, shell_commands};
use crate::error::{AppError, AppResult};
use crate::shell::{self, CommandSpec};
use crate::state::AppState;

const OUTPUT_EVENT: &str = "terminal-output";
const EXIT_EVENT: &str = "terminal-exit";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalOutputEvent {
    session_id: String,
    data_base64: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalExitEvent {
    session_id: String,
    exit_code: Option<i32>,
    stopped: bool,
}

struct TerminalSession {
    command_id: i64,
    note_id: i64,
    run_id: i64,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    pid: Option<u32>,
    exit_emitted: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct TerminalManager {
    sessions: Arc<Mutex<HashMap<String, TerminalSession>>>,
}

impl TerminalManager {
    fn lock(&self) -> AppResult<MutexGuard<'_, HashMap<String, TerminalSession>>> {
        self.sessions
            .lock()
            .map_err(|_| AppError::Terminal("Terminal state lock failed.".to_owned()))
    }

    fn sessions_handle(&self) -> Arc<Mutex<HashMap<String, TerminalSession>>> {
        Arc::clone(&self.sessions)
    }

    fn is_running(&self, session_id: &str) -> AppResult<bool> {
        Ok(self.lock()?.contains_key(session_id))
    }
}

fn validate_session_id(session_id: &str) -> AppResult<String> {
    let trimmed = session_id.trim();
    let valid = !trimmed.is_empty()
        && trimmed.len() <= 80
        && trimmed
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_');
    if valid {
        Ok(trimmed.to_owned())
    } else {
        Err(AppError::Validation(
            "Invalid terminal session id.".to_owned(),
        ))
    }
}

fn shell_label(shell: &str) -> &str {
    crate::shell::shell_label(shell)
}

fn kill_process(pid: Option<u32>, killer: &mut Box<dyn ChildKiller + Send + Sync>) {
    #[cfg(windows)]
    {
        if let Some(pid) = pid {
            let killed = std::process::Command::new("taskkill.exe")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map(|status| status.success())
                .unwrap_or(false);
            if killed {
                return;
            }
        }
    }
    #[cfg(unix)]
    {
        if let Some(pid) = pid {
            if pid > 0 && pid <= i32::MAX as u32 {
                // portable-pty starts the child in a new session, so its pid is also the
                // process group id and a negative pid signals the whole group.
                let killed = unsafe { libc::kill(-(pid as i32), libc::SIGKILL) == 0 };
                if killed {
                    return;
                }
            }
        }
    }
    let _ = killer.kill();
}

#[tauri::command]
pub fn start_terminal(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    command_id: i64,
    cols: u16,
    rows: u16,
) -> AppResult<()> {
    let session_id = validate_session_id(&session_id)?;
    let command = {
        let conn = state.conn()?;
        shell_commands::get(&conn, command_id)?
    };
    if command.kind == "app" {
        return Err(AppError::Validation(
            "Application commands cannot run in a terminal tab.".to_owned(),
        ));
    }
    let spec = CommandSpec {
        shell: command.shell.clone(),
        wsl_distro: command.wsl_distro.clone(),
        cwd: command.cwd.clone(),
        command_text: command.command_text.clone(),
        env_vars: command.env_vars.clone(),
    };
    shell::ensure_available(&spec.shell)?;
    let invocation = shell::build_invocation(&spec)?;
    shell::validate_working_dir(&spec)?;

    if state.terminals().lock()?.contains_key(&session_id) {
        return Err(AppError::Validation(
            "Terminal tab already exists.".to_owned(),
        ));
    }

    let size = PtySize {
        rows: rows.clamp(1, 200),
        cols: cols.clamp(2, 500),
        pixel_width: 0,
        pixel_height: 0,
    };
    let pair = native_pty_system()
        .openpty(size)
        .map_err(|error| AppError::Terminal(format!("Could not open a terminal: {error}")))?;
    let PtyPair { slave, master } = pair;

    let mut builder = CommandBuilder::new(&invocation.program);
    builder.args(&invocation.args);
    for (key, value) in &invocation.env {
        builder.env(key, value);
    }
    builder.cwd(&invocation.cwd);

    let mut child = slave.spawn_command(builder).map_err(|error| {
        AppError::Terminal(format!(
            "Could not start {}: {error}",
            shell_label(&spec.shell)
        ))
    })?;
    drop(slave);

    let pid = child.process_id();
    let mut killer = child.clone_killer();
    let reader = match master.try_clone_reader() {
        Ok(reader) => reader,
        Err(error) => {
            kill_process(pid, &mut killer);
            return Err(AppError::Terminal(format!(
                "Could not read terminal output: {error}"
            )));
        }
    };
    let writer = match master.take_writer() {
        Ok(writer) => writer,
        Err(error) => {
            kill_process(pid, &mut killer);
            return Err(AppError::Terminal(format!(
                "Could not open terminal input: {error}"
            )));
        }
    };
    let run = match state
        .conn()
        .and_then(|conn| command_runs::start(&conn, &command, "tab"))
    {
        Ok(run) => run,
        Err(error) => {
            kill_process(pid, &mut killer);
            return Err(error);
        }
    };

    let exit_emitted = Arc::new(AtomicBool::new(false));
    let session = TerminalSession {
        command_id,
        note_id: command.note_id,
        run_id: run.id,
        master,
        writer,
        killer,
        pid,
        exit_emitted: Arc::clone(&exit_emitted),
    };
    {
        let mut sessions = state.terminals().lock()?;
        if sessions.contains_key(&session_id) {
            drop(sessions);
            let mut session = session;
            kill_process(session.pid, &mut session.killer);
            if let Ok(conn) = state.conn() {
                let _ = command_runs::finish(&conn, session.run_id, "stopped", None);
            }
            return Err(AppError::Validation(
                "Terminal tab already exists.".to_owned(),
            ));
        }
        sessions.insert(session_id.clone(), session);
    }

    let sessions_handle = state.terminals().sessions_handle();
    let reader_app = app.clone();
    let waiter_app = app.clone();
    let reader_session_id = session_id.clone();
    let waiter_session_id = session_id.clone();
    let reader_flag = Arc::clone(&exit_emitted);
    let waiter_flag = Arc::clone(&exit_emitted);
    let exit_code_slot: Arc<Mutex<Option<Option<i32>>>> = Arc::new(Mutex::new(None));
    let waiter_exit_code = Arc::clone(&exit_code_slot);
    let waiter_sessions = Arc::clone(&sessions_handle);
    let waiter_run_id = run.id;

    // ConPTY keeps the output pipe open until the pseudoconsole is dropped, so waiting for
    // reader EOF would never notice a finished command. The waiter removes the session as soon
    // as the child exits; dropping the master closes the pseudoconsole and unblocks the reader.
    std::thread::spawn(move || {
        let exit_code = child.wait().ok().map(|status| status.exit_code() as i32);
        if waiter_flag.load(Ordering::SeqCst) {
            return;
        }
        if let Ok(mut slot) = waiter_exit_code.lock() {
            *slot = Some(exit_code);
        }
        let status = if exit_code == Some(0) {
            "completed"
        } else {
            "failed"
        };
        if let Ok(conn) = waiter_app.state::<AppState>().conn() {
            let _ = command_runs::finish(&conn, waiter_run_id, status, exit_code);
        }
        let removed = waiter_sessions
            .lock()
            .ok()
            .and_then(|mut sessions| sessions.remove(&waiter_session_id));
        drop(removed);
    });

    std::thread::spawn(move || {
        let mut reader = reader;
        let mut buffer = [0u8; 8192];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(count) => {
                    let event = TerminalOutputEvent {
                        session_id: reader_session_id.clone(),
                        data_base64: base64::engine::general_purpose::STANDARD
                            .encode(&buffer[..count]),
                    };
                    let _ = reader_app.emit(OUTPUT_EVENT, event);
                }
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        if !reader_flag.swap(true, Ordering::SeqCst) {
            let exit_code = exit_code_slot.lock().ok().and_then(|slot| *slot).flatten();
            if let Ok(mut sessions) = sessions_handle.lock() {
                sessions.remove(&reader_session_id);
            }
            let _ = reader_app.emit(
                EXIT_EVENT,
                TerminalExitEvent {
                    session_id: reader_session_id,
                    exit_code,
                    stopped: false,
                },
            );
        }
    });

    Ok(())
}

#[tauri::command]
pub fn write_terminal(
    state: State<'_, AppState>,
    session_id: String,
    data: String,
) -> AppResult<()> {
    let mut sessions = state.terminals().lock()?;
    let session = sessions
        .get_mut(&session_id)
        .ok_or_else(|| AppError::Terminal("This terminal tab is no longer running.".to_owned()))?;
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|error| AppError::Terminal(format!("Could not write to terminal: {error}")))?;
    let _ = session.writer.flush();
    Ok(())
}

#[tauri::command]
pub fn resize_terminal(
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> AppResult<()> {
    let sessions = state.terminals().lock()?;
    let session = sessions
        .get(&session_id)
        .ok_or_else(|| AppError::Terminal("This terminal tab is no longer running.".to_owned()))?;
    session
        .master
        .resize(PtySize {
            rows: rows.clamp(1, 200),
            cols: cols.clamp(2, 500),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|error| AppError::Terminal(format!("Could not resize terminal: {error}")))?;
    Ok(())
}

#[tauri::command]
pub fn terminal_is_running(state: State<'_, AppState>, session_id: String) -> AppResult<bool> {
    let session_id = validate_session_id(&session_id)?;
    state.terminals().is_running(&session_id)
}

#[tauri::command]
pub fn stop_terminal(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
) -> AppResult<()> {
    let session = state.terminals().lock()?.remove(&session_id);
    if let Some(mut session) = session {
        session.exit_emitted.store(true, Ordering::SeqCst);
        kill_process(session.pid, &mut session.killer);
        if let Ok(conn) = state.conn() {
            let _ = command_runs::finish(&conn, session.run_id, "stopped", None);
        }
        let _ = app.emit(
            EXIT_EVENT,
            TerminalExitEvent {
                session_id,
                exit_code: None,
                stopped: true,
            },
        );
    }
    Ok(())
}

#[tauri::command]
pub fn stop_all_terminals(state: State<'_, AppState>) -> AppResult<()> {
    stop_all_silent(&state);
    Ok(())
}

pub fn stop_for_command(app: &AppHandle, state: &AppState, command_id: i64) {
    stop_matching(app, state, |session| session.command_id == command_id);
}

pub fn stop_for_notes(app: &AppHandle, state: &AppState, note_ids: &HashSet<i64>) {
    if note_ids.is_empty() {
        return;
    }
    stop_matching(app, state, |session| note_ids.contains(&session.note_id));
}

pub fn stop_all_silent(state: &AppState) {
    let removed = match state.terminals().lock() {
        Ok(mut sessions) => sessions
            .drain()
            .map(|(_, session)| session)
            .collect::<Vec<_>>(),
        Err(_) => return,
    };
    for mut session in removed {
        session.exit_emitted.store(true, Ordering::SeqCst);
        kill_process(session.pid, &mut session.killer);
        if let Ok(conn) = state.conn() {
            let _ = command_runs::finish(&conn, session.run_id, "stopped", None);
        }
    }
}

fn stop_matching<F>(app: &AppHandle, state: &AppState, matches: F)
where
    F: Fn(&TerminalSession) -> bool,
{
    let removed = {
        let mut sessions = match state.terminals().lock() {
            Ok(guard) => guard,
            Err(_) => return,
        };
        let ids: Vec<String> = sessions
            .iter()
            .filter(|(_, session)| matches(session))
            .map(|(id, _)| id.clone())
            .collect();
        ids.into_iter()
            .filter_map(|id| sessions.remove(&id).map(|session| (id, session)))
            .collect::<Vec<_>>()
    };
    for (id, mut session) in removed {
        session.exit_emitted.store(true, Ordering::SeqCst);
        kill_process(session.pid, &mut session.killer);
        if let Ok(conn) = state.conn() {
            let _ = command_runs::finish(&conn, session.run_id, "stopped", None);
        }
        let _ = app.emit(
            EXIT_EVENT,
            TerminalExitEvent {
                session_id: id,
                exit_code: None,
                stopped: true,
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_manager_reports_missing_sessions_as_not_running() {
        let manager = TerminalManager::default();
        assert!(!manager.is_running("sess-missing").expect("running state"));
    }

    #[test]
    fn session_id_validation_rejects_path_like_values() {
        assert!(validate_session_id("sess-123_ok").is_ok());
        assert!(validate_session_id("../sess").is_err());
        assert!(validate_session_id("").is_err());
    }
}
