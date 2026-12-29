use std::path::Path;
#[cfg(not(windows))]
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::{command_runs, shell_commands};
use crate::error::{AppError, AppResult};
use crate::models::{CommandRun, EnvVar};
use crate::state::AppState;

const MAX_APPS: usize = 400;
const MAX_ICON_DATA_URL_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApp {
    pub id: String,
    pub name: String,
    pub path: String,
    pub icon: String,
}

fn cache() -> &'static Mutex<Option<Vec<InstalledApp>>> {
    static CACHE: OnceLock<Mutex<Option<Vec<InstalledApp>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn encode_png_icon(bytes: &[u8]) -> String {
    if bytes.is_empty() || bytes.len() > (MAX_ICON_DATA_URL_BYTES * 3) / 4 {
        return String::new();
    }
    let icon = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    );
    if icon.len() > MAX_ICON_DATA_URL_BYTES {
        return String::new();
    }
    icon
}

#[cfg(any(unix, all(test, not(windows))))]
fn encode_png_file(path: &Path) -> String {
    match std::fs::read(path) {
        Ok(bytes) if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => encode_png_icon(&bytes),
        _ => String::new(),
    }
}

fn dedupe_and_sort(mut apps: Vec<InstalledApp>) -> Vec<InstalledApp> {
    let mut seen = std::collections::HashSet::new();
    apps.retain(|app| seen.insert(app.path.to_ascii_lowercase()));
    apps.sort_by(|a, b| {
        a.name
            .to_ascii_lowercase()
            .cmp(&b.name.to_ascii_lowercase())
            .then_with(|| a.path.cmp(&b.path))
    });
    apps.truncate(MAX_APPS);
    apps
}

#[tauri::command]
pub async fn list_installed_apps(refresh: Option<bool>) -> AppResult<Vec<InstalledApp>> {
    let refresh = refresh.unwrap_or(false);
    if !refresh {
        if let Ok(guard) = cache().lock() {
            if let Some(cached) = guard.as_ref() {
                return Ok(cached.clone());
            }
        }
    }
    let apps = tauri::async_runtime::spawn_blocking(list_installed_blocking)
        .await
        .map_err(|error| {
            AppError::Validation(format!("Could not list installed apps: {error}"))
        })??;
    if let Ok(mut guard) = cache().lock() {
        *guard = Some(apps.clone());
    }
    Ok(apps)
}

fn list_installed_blocking() -> AppResult<Vec<InstalledApp>> {
    let apps = platform_list();
    Ok(dedupe_and_sort(apps))
}

