use std::path::Path;
use std::process::{Command, Stdio};

#[cfg(windows)]
use base64::Engine as _;
use serde::Serialize;
use tauri::State;

use crate::db::{command_runs, shell_commands};
use crate::error::{AppError, AppResult};
use crate::shell::{self, CommandSpec, ShellInvocation};

#[cfg(windows)]
use crate::shell::CMD_COMMAND_ENV;
use crate::state::AppState;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const WINDOW_TITLE_PREFIX: &str = "StickyDev: ";
const MAX_TITLE_SUMMARY_CHARS: usize = 40;
const MAX_WINDOW_TITLE_CHARS: usize = 80;

#[cfg(windows)]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewWindowPlan {
    pub encoded_script: String,
    pub title: String,
    pub local_cwd: Option<String>,
    pub wt_args: Vec<String>,
    pub console_args: Vec<String>,
}

#[cfg(any(unix, test))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnixWindowPlan {
    pub title: String,
    pub script_file_name: String,
    pub script: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NewWindowResult {
    pub launcher: String,
}

#[tauri::command]
pub async fn run_command_in_new_window(
    state: State<'_, AppState>,
    command_id: i64,
) -> AppResult<NewWindowResult> {
    let command = {
        let conn = state.conn()?;
        shell_commands::get(&conn, command_id)?
    };
    if command.kind == "app" {
        return Err(AppError::Validation(
            "Application commands cannot run in a shell window.".to_owned(),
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
    let run_id = {
        let conn = state.conn()?;
        command_runs::start(&conn, &command, "new-window")?.id
    };
    match open_new_window(&spec, &invocation, Some(&command.title)).await {
        Ok(result) => {
            if let Ok(conn) = state.conn() {
                let _ = command_runs::mark_launched(&conn, run_id);
            }
            Ok(result)
        }
        Err(error) => {
            if let Ok(conn) = state.conn() {
                let _ = command_runs::finish(&conn, run_id, "failed", None);
            }
            Err(error)
        }
    }
}

async fn open_new_window(
    spec: &CommandSpec,
    invocation: &ShellInvocation,
    custom_title: Option<&str>,
) -> AppResult<NewWindowResult> {
    #[cfg(not(windows))]
    {
        let plan = plan_unix_new_window(spec, invocation, custom_title)?;
        let outcome = tauri::async_runtime::spawn_blocking(move || launch_unix(&plan)).await;
        match outcome {
            Ok(result) => result,
            Err(error) => Err(AppError::Terminal(format!(
                "Could not open a new window: {error}"
            ))),
        }
    }

    #[cfg(windows)]
    {
        let plan = plan_new_window_with_title(spec, invocation, custom_title)?;
        let outcome = tauri::async_runtime::spawn_blocking(move || launch_plan(&plan)).await;
        match outcome {
            Ok(result) => result,
            Err(error) => Err(AppError::Terminal(format!(
                "Could not open a new window: {error}"
            ))),
        }
    }
}

#[cfg(windows)]
fn launch_plan(plan: &NewWindowPlan) -> AppResult<NewWindowResult> {
    let wt_launched = {
        let mut command = Command::new("wt.exe");
        command
            .args(&plan.wt_args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW);
        matches!(command.status(), Ok(status) if status.success())
    };
    if wt_launched {
        return Ok(NewWindowResult {
            launcher: "windows-terminal".to_owned(),
        });
    }

    let mut fallback = Command::new("cmd.exe");
    fallback
        .args(&plan.console_args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);
    if let Some(cwd) = &plan.local_cwd {
        fallback.current_dir(cwd);
    }
    fallback
        .spawn()
        .map_err(|error| AppError::Terminal(format!("Could not open a new window: {error}")))?;
    Ok(NewWindowResult {
        launcher: "console".to_owned(),
    })
}

#[cfg(any(unix, test))]
fn unix_script_extension() -> &'static str {
    if cfg!(target_os = "macos") {
        "command"
    } else {
        "sh"
    }
}

#[cfg(any(unix, test))]
fn plan_unix_new_window(
    spec: &CommandSpec,
    invocation: &ShellInvocation,
    custom_title: Option<&str>,
) -> AppResult<UnixWindowPlan> {
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_SCRIPT: AtomicU64 = AtomicU64::new(0);
    let sequence = NEXT_SCRIPT.fetch_add(1, Ordering::Relaxed);
    let title = window_title(spec, custom_title);
    let script = unix_window_script(invocation);
    let script_file_name = format!(
        "stickydev-command-{}-{sequence}.{}",
        std::process::id(),
        unix_script_extension()
    );
    Ok(UnixWindowPlan {
        title,
        script_file_name,
        script,
    })
}

#[cfg(any(unix, test))]
pub fn unix_window_script(invocation: &ShellInvocation) -> String {
    let mut script = String::from("#!/bin/sh\n");
    for (key, value) in &invocation.env {
        script.push_str(&format!("export {key}={}\n", unix_single_quote(value)));
    }
    script.push_str(&format!(
        "cd {} || exit 1\n",
        unix_single_quote(&invocation.cwd)
    ));
    let mut exec_line = format!("exec {}", unix_single_quote(&invocation.program));
    for arg in &invocation.args {
        exec_line.push(' ');
        exec_line.push_str(&unix_single_quote(arg));
    }
    script.push_str(&exec_line);
    script.push('\n');
    script
}

#[cfg(any(unix, test))]
pub fn unix_single_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

#[cfg(any(all(unix, not(target_os = "macos")), test))]
fn clean_terminal_program(custom_terminal: Option<&str>) -> Option<&str> {
    let program = custom_terminal?.trim();
    if program.is_empty()
        || program
            .chars()
            .any(|ch| ch.is_whitespace() || ch.is_control())
    {
        return None;
    }
    Some(program)
}

#[cfg(any(all(unix, not(target_os = "macos")), test))]
pub fn linux_launcher_candidates(
    title: &str,
    script_path: &str,
    custom_terminal: Option<&str>,
) -> Vec<(String, Vec<String>)> {
    let mut candidates: Vec<(String, Vec<String>)> = Vec::new();
    if let Some(program) = clean_terminal_program(custom_terminal) {
        candidates.push((
            program.to_owned(),
            vec!["-e".to_owned(), script_path.to_owned()],
        ));
    }
    candidates.push((
        "gnome-terminal".to_owned(),
        vec![
            "--title".to_owned(),
            title.to_owned(),
            "--".to_owned(),
            script_path.to_owned(),
        ],
    ));
    candidates.push((
        "konsole".to_owned(),
        vec![
            "--title".to_owned(),
            title.to_owned(),
            "-e".to_owned(),
            script_path.to_owned(),
        ],
    ));
    candidates.push((
        "xfce4-terminal".to_owned(),
        vec![
            "--title".to_owned(),
            title.to_owned(),
            "-x".to_owned(),
            script_path.to_owned(),
        ],
    ));
    candidates.push((
        "alacritty".to_owned(),
        vec![
            "--title".to_owned(),
            title.to_owned(),
            "-e".to_owned(),
            script_path.to_owned(),
        ],
    ));
    candidates.push((
        "kitty".to_owned(),
        vec![
            "--title".to_owned(),
            title.to_owned(),
            script_path.to_owned(),
        ],
    ));
    candidates.push((
        "wezterm".to_owned(),
        vec!["start".to_owned(), "--".to_owned(), script_path.to_owned()],
    ));
    candidates.push((
        "xterm".to_owned(),
        vec![
            "-T".to_owned(),
            title.to_owned(),
            "-e".to_owned(),
            script_path.to_owned(),
        ],
    ));
    candidates
}

#[cfg(any(target_os = "macos", test))]
pub fn macos_launcher_args(script_path: &str) -> (String, Vec<String>) {
    (
        "open".to_owned(),
        vec![
            "-a".to_owned(),
            "Terminal".to_owned(),
            script_path.to_owned(),
        ],
    )
}

#[cfg(not(windows))]
fn launch_unix(plan: &UnixWindowPlan) -> AppResult<NewWindowResult> {
    use std::fs;
    use std::io::Write;
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};

    let dir = std::env::temp_dir().join(format!("stickydev-window-{}", std::process::id()));
    let mut builder = fs::DirBuilder::new();
    builder.mode(0o700);
    match builder.create(&dir) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).map_err(|error| {
                AppError::Terminal(format!("Could not prepare the new window folder: {error}"))
            })?;
        }
        Err(error) => {
            return Err(AppError::Terminal(format!(
                "Could not prepare the new window folder: {error}"
            )));
        }
    }
    let script_path = dir.join(&plan.script_file_name);
    {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o700)
            .open(&script_path)
            .map_err(|error| {
                AppError::Terminal(format!("Could not write the new window script: {error}"))
            })?;
        file.write_all(plan.script.as_bytes()).map_err(|error| {
            AppError::Terminal(format!("Could not write the new window script: {error}"))
        })?;
        file.sync_all().map_err(|error| {
            AppError::Terminal(format!("Could not write the new window script: {error}"))
        })?;
    }
    let script_arg = script_path.to_string_lossy().into_owned();

    #[cfg(target_os = "macos")]
    let candidates = vec![macos_launcher_args(&script_arg)];

    #[cfg(not(target_os = "macos"))]
    let candidates = linux_launcher_candidates(
        &plan.title,
        &script_arg,
        std::env::var("TERMINAL").ok().as_deref(),
    );

    for (program, args) in candidates {
        if !program_in_path(&program) {
            continue;
        }
        let spawned = Command::new(&program)
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        if spawned.is_ok() {
            return Ok(NewWindowResult { launcher: program });
        }
    }
    Err(AppError::Terminal(
        "No supported terminal emulator was found. Set the TERMINAL environment variable or install gnome-terminal, konsole, xfce4-terminal, alacritty, kitty, wezterm, or xterm.".to_owned(),
    ))
}