#[tauri::command]
pub async fn run_app_command(state: State<'_, AppState>, command_id: i64) -> AppResult<CommandRun> {
    let command = {
        let conn = state.conn()?;
        shell_commands::get(&conn, command_id)?
    };
    if command.kind != "app" {
        return Err(AppError::Validation(
            "Only application commands can be launched this way.".to_owned(),
        ));
    }
    let path = command.app_path.clone();
    validate_app_path(&path)?;
    let env_vars = command.env_vars.clone();
    let run_id = {
        let conn = state.conn()?;
        command_runs::start(&conn, &command, "app")?.id
    };
    let launch = tauri::async_runtime::spawn_blocking(move || launch_app(&path, &env_vars))
        .await
        .map_err(|error| {
            AppError::Validation(format!("Could not launch the application: {error}"))
        })?;
    match launch {
        Ok(()) => {
            let conn = state.conn()?;
            command_runs::mark_launched(&conn, run_id)?;
            command_runs::get(&conn, run_id)
        }
        Err(error) => {
            if let Ok(conn) = state.conn() {
                let _ = command_runs::finish(&conn, run_id, "failed", None);
            }
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn inspect_app(path: String) -> AppResult<InstalledApp> {
    tauri::async_runtime::spawn_blocking(move || inspect_app_blocking(&path))
        .await
        .map_err(|error| {
            AppError::Validation(format!("Could not inspect the application: {error}"))
        })?
}

fn inspect_app_blocking(raw: &str) -> AppResult<InstalledApp> {
    let trimmed = raw.trim();
    validate_app_path(trimmed)?;
    let candidate = Path::new(trimmed);
    let name = candidate
        .file_stem()
        .or_else(|| candidate.file_name())
        .and_then(|value| value.to_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("Application")
        .to_owned();
    let icon = platform_icon(candidate);
    let path = candidate.to_string_lossy().into_owned();
    Ok(InstalledApp {
        id: path.to_ascii_lowercase(),
        name,
        path,
        icon,
    })
}

#[cfg(windows)]
fn platform_icon(path: &Path) -> String {
    windows_icon(&path.to_string_lossy())
}

#[cfg(target_os = "macos")]
fn platform_icon(path: &Path) -> String {
    if !path.is_dir() {
        return String::new();
    }
    let temp_dir = std::env::temp_dir().join(format!("stickydev-icon-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&temp_dir);
    let icon = macos_icon(path, &temp_dir, 0);
    let _ = std::fs::remove_dir_all(&temp_dir);
    icon
}

#[cfg(all(unix, not(target_os = "macos")))]
fn platform_icon(path: &Path) -> String {
    if path.extension().and_then(|value| value.to_str()) != Some("desktop") {
        return String::new();
    }
    parse_desktop_file(path)
        .and_then(|entry| entry.icon)
        .map(|icon| linux_icon(&icon))
        .unwrap_or_default()
}

#[cfg(windows)]
fn windows_icon(path: &str) -> String {
    const SCRIPT: &str = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing
$icon = [System.Drawing.Icon]::ExtractAssociatedIcon($env:STICKYDEV_ICON_TARGET)
if ($icon) {
  $bmp = $icon.ToBitmap()
  $ms = New-Object IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  [Convert]::ToBase64String($ms.ToArray())
  $ms.Dispose(); $bmp.Dispose(); $icon.Dispose()
}
"#;
    let output = Command::new("powershell.exe")
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            SCRIPT,
        ])
        .env("STICKYDEV_ICON_TARGET", path)
        .stdin(Stdio::null())
        .output();
    let output = match output {
        Ok(output) if output.status.success() => output,
        _ => return String::new(),
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let encoded = text.trim();
    if encoded.is_empty() {
        return String::new();
    }
    match base64::engine::general_purpose::STANDARD.decode(encoded) {
        Ok(bytes) => encode_png_icon(&bytes),
        Err(_) => String::new(),
    }
}

fn validate_app_path(path: &str) -> AppResult<()> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            "Choose an installed application first.".to_owned(),
        ));
    }
    if trimmed.contains('\0') {
        return Err(AppError::Validation(
            "Application path cannot contain a null character.".to_owned(),
        ));
    }
    let candidate = Path::new(trimmed);
    if !candidate.exists() {
        return Err(AppError::Validation(format!(
            "The application could not be found: {trimmed}"
        )));
    }
    if !is_application_target(candidate) {
        return Err(AppError::Validation(format!(
            "This path is not an application StickyDev can open: {trimmed}"
        )));
    }
    Ok(())
}

fn is_application_target(candidate: &Path) -> bool {
    let extension = candidate
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    #[cfg(windows)]
    {
        candidate.is_file() && matches!(extension.as_str(), "exe" | "lnk" | "bat" | "cmd" | "msc")
    }
    #[cfg(target_os = "macos")]
    {
        if candidate.is_dir() {
            return extension == "app";
        }
        candidate.is_file() && is_executable(candidate)
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        candidate.is_file() && (extension == "desktop" || is_executable(candidate))
    }
}

#[cfg(unix)]
fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path)
        .map(|metadata| metadata.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

fn launch_app(path: &str, env_vars: &[EnvVar]) -> AppResult<()> {
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let target = Path::new(path);
        if target.extension().and_then(|value| value.to_str()) == Some("desktop") {
            return launch_desktop_entry(target, env_vars);
        }
    }
    if env_vars.is_empty() {
        return tauri_plugin_opener::open_path(path, None::<&str>).map_err(|error| {
            AppError::Validation(format!("Could not open the application: {error}"))
        });
    }
    launch_app_with_env(path, env_vars)
}

#[cfg(all(unix, not(target_os = "macos")))]
fn launch_desktop_entry(target: &Path, env_vars: &[EnvVar]) -> AppResult<()> {
    if let Ok(mut command) = Command::new("gio").args(["launch"]).arg(target).spawn() {
        let _ = command.wait();
        return Ok(());
    }
    let Some((program, args)) = parse_desktop_file(target).and_then(|entry| entry.exec) else {
        return Err(AppError::Validation(
            "Could not open the application entry.".to_owned(),
        ));
    };
    let mut command = Command::new(&program);
    command.args(&args);
    for item in env_vars {
        command.env(&item.key, &item.value);
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| AppError::Validation(format!("Could not open the application: {error}")))
}

#[cfg(windows)]
fn launch_app_with_env(path: &str, env_vars: &[EnvVar]) -> AppResult<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let target = Path::new(path);
    let extension = target
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mut command = match extension.as_str() {
        "lnk" => {
            let mut command = Command::new("cmd.exe");
            command.args(["/D", "/C", "start", "", path]);
            command
        }
        "bat" | "cmd" => {
            let mut command = Command::new("cmd.exe");
            command.args(["/D", "/C", path]);
            command
        }
        "msc" => {
            let mut command = Command::new("mmc.exe");
            command.arg(path);
            command
        }
        _ => {
            let mut command = Command::new(path);
            command.current_dir(
                target
                    .parent()
                    .filter(|parent| !parent.as_os_str().is_empty())
                    .unwrap_or_else(|| Path::new(".")),
            );
            command
        }
    };
    for item in env_vars {
        command.env(&item.key, &item.value);
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map(|_| ())
        .map_err(|error| AppError::Validation(format!("Could not open the application: {error}")))
}

#[cfg(target_os = "macos")]
fn launch_app_with_env(path: &str, env_vars: &[EnvVar]) -> AppResult<()> {
    let target = Path::new(path);
    let mut command = if target.is_dir() {
        let mut command = Command::new("open");
        command.arg(path);
        command
    } else {
        Command::new(path)
    };
    for item in env_vars {
        command.env(&item.key, &item.value);
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| AppError::Validation(format!("Could not open the application: {error}")))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn launch_app_with_env(path: &str, env_vars: &[EnvVar]) -> AppResult<()> {
    let target = Path::new(path);
    if target.extension().and_then(|value| value.to_str()) == Some("desktop") {
        return launch_desktop_entry(target, env_vars);
    }
    let mut command = Command::new(path);
    for item in env_vars {
        command.env(&item.key, &item.value);
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| AppError::Validation(format!("Could not open the application: {error}")))
}

#[cfg(windows)]
fn platform_list() -> Vec<InstalledApp> {
    list_windows_apps()
}

#[cfg(target_os = "macos")]
fn platform_list() -> Vec<InstalledApp> {
    list_macos_apps()
}

#[cfg(all(unix, not(target_os = "macos")))]
fn platform_list() -> Vec<InstalledApp> {
    list_linux_apps()
}

#[cfg(windows)]
fn list_windows_apps() -> Vec<InstalledApp> {
    const SCRIPT: &str = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing
$roots = @(
  [Environment]::GetFolderPath('StartMenu'),
  [Environment]::GetFolderPath('CommonStartMenu')
)
$wsh = New-Object -ComObject WScript.Shell
$seen = @{}
$items = New-Object System.Collections.ArrayList
foreach ($root in $roots) {
  if (-not $root -or -not (Test-Path -LiteralPath $root)) { continue }
  Get-ChildItem -LiteralPath $root -Filter '*.lnk' -Recurse -File | ForEach-Object {
    if ($items.Count -ge 400) { return }
    $shortcut = $wsh.CreateShortcut($_.FullName)
    $target = $shortcut.TargetPath
    if (-not $target -or -not (Test-Path -LiteralPath $target)) { return }
    $ext = [IO.Path]::GetExtension($target).ToLowerInvariant()
    if ($ext -notin @('.exe', '.bat', '.cmd', '.msc', '.lnk')) { return }
    $key = $target.ToLowerInvariant()
    if ($seen.ContainsKey($key)) { return }
    $name = [IO.Path]::GetFileNameWithoutExtension($_.Name)
    if ($name -match '^(uninstall|卸载|remove)') { return }
    $seen[$key] = $true
    $iconData = ''
    try {
      $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($target)
      if ($icon) {
        $bmp = $icon.ToBitmap()
        $ms = New-Object IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $b64 = [Convert]::ToBase64String($ms.ToArray())
        if ($b64.Length -gt 0) { $iconData = 'data:image/png;base64,' + $b64 }
        $ms.Dispose(); $bmp.Dispose(); $icon.Dispose()
      }
    } catch {}
    [void]$items.Add([PSCustomObject]@{ id = $key; name = $name; path = $target; icon = $iconData })
  }
}
if ($items.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject @($items) -Compress -Depth 3 }
"#;
    let output = Command::new("powershell.exe")
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            SCRIPT,
        ])
        .stdin(Stdio::null())
        .output();
    let output = match output {
        Ok(output) if output.status.success() => output,
        _ => return Vec::new(),
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    serde_json::from_str::<Vec<InstalledApp>>(trimmed)
        .or_else(|_| serde_json::from_str::<InstalledApp>(trimmed).map(|single| vec![single]))
        .unwrap_or_default()
        .into_iter()
        .filter(|app| !app.path.trim().is_empty())
        .collect()
}