#[cfg(not(windows))]
fn program_in_path(program: &str) -> bool {
    if program.contains('/') {
        return is_executable_file(Path::new(program));
    }
    std::env::var_os("PATH").is_some_and(|paths| {
        std::env::split_paths(&paths).any(|dir| is_executable_file(&dir.join(program)))
    })
}

#[cfg(not(windows))]
fn is_executable_file(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;

    std::fs::metadata(path)
        .map(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

#[cfg(all(windows, test))]
pub fn plan_new_window(
    spec: &CommandSpec,
    invocation: &ShellInvocation,
) -> AppResult<NewWindowPlan> {
    plan_new_window_with_title(spec, invocation, None)
}

#[cfg(windows)]
fn plan_new_window_with_title(
    spec: &CommandSpec,
    invocation: &ShellInvocation,
    custom_title: Option<&str>,
) -> AppResult<NewWindowPlan> {
    let script = target_script(spec, invocation)?;
    let encoded_script = encode_powershell_command(&script);
    let title = window_title(spec, custom_title);
    let local_cwd = Path::new(&invocation.cwd)
        .is_dir()
        .then(|| invocation.cwd.clone());
    let wt_args = windows_terminal_args(&title, local_cwd.as_deref(), &encoded_script);
    let console_args = console_launch_args(&encoded_script);
    Ok(NewWindowPlan {
        encoded_script,
        title,
        local_cwd,
        wt_args,
        console_args,
    })
}

#[cfg(windows)]
fn target_script(spec: &CommandSpec, invocation: &ShellInvocation) -> AppResult<String> {
    match spec.shell.trim() {
        "powershell" => Ok(format!(
            "{}{}",
            ps_env_assignments(&invocation.env, None),
            spec.command_text.trim()
        )),
        "cmd" => {
            let command_text = invocation
                .env
                .iter()
                .find(|(key, _)| key == CMD_COMMAND_ENV)
                .map(|(_, value)| value.clone())
                .or_else(|| invocation.args.last().cloned())
                .ok_or_else(|| AppError::Validation("Command cannot be empty.".to_owned()))?;
            let assignments = ps_env_assignments(&invocation.env, Some(CMD_COMMAND_ENV));
            Ok(cmd_launcher_script(&command_text, &assignments))
        }
        "wsl" => {
            let raw_args = invocation
                .args
                .iter()
                .map(|arg| msvc_quote_arg(arg))
                .collect::<Vec<_>>()
                .join(" ");
            let assignments = ps_env_assignments(&invocation.env, None);
            Ok(wsl_launcher_script(&raw_args, &assignments))
        }
        other => Err(AppError::Validation(format!("Unsupported shell: {other}"))),
    }
}

#[cfg(windows)]
fn ps_env_assignments(env: &[(String, String)], skip: Option<&str>) -> String {
    let mut lines = String::new();
    for (key, value) in env {
        if skip.is_some_and(|skip| skip.eq_ignore_ascii_case(key)) {
            continue;
        }
        lines.push_str(&format!(
            "$env:{key} = '{quoted}'\r\n",
            quoted = ps_single_quote_escape(value)
        ));
    }
    lines
}

#[cfg(windows)]
fn cmd_launcher_script(command_text: &str, env_assignments: &str) -> String {
    format!(
        "$env:{CMD_COMMAND_ENV} = '{quoted}'\r\n{env_assignments}& cmd.exe /D /C '%{CMD_COMMAND_ENV}%'\r\nexit $LASTEXITCODE",
        quoted = ps_single_quote_escape(command_text)
    )
}

#[cfg(windows)]
fn wsl_launcher_script(raw_args: &str, env_assignments: &str) -> String {
    format!(
        "{env_assignments}\
         $ErrorActionPreference = 'Stop'\r\n\
         $psi = New-Object System.Diagnostics.ProcessStartInfo\r\n\
         $psi.FileName = 'wsl.exe'\r\n\
         $psi.Arguments = '{args}'\r\n\
         $psi.UseShellExecute = $false\r\n\
         $p = [System.Diagnostics.Process]::Start($psi)\r\n\
         $p.WaitForExit()\r\n\
         exit $p.ExitCode",
        args = ps_single_quote_escape(raw_args)
    )
}

#[cfg(windows)]
fn ps_single_quote_escape(value: &str) -> String {
    value.replace('\'', "''")
}

#[cfg(windows)]
pub fn encode_powershell_command(script: &str) -> String {
    let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

#[cfg(windows)]
fn windows_terminal_args(
    title: &str,
    local_cwd: Option<&str>,
    encoded_script: &str,
) -> Vec<String> {
    let mut args = vec![
        "-w".to_owned(),
        "new".to_owned(),
        "new-tab".to_owned(),
        "--title".to_owned(),
        title.to_owned(),
    ];
    if let Some(cwd) = local_cwd {
        args.push("-d".to_owned());
        args.push(cwd.to_owned());
    }
    args.extend(
        [
            "--",
            "powershell.exe",
            "-NoLogo",
            "-NoProfile",
            "-EncodedCommand",
            encoded_script,
        ]
        .into_iter()
        .map(str::to_owned),
    );
    args
}

#[cfg(windows)]
fn console_launch_args(encoded_script: &str) -> Vec<String> {
    [
        "/D",
        "/C",
        "start",
        "",
        "powershell.exe",
        "-NoLogo",
        "-NoProfile",
        "-EncodedCommand",
        encoded_script,
    ]
    .into_iter()
    .map(str::to_owned)
    .collect()
}

fn window_title(spec: &CommandSpec, custom_title: Option<&str>) -> String {
    let label = custom_title
        .and_then(clean_window_title)
        .unwrap_or_else(|| command_summary(&spec.command_text));
    format!("{WINDOW_TITLE_PREFIX}{label}")
}

fn clean_window_title(value: &str) -> Option<String> {
    let cleaned = value
        .chars()
        .map(|ch| if ch.is_control() { ' ' } else { ch })
        .collect::<String>();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return None;
    }
    if collapsed.chars().count() <= MAX_WINDOW_TITLE_CHARS {
        return Some(collapsed);
    }
    let mut short: String = collapsed.chars().take(MAX_WINDOW_TITLE_CHARS).collect();
    short = short.trim_end().to_owned();
    short.push_str("...");
    Some(short)
}

fn command_summary(command_text: &str) -> String {
    let line = command_text
        .lines()
        .find(|item| !item.trim().is_empty())
        .unwrap_or("command")
        .trim();
    let mut cleaned = String::new();
    for ch in line.chars() {
        let next = if ch == ';' || ch == '"' || ch.is_control() {
            ' '
        } else {
            ch
        };
        if next.is_whitespace() {
            if !cleaned.is_empty() && !cleaned.ends_with(' ') {
                cleaned.push(' ');
            }
        } else {
            cleaned.push(next);
        }
    }
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return "command".to_owned();
    }
    let mut summary: String = trimmed.chars().take(MAX_TITLE_SUMMARY_CHARS).collect();
    if trimmed.chars().count() > MAX_TITLE_SUMMARY_CHARS {
        summary = summary.trim_end().to_owned();
        summary.push_str("...");
    }
    summary
}

#[cfg(windows)]
pub fn msvc_quote_arg(arg: &str) -> String {
    if arg.is_empty() {
        return "\"\"".to_owned();
    }
    if !arg.chars().any(|ch| ch.is_whitespace() || ch == '"') {
        return arg.to_owned();
    }
    let mut out = String::with_capacity(arg.len() + 3);
    out.push('"');
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        match ch {
            '\\' => backslashes += 1,
            '"' => {
                for _ in 0..(backslashes * 2 + 1) {
                    out.push('\\');
                }
                out.push('"');
                backslashes = 0;
            }
            _ => {
                for _ in 0..backslashes {
                    out.push('\\');
                }
                backslashes = 0;
                out.push(ch);
            }
        }
    }
    for _ in 0..(backslashes * 2) {
        out.push('\\');
    }
    out.push('"');
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shell::build_invocation;

    fn spec(shell: &str, cwd: &str, command_text: &str) -> CommandSpec {
        CommandSpec {
            shell: shell.to_owned(),
            wsl_distro: "Ubuntu-24.04".to_owned(),
            cwd: cwd.to_owned(),
            command_text: command_text.to_owned(),
            env_vars: Vec::new(),
        }
    }

    #[cfg(windows)]
    fn decode_encoded(encoded: &str) -> String {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .expect("base64");
        let units: Vec<u16> = bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| u16::from_le_bytes(*pair))
            .collect();
        String::from_utf16(&units).expect("utf16")
    }

    #[cfg(windows)]
    #[test]
    fn powershell_plan_uses_encoded_command_as_one_argument() {
        let command = "Write-Output \"hello world\"; Get-Location";
        let item = spec("powershell", "C:\\dev\\app", command);
        let invocation = build_invocation(&item).expect("invocation");
        let plan = plan_new_window(&item, &invocation).expect("plan");

        assert_eq!(decode_encoded(&plan.encoded_script), command);
        assert_eq!(
            plan.title,
            "StickyDev: Write-Output hello world Get-Location"
        );
        assert!(plan.local_cwd.is_none());
        assert_eq!(
            plan.wt_args,
            vec![
                "-w".to_owned(),
                "new".to_owned(),
                "new-tab".to_owned(),
                "--title".to_owned(),
                "StickyDev: Write-Output hello world Get-Location".to_owned(),
                "--".to_owned(),
                "powershell.exe".to_owned(),
                "-NoLogo".to_owned(),
                "-NoProfile".to_owned(),
                "-EncodedCommand".to_owned(),
                plan.encoded_script.clone(),
            ]
        );
        assert_eq!(
            plan.console_args,
            vec![
                "/D".to_owned(),
                "/C".to_owned(),
                "start".to_owned(),
                String::new(),
                "powershell.exe".to_owned(),
                "-NoLogo".to_owned(),
                "-NoProfile".to_owned(),
                "-EncodedCommand".to_owned(),
                plan.encoded_script.clone(),
            ]
        );
    }

    #[cfg(windows)]
    #[test]
    fn cmd_plan_carries_command_in_one_environment_value() {
        let command = "echo \"it's & fine\" && dir";
        let item = spec("cmd", "C:\\dev\\app", command);
        let invocation = build_invocation(&item).expect("invocation");
        let plan = plan_new_window(&item, &invocation).expect("plan");
        let script = decode_encoded(&plan.encoded_script);

        assert_eq!(
            script,
            "$env:STICKYDEV_COMMAND = 'echo \"it''s & fine\" && dir'\r\n& cmd.exe /D /C '%STICKYDEV_COMMAND%'\r\nexit $LASTEXITCODE"
        );
        assert_eq!(
            plan.wt_args.last().map(String::as_str),
            Some(plan.encoded_script.as_str())
        );
    }

    #[cfg(windows)]
    #[test]
    fn wsl_plan_quotes_command_as_single_argument_for_bash() {
        let command = "printf '%s\\n' \"hi; there\"";
        let item = spec("wsl", "C:\\dev\\app", command);
        let invocation = build_invocation(&item).expect("invocation");
        let plan = plan_new_window(&item, &invocation).expect("plan");
        let script = decode_encoded(&plan.encoded_script);
        let raw_args = invocation
            .args
            .iter()
            .map(|arg| msvc_quote_arg(arg))
            .collect::<Vec<_>>()
            .join(" ");
        let expected = format!(
            "$ErrorActionPreference = 'Stop'\r\n\
             $psi = New-Object System.Diagnostics.ProcessStartInfo\r\n\
             $psi.FileName = 'wsl.exe'\r\n\
             $psi.Arguments = '{args}'\r\n\
             $psi.UseShellExecute = $false\r\n\
             $p = [System.Diagnostics.Process]::Start($psi)\r\n\
             $p.WaitForExit()\r\n\
             exit $p.ExitCode",
            args = ps_single_quote_escape(&raw_args)
        );

        assert_eq!(script, expected);
        assert!(raw_args.ends_with(&msvc_quote_arg(command)));
        assert!(raw_args.contains("--cd /mnt/c/dev/app"));
    }

    #[cfg(windows)]
    #[test]
    fn plan_passes_local_working_folder_and_skips_unix_paths() {
        let temp = std::env::temp_dir();
        let local = temp.to_string_lossy().into_owned();
        let item = spec("powershell", &local, "dir");
        let invocation = build_invocation(&item).expect("invocation");
        let plan = plan_new_window(&item, &invocation).expect("plan");
        assert_eq!(plan.local_cwd, Some(local));
        let d_index = plan.wt_args.iter().position(|arg| arg == "-d").expect("-d");
        assert_eq!(plan.wt_args[d_index + 1], plan.local_cwd.clone().unwrap());

        let item = spec("wsl", "/home/ada/repo", "pwd");
        let invocation = build_invocation(&item).expect("invocation");
        let plan = plan_new_window(&item, &invocation).expect("plan");
        assert!(plan.local_cwd.is_none());
        assert!(!plan.wt_args.iter().any(|arg| arg == "-d"));
    }

    #[cfg(windows)]
    #[test]
    fn custom_title_overrides_summary_and_falls_back_when_blank() {
        let item = spec("powershell", "C:\\dev\\app", "npm run test");
        let invocation = build_invocation(&item).expect("invocation");

        let titled =
            plan_new_window_with_title(&item, &invocation, Some("  Run Integration Server  "))
                .expect("plan");
        assert_eq!(titled.title, "StickyDev: Run Integration Server");
        let title_index = titled
            .wt_args
            .iter()
            .position(|arg| arg == "--title")
            .expect("--title");
        assert_eq!(
            titled.wt_args[title_index + 1],
            "StickyDev: Run Integration Server"
        );

        let blank = plan_new_window_with_title(&item, &invocation, Some("  \n ")).expect("plan");
        assert_eq!(blank.title, "StickyDev: npm run test");

        let long = "a".repeat(100);
        let capped = plan_new_window_with_title(&item, &invocation, Some(&long)).expect("plan");
        assert_eq!(
            capped.title.chars().count(),
            WINDOW_TITLE_PREFIX.chars().count() + MAX_WINDOW_TITLE_CHARS + 3
        );
        assert!(capped.title.ends_with("..."));
    }

    #[test]
    fn title_summary_is_single_line_and_strips_cli_specials() {
        let item = spec(
            "powershell",
            "C:\\dev\\app",
            "  \necho a;b \"c\"\nsecond line",
        );
        let summary = command_summary(&item.command_text);
        assert_eq!(summary, "echo a b c");
        assert!(!summary.contains(';'));
        assert!(!summary.contains('"'));
        assert!(!summary.contains('\n'));
        let long = "x".repeat(60);
        assert_eq!(
            command_summary(&long).chars().count(),
            MAX_TITLE_SUMMARY_CHARS + 3
        );
        assert_eq!(command_summary("   \n  "), "command");
    }

    #[test]
    fn window_title_prefers_cleaned_custom_title() {
        let item = spec("bash", "/home/ada/app", "npm test");
        assert_eq!(
            window_title(&item, Some("  Deploy\tproduction  ")),
            "StickyDev: Deploy production"
        );
        assert_eq!(window_title(&item, Some("   ")), "StickyDev: npm test");
    }

    #[cfg(windows)]
    #[test]
    fn msvc_quoting_handles_spaces_quotes_and_trailing_backslashes() {
        assert_eq!(msvc_quote_arg(""), "\"\"");
        assert_eq!(msvc_quote_arg("plain"), "plain");
        assert_eq!(msvc_quote_arg("a b"), "\"a b\"");
        assert_eq!(msvc_quote_arg("a\"b"), "\"a\\\"b\"");
        assert_eq!(msvc_quote_arg("C:\\my dir\\"), "\"C:\\my dir\\\\\"");
        assert_eq!(msvc_quote_arg("C:\\plain\\"), "C:\\plain\\");
    }

    #[cfg(windows)]
    #[test]
    fn new_window_scripts_set_env_vars_without_concatenating_command_text() {
        let mut ps = spec("powershell", "C:\\dev\\app", "Write-Output $env:MODE");
        ps.env_vars = vec![crate::models::EnvVar {
            key: "MODE".to_owned(),
            value: "it's $literal".to_owned(),
        }];
        let invocation = build_invocation(&ps).expect("invocation");
        let plan = plan_new_window(&ps, &invocation).expect("plan");
        assert_eq!(
            decode_encoded(&plan.encoded_script),
            "$env:MODE = 'it''s $literal'\r\nWrite-Output $env:MODE"
        );

        let mut cmd = spec("cmd", "C:\\dev\\app", "echo %MODE%");
        cmd.env_vars = vec![crate::models::EnvVar {
            key: "MODE".to_owned(),
            value: "test".to_owned(),
        }];
        let invocation = build_invocation(&cmd).expect("invocation");
        let plan = plan_new_window(&cmd, &invocation).expect("plan");
        assert_eq!(
            decode_encoded(&plan.encoded_script),
            "$env:STICKYDEV_COMMAND = 'echo %MODE%'\r\n$env:MODE = 'test'\r\n& cmd.exe /D /C '%STICKYDEV_COMMAND%'\r\nexit $LASTEXITCODE"
        );

        let mut wsl = spec("wsl", "C:\\dev\\app", "printf '%s' \"$MODE\"");
        wsl.env_vars = vec![crate::models::EnvVar {
            key: "MODE".to_owned(),
            value: "it's test".to_owned(),
        }];
        let invocation = build_invocation(&wsl).expect("invocation");
        let plan = plan_new_window(&wsl, &invocation).expect("plan");
        let script = decode_encoded(&plan.encoded_script);
        assert!(
            script.starts_with("$env:MODE = 'it''s test'\r\n$env:WSLENV = '"),
            "{script}"
        );
        assert!(script.contains("$ErrorActionPreference = 'Stop'"));
    }

    #[test]
    fn unix_single_quote_wraps_and_escapes_quotes() {
        assert_eq!(unix_single_quote("plain"), "'plain'");
        assert_eq!(unix_single_quote("it's"), "'it'\\''s'");
        assert_eq!(unix_single_quote("a b;rm"), "'a b;rm'");
    }

    #[test]
    fn unix_script_exports_env_cds_and_execs_command_as_one_argument() {
        let mut item = spec(
            "bash",
            "/home/ada/my app",
            "printf '%s\\n' \"it's $API_TOKEN\" && pwd",
        );
        item.env_vars = vec![crate::models::EnvVar {
            key: "API_TOKEN".to_owned(),
            value: "it's $literal".to_owned(),
        }];
        let invocation = build_invocation(&item).expect("invocation");
        let script = unix_window_script(&invocation);
        let lines: Vec<&str> = script.lines().collect();

        assert_eq!(lines[0], "#!/bin/sh");
        assert_eq!(lines[1], "export API_TOKEN='it'\\''s $literal'");
        assert_eq!(lines[2], "cd '/home/ada/my app' || exit 1");
        assert!(lines[3].starts_with("exec 'bash' '-lc' '"), "{}", lines[3]);
        assert!(lines[3].contains("API_TOKEN"), "{}", lines[3]);
        assert_eq!(lines.len(), 4);

        let mut zsh_item = spec("zsh", "/home/ada/app", "echo ok");
        zsh_item.env_vars = Vec::new();
        let zsh_invocation = build_invocation(&zsh_item).expect("invocation");
        let zsh_script = unix_window_script(&zsh_invocation);
        assert!(
            zsh_script.ends_with("exec 'zsh' '-lc' 'echo ok'\n"),
            "{zsh_script}"
        );
    }

    #[test]
    fn unix_plan_uses_command_extension_and_safe_title() {
        let item = spec("bash", "/home/ada/app", "cargo test");
        let invocation = build_invocation(&item).expect("invocation");
        let plan = plan_unix_new_window(&item, &invocation, Some("Run Tests")).expect("plan");
        assert_eq!(plan.title, "StickyDev: Run Tests");
        assert!(plan
            .script_file_name
            .starts_with(&format!("stickydev-command-{}-", std::process::id())));
        assert!(plan
            .script_file_name
            .ends_with(&format!(".{}", unix_script_extension())));
        assert!(plan.script.contains("cd '/home/ada/app' || exit 1"));
    }

    #[test]
    fn linux_terminal_candidates_keep_script_path_as_one_argument() {
        let candidates = linux_launcher_candidates("StickyDev: test", "/tmp/s.sh", None);
        let programs: Vec<&str> = candidates
            .iter()
            .map(|(program, _)| program.as_str())
            .collect();
        assert_eq!(
            programs,
            vec![
                "gnome-terminal",
                "konsole",
                "xfce4-terminal",
                "alacritty",
                "kitty",
                "wezterm",
                "xterm",
            ]
        );
        let title = "StickyDev: test";
        let script = "/tmp/stickydev window/s.sh";
        let expected: Vec<Vec<&str>> = vec![
            vec!["--title", title, "--", script],
            vec!["--title", title, "-e", script],
            vec!["--title", title, "-x", script],
            vec!["--title", title, "-e", script],
            vec!["--title", title, script],
            vec!["start", "--", script],
            vec!["-T", title, "-e", script],
        ];
        let candidates = linux_launcher_candidates(title, script, None);
        for ((_, args), expected_args) in candidates.iter().zip(expected) {
            assert_eq!(args, &expected_args);
        }

        let custom = linux_launcher_candidates(title, script, Some("  kitty "));
        assert_eq!(
            custom.first(),
            Some(&("kitty".to_owned(), vec!["-e".to_owned(), script.to_owned()]))
        );
        let ignored = linux_launcher_candidates(title, script, Some("kitty --single-instance"));
        assert_eq!(ignored.len(), 7);
        assert!(ignored
            .iter()
            .all(|(program, _)| program != "kitty --single-instance"));
    }

    #[test]
    fn macos_launcher_opens_script_in_terminal() {
        let (program, args) = macos_launcher_args("/tmp/run.command");
        assert_eq!(program, "open");
        assert_eq!(
            args,
            vec![
                "-a".to_owned(),
                "Terminal".to_owned(),
                "/tmp/run.command".to_owned()
            ]
        );
    }
}