#[cfg(target_os = "macos")]
fn list_macos_apps() -> Vec<InstalledApp> {
    let mut roots: Vec<PathBuf> = vec![
        PathBuf::from("/Applications"),
        PathBuf::from("/System/Applications"),
        PathBuf::from("/System/Applications/Utilities"),
    ];
    if let Some(home) = std::env::var_os("HOME") {
        roots.push(PathBuf::from(home).join("Applications"));
    }
    let mut bundles = Vec::new();
    for root in roots {
        collect_macos_bundles(&root, 0, &mut bundles);
    }
    let temp_dir = std::env::temp_dir().join(format!("stickydev-icons-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&temp_dir);
    let mut apps = Vec::new();
    for (index, bundle) in bundles.into_iter().enumerate() {
        if apps.len() >= MAX_APPS {
            break;
        }
        let Some(name) = bundle
            .file_stem()
            .and_then(|value| value.to_str())
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        let path = bundle.to_string_lossy().into_owned();
        let icon = macos_icon(&bundle, &temp_dir, index);
        apps.push(InstalledApp {
            id: path.to_ascii_lowercase(),
            name: name.to_owned(),
            path,
            icon,
        });
    }
    let _ = std::fs::remove_dir_all(&temp_dir);
    apps
}

#[cfg(target_os = "macos")]
fn collect_macos_bundles(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if out.len() >= MAX_APPS || depth > 2 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        if path.extension().and_then(|value| value.to_str()) == Some("app") {
            out.push(path);
        } else {
            collect_macos_bundles(&path, depth + 1, out);
        }
    }
}

#[cfg(target_os = "macos")]
fn macos_icon(bundle: &Path, temp_dir: &Path, index: usize) -> String {
    let resources = bundle.join("Contents/Resources");
    let mut icon_file: Option<PathBuf> = None;
    if let Ok(info) = std::fs::read_to_string(bundle.join("Contents/Info.plist")) {
        if let Some(marker) = info.find("<key>CFBundleIconFile</key>") {
            let rest = &info[marker + "<key>CFBundleIconFile</key>".len()..];
            if let Some(start) = rest.find("<string>") {
                let after = &rest[start + "<string>".len()..];
                if let Some(end) = after.find("</string>") {
                    let value = after[..end].trim();
                    if !value.is_empty() {
                        let mut candidate = resources.join(value);
                        if candidate.extension().is_none() {
                            candidate.set_extension("icns");
                        }
                        if candidate.is_file() {
                            icon_file = Some(candidate);
                        }
                    }
                }
            }
        }
    }
    if icon_file.is_none() {
        let fallback = resources.join("AppIcon.icns");
        if fallback.is_file() {
            icon_file = Some(fallback);
        } else if let Ok(entries) = std::fs::read_dir(&resources) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.extension().and_then(|value| value.to_str()) == Some("icns")
                    && path.is_file()
                {
                    icon_file = Some(path);
                    break;
                }
            }
        }
    }
    let Some(icon_file) = icon_file else {
        return String::new();
    };
    let output = temp_dir.join(format!("icon-{index}.png"));
    let status = Command::new("sips")
        .args(["-s", "format", "png", "-Z", "64"])
        .arg(&icon_file)
        .arg("--out")
        .arg(&output)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    let icon = match status {
        Ok(status) if status.success() => encode_png_file(&output),
        _ => String::new(),
    };
    let _ = std::fs::remove_file(&output);
    icon
}

#[cfg(all(unix, not(target_os = "macos")))]
#[derive(Debug, Default)]
struct DesktopEntry {
    name: String,
    exec: Option<(String, Vec<String>)>,
    icon: Option<String>,
}

#[cfg(all(unix, not(target_os = "macos")))]
fn list_linux_apps() -> Vec<InstalledApp> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(data_home) = std::env::var_os("XDG_DATA_HOME") {
        dirs.push(PathBuf::from(data_home).join("applications"));
    } else if let Some(home) = std::env::var_os("HOME") {
        dirs.push(PathBuf::from(home).join(".local/share/applications"));
    }
    dirs.push(PathBuf::from("/usr/local/share/applications"));
    dirs.push(PathBuf::from("/usr/share/applications"));
    dirs.push(PathBuf::from("/var/lib/flatpak/exports/share/applications"));
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(PathBuf::from(home).join(".local/share/flatpak/exports/share/applications"));
    }
    dirs.push(PathBuf::from("/var/lib/snapd/desktop/applications"));

    let mut apps = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|value| value.to_str()) != Some("desktop")
                || !path.is_file()
            {
                continue;
            }
            let Some(entry_data) = parse_desktop_file(&path) else {
                continue;
            };
            if !seen.insert(path.to_string_lossy().into_owned()) {
                continue;
            }
            if apps.len() >= MAX_APPS {
                break;
            }
            let icon = entry_data
                .icon
                .as_deref()
                .map(linux_icon)
                .unwrap_or_default();
            let path_text = path.to_string_lossy().into_owned();
            apps.push(InstalledApp {
                id: path_text.to_ascii_lowercase(),
                name: entry_data.name,
                path: path_text,
                icon,
            });
        }
        if apps.len() >= MAX_APPS {
            break;
        }
    }
    apps
}

#[cfg(all(unix, not(target_os = "macos")))]
fn parse_desktop_file(path: &Path) -> Option<DesktopEntry> {
    let content = std::fs::read_to_string(path).ok()?;
    let mut in_entry = false;
    let mut entry = DesktopEntry::default();
    let mut hidden = false;
    let mut no_display = false;
    let mut entry_type = String::new();
    let mut try_exec: Option<String> = None;
    for raw in content.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') {
            if line == "[Desktop Entry]" {
                in_entry = true;
            } else if in_entry {
                break;
            }
            continue;
        }
        if !in_entry {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim();
        let value = value.trim();
        match key {
            "Type" => entry_type = value.to_owned(),
            "Name" => entry.name = value.to_owned(),
            "Exec" => entry.exec = split_exec(value),
            "Icon" => entry.icon = Some(value.to_owned()),
            "Hidden" => hidden = value.eq_ignore_ascii_case("true"),
            "NoDisplay" => no_display = value.eq_ignore_ascii_case("true"),
            "TryExec" => try_exec = Some(value.to_owned()),
            _ => {}
        }
    }
    if hidden
        || no_display
        || entry_type != "Application"
        || entry.name.trim().is_empty()
        || entry.exec.is_none()
    {
        return None;
    }
    if let Some(try_exec) = try_exec {
        if !try_exec.is_empty() && !linux_program_in_path(&try_exec) {
            return None;
        }
    }
    Some(entry)
}

#[cfg(all(unix, not(target_os = "macos")))]
fn split_exec(value: &str) -> Option<(String, Vec<String>)> {
    let mut tokens: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut chars = value.chars().peekable();
    let mut in_single = false;
    let mut in_double = false;
    let mut started = false;
    while let Some(ch) = chars.next() {
        match ch {
            '\'' if !in_double => {
                in_single = !in_single;
                started = true;
            }
            '"' if !in_single => {
                in_double = !in_double;
                started = true;
            }
            '\\' if !in_single => {
                if let Some(next) = chars.next() {
                    current.push(next);
                    started = true;
                }
            }
            ch if ch.is_whitespace() && !in_single && !in_double => {
                if started || !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                    started = false;
                }
            }
            other => {
                current.push(other);
                started = true;
            }
        }
    }
    if started || !current.is_empty() {
        tokens.push(current);
    }
    let tokens: Vec<String> = tokens
        .into_iter()
        .filter(|token| {
            !matches!(
                token.as_str(),
                "%f" | "%F"
                    | "%u"
                    | "%U"
                    | "%d"
                    | "%D"
                    | "%n"
                    | "%N"
                    | "%i"
                    | "%c"
                    | "%k"
                    | "%v"
                    | "%m"
            )
        })
        .collect();
    let mut iter = tokens.into_iter();
    let mut program = iter.next()?;
    let mut args: Vec<String> = iter.collect();
    if Path::new(&program)
        .file_name()
        .and_then(|value| value.to_str())
        == Some("env")
    {
        while let Some(arg) = args.first() {
            if arg.contains('=') && !arg.starts_with('-') {
                args.remove(0);
            } else {
                break;
            }
        }
        if args.is_empty() {
            return None;
        }
        program = args.remove(0);
    }
    if program.trim().is_empty() {
        return None;
    }
    Some((program, args))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn linux_program_in_path(program: &str) -> bool {
    if program.contains('/') {
        return Path::new(program).is_file();
    }
    std::env::var_os("PATH")
        .is_some_and(|paths| std::env::split_paths(&paths).any(|dir| dir.join(program).is_file()))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn linux_icon(icon: &str) -> String {
    let icon = icon.trim();
    if icon.is_empty() {
        return String::new();
    }
    let path = Path::new(icon);
    if path.is_absolute() {
        if path.extension().and_then(|value| value.to_str()) == Some("png") {
            return encode_png_file(path);
        }
        return String::new();
    }
    let file_name = if icon.ends_with(".png") {
        icon.to_owned()
    } else {
        format!("{icon}.png")
    };
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(home) = std::env::var_os("HOME") {
        roots.push(PathBuf::from(&home).join(".local/share/icons"));
    }
    roots.push(PathBuf::from("/usr/local/share/icons"));
    roots.push(PathBuf::from("/usr/share/icons"));
    roots.push(PathBuf::from("/var/lib/flatpak/exports/share/icons"));
    if let Some(home) = std::env::var_os("HOME") {
        roots.push(PathBuf::from(home).join(".local/share/flatpak/exports/share/icons"));
    }
    let mut candidates: Vec<PathBuf> = Vec::new();
    for pixmap in ["/usr/share/pixmaps", "/usr/local/share/pixmaps"] {
        candidates.push(PathBuf::from(pixmap).join(&file_name));
    }
    let themes = [
        "hicolor",
        "Adwaita",
        "gnome",
        "Papirus",
        "breeze",
        "HighContrast",
    ];
    let sizes = ["48", "64", "128", "256", "32", "96"];
    for root in roots {
        for theme in themes {
            for size in sizes {
                candidates.push(
                    root.join(theme)
                        .join(format!("{size}x{size}"))
                        .join("apps")
                        .join(&file_name),
                );
                candidates.push(root.join(theme).join(size).join("apps").join(&file_name));
            }
            candidates.push(root.join(theme).join("apps").join(&file_name));
        }
    }
    for candidate in candidates {
        if candidate.is_file() {
            let encoded = encode_png_file(&candidate);
            if !encoded.is_empty() {
                return encoded;
            }
        }
    }
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_png_icon_skips_invalid_and_oversized_data() {
        assert_eq!(encode_png_icon(b""), "");
        assert_eq!(
            encode_png_icon(b"not png"),
            "data:image/png;base64,bm90IHBuZw=="
        );
        let huge = vec![0u8; MAX_ICON_DATA_URL_BYTES];
        assert_eq!(encode_png_icon(&huge), "");
    }

    #[test]
    fn dedupe_and_sort_orders_by_name_and_removes_duplicate_paths() {
        let apps = vec![
            InstalledApp {
                id: "b".to_owned(),
                name: "Zed".to_owned(),
                path: "C:\\Zed.exe".to_owned(),
                icon: String::new(),
            },
            InstalledApp {
                id: "a".to_owned(),
                name: "alpha".to_owned(),
                path: "C:\\Alpha.exe".to_owned(),
                icon: String::new(),
            },
            InstalledApp {
                id: "c".to_owned(),
                name: "Alpha Duplicate".to_owned(),
                path: "c:\\alpha.exe".to_owned(),
                icon: String::new(),
            },
        ];
        let result = dedupe_and_sort(apps);
        assert_eq!(result.len(), 2);
        assert_eq!(result[0].name, "alpha");
        assert_eq!(result[1].name, "Zed");
    }

    #[test]
    fn validate_app_path_rejects_empty_and_missing_paths() {
        assert!(validate_app_path("").is_err());
        assert!(validate_app_path("   ").is_err());
        assert!(validate_app_path("C:\\definitely-not-a-real-app-12345.exe").is_err());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    #[test]
    fn split_exec_strips_field_codes_and_quotes() {
        assert_eq!(
            split_exec("my-app --flag \"a b\" %U"),
            Some((
                "my-app".to_owned(),
                vec!["--flag".to_owned(), "a b".to_owned()]
            ))
        );
        assert_eq!(
            split_exec("env A=1 /usr/bin/app %f"),
            Some(("/usr/bin/app".to_owned(), Vec::new()))
        );
        assert_eq!(split_exec("%U"), None);
    }
}
