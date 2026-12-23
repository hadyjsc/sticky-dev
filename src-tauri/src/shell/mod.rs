use std::collections::HashSet;
use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::models::EnvVar;

pub mod distros;
pub mod launch;

pub const CMD_COMMAND_ENV: &str = "STICKYDEV_COMMAND";
const WSL_ENV_FORWARD: &str = "WSLENV";
const MAX_ENV_VARS: usize = 32;
const MAX_ENV_KEY_CHARS: usize = 128;
const MAX_ENV_VALUE_CHARS: usize = 4000;
const RESERVED_ENV_KEYS: [&str; 2] = [CMD_COMMAND_ENV, WSL_ENV_FORWARD];
pub const WINDOWS_SHELLS: [&str; 3] = ["powershell", "cmd", "wsl"];
pub const UNIX_SHELLS: [&str; 2] = ["bash", "zsh"];

pub fn available_shells() -> &'static [&'static str] {
    if cfg!(windows) {
        &WINDOWS_SHELLS
    } else {
        &UNIX_SHELLS
    }
}

pub fn default_shell() -> &'static str {
    if cfg!(windows) {
        "powershell"
    } else if cfg!(target_os = "macos") {
        "zsh"
    } else {
        "bash"
    }
}

pub fn shell_label(shell: &str) -> &str {
    match shell.trim() {
        "powershell" => "PowerShell",
        "cmd" => "Command Prompt",
        "wsl" => "WSL",
        "bash" => "Bash",
        "zsh" => "Zsh",
        other => other,
    }
}

pub fn ensure_available(shell: &str) -> AppResult<()> {
    let shell = shell.trim();
    if available_shells().contains(&shell) {
        return Ok(());
    }
    let label = shell_label(shell);
    if WINDOWS_SHELLS.contains(&shell) {
        Err(AppError::Validation(format!(
            "{label} commands are only available on Windows."
        )))
    } else if UNIX_SHELLS.contains(&shell) {
        Err(AppError::Validation(format!(
            "{label} commands are only available on macOS and Linux."
        )))
    } else {
        Err(AppError::Validation(format!("Unsupported shell: {shell}")))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandSpec {
    pub shell: String,
    pub wsl_distro: String,
    pub cwd: String,
    pub command_text: String,
    pub env_vars: Vec<EnvVar>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShellInvocation {
    pub program: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub env: Vec<(String, String)>,
}

fn valid_env_key(key: &str) -> bool {
    let mut chars = key.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || first == '_') {
        return false;
    }
    chars.all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
}

pub fn normalize_env_vars(values: &[EnvVar]) -> AppResult<Vec<EnvVar>> {
    if values.len() > MAX_ENV_VARS {
        return Err(AppError::Validation(format!(
            "A command can have at most {MAX_ENV_VARS} environment variables."
        )));
    }
    let mut seen = HashSet::new();
    let mut normalized = Vec::with_capacity(values.len());
    for item in values {
        let key = item.key.trim();
        if key.is_empty() {
            return Err(AppError::Validation(
                "Environment variable name cannot be empty.".to_owned(),
            ));
        }
        if key.chars().count() > MAX_ENV_KEY_CHARS {
            return Err(AppError::Validation(format!(
                "Environment variable name is too long (maximum {MAX_ENV_KEY_CHARS} characters)."
            )));
        }
        if !valid_env_key(key) {
            return Err(AppError::Validation(format!(
                "Environment variable name \"{key}\" can only use letters, digits, and underscores, and cannot start with a digit."
            )));
        }
        if RESERVED_ENV_KEYS
            .iter()
            .any(|reserved| reserved.eq_ignore_ascii_case(key))
        {
            return Err(AppError::Validation(format!(
                "Environment variable name \"{key}\" is reserved by StickyDev."
            )));
        }
        let lower = key.to_ascii_lowercase();
        if !seen.insert(lower) {
            return Err(AppError::Validation(format!(
                "Environment variable \"{key}\" is listed more than once."
            )));
        }
        if item.value.chars().count() > MAX_ENV_VALUE_CHARS {
            return Err(AppError::Validation(format!(
                "Value for {key} is too long (maximum {MAX_ENV_VALUE_CHARS} characters)."
            )));
        }
        if item.value.contains('\0') {
            return Err(AppError::Validation(format!(
                "Value for {key} cannot contain a null character."
            )));
        }
        normalized.push(EnvVar {
            key: key.to_owned(),
            value: item.value.clone(),
        });
    }
    Ok(normalized)
}

fn env_pairs(values: &[EnvVar]) -> Vec<(String, String)> {
    values
        .iter()
        .map(|item| (item.key.clone(), item.value.clone()))
        .collect()
}

fn merge_wslenv(existing: Option<&str>, keys: &[&str]) -> String {
    let mut entries: Vec<String> = existing
        .unwrap_or("")
        .split(':')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(str::to_owned)
        .collect();
    for key in keys {
        let present = entries.iter().any(|entry| {
            entry
                .split('/')
                .next()
                .is_some_and(|name| name.eq_ignore_ascii_case(key))
        });
        if !present {
            entries.push((*key).to_owned());
        }
    }
    entries.join(":")
}

pub fn build_invocation(spec: &CommandSpec) -> AppResult<ShellInvocation> {
    let cwd = spec.cwd.trim().to_owned();
    let command_text = spec.command_text.trim().to_owned();
    if cwd.is_empty() {
        return Err(AppError::Validation(
            "Working folder cannot be empty.".to_owned(),
        ));
    }
    if command_text.is_empty() {
        return Err(AppError::Validation("Command cannot be empty.".to_owned()));
    }
    let env_vars = normalize_env_vars(&spec.env_vars)?;

    match spec.shell.trim() {
        "powershell" => Ok(ShellInvocation {
            program: "powershell.exe".to_owned(),
            args: vec![
                "-NoLogo".to_owned(),
                "-NoProfile".to_owned(),
                "-Command".to_owned(),
                command_text,
            ],
            cwd,
            env: env_pairs(&env_vars),
        }),
        "cmd" => {
            let mut env = env_pairs(&env_vars);
            // portable-pty quotes argv with C-style backslashes, which cmd.exe does not
            // understand, so the command is carried in one env value expanded by cmd.
            env.push((CMD_COMMAND_ENV.to_owned(), command_text));
            Ok(ShellInvocation {
                program: "cmd.exe".to_owned(),
                args: vec![
                    "/D".to_owned(),
                    "/C".to_owned(),
                    format!("%{CMD_COMMAND_ENV}%"),
                ],
                cwd,
                env,
            })
        }
        "wsl" => {
            let distro = spec.wsl_distro.trim();
            if distro.is_empty() {
                return Err(AppError::Validation(
                    "Choose a WSL distribution.".to_owned(),
                ));
            }
            let wsl_cwd = to_wsl_path(&cwd, distro);
            let mut env = env_pairs(&env_vars);
            if !env_vars.is_empty() {
                let keys: Vec<&str> = env_vars.iter().map(|item| item.key.as_str()).collect();
                let existing = std::env::var(WSL_ENV_FORWARD).ok();
                env.push((
                    WSL_ENV_FORWARD.to_owned(),
                    merge_wslenv(existing.as_deref(), &keys),
                ));
            }
            Ok(ShellInvocation {
                program: "wsl.exe".to_owned(),
                args: vec![
                    "-d".to_owned(),
                    distro.to_owned(),
                    "--cd".to_owned(),
                    wsl_cwd,
                    "--".to_owned(),
                    "bash".to_owned(),
                    "-lc".to_owned(),
                    command_text,
                ],
                cwd,
                env,
            })
        }
        shell @ ("bash" | "zsh") => Ok(ShellInvocation {
            program: shell.to_owned(),
            args: vec!["-lc".to_owned(), command_text],
            cwd,
            env: env_pairs(&env_vars),
        }),
        other => Err(AppError::Validation(format!("Unsupported shell: {other}"))),
    }
}

pub fn validate_working_dir(spec: &CommandSpec) -> AppResult<()> {
    if spec.shell.trim() == "wsl" {
        return Ok(());
    }
    let cwd = spec.cwd.trim();
    let path = Path::new(cwd);
    if !path.exists() {
        return Err(AppError::Validation(format!(
            "Working folder does not exist: {cwd}"
        )));
    }
    if !path.is_dir() {
        return Err(AppError::Validation(format!(
            "Working folder is not a folder: {cwd}"
        )));
    }
    Ok(())
}

pub fn to_wsl_path(path: &str, distro: &str) -> String {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let normalized = trimmed.replace('\\', "/");

    let unc_rest = normalized
        .strip_prefix("//wsl$/")
        .or_else(|| normalized.strip_prefix("//wsl.localhost/"));
    if let Some(rest) = unc_rest {
        let target = distro.trim();
        let converted = match rest.split_once('/') {
            Some((unc_distro, tail)) if unc_distro.eq_ignore_ascii_case(target) => {
                let tail = tail.trim_matches('/');
                if tail.is_empty() {
                    Some("/".to_owned())
                } else {
                    Some(format!("/{tail}"))
                }
            }
            None if rest.eq_ignore_ascii_case(target) => Some("/".to_owned()),
            _ => None,
        };
        if let Some(converted) = converted {
            return converted;
        }
        return trimmed.to_owned();
    }

    if normalized.starts_with('/') || normalized == "~" || normalized.starts_with("~/") {
        return trimmed.to_owned();
    }

    let bytes = normalized.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        let drive = (bytes[0] as char).to_ascii_lowercase();
        let tail = normalized[2..]
            .trim_start_matches('/')
            .trim_end_matches('/');
        return if tail.is_empty() {
            format!("/mnt/{drive}")
        } else {
            format!("/mnt/{drive}/{tail}")
        };
    }

    trimmed.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(shell: &str, cwd: &str, command_text: &str) -> CommandSpec {
        CommandSpec {
            shell: shell.to_owned(),
            wsl_distro: "Ubuntu-24.04".to_owned(),
            cwd: cwd.to_owned(),
            command_text: command_text.to_owned(),
            env_vars: Vec::new(),
        }
    }

    fn env(key: &str, value: &str) -> EnvVar {
        EnvVar {
            key: key.to_owned(),
            value: value.to_owned(),
        }
    }

    #[test]
    fn powershell_invocation_passes_command_as_single_argument() {
        let command = "Write-Output \"hello world\"; Get-Location";
        let invocation =
            build_invocation(&spec("powershell", "C:\\dev\\app", command)).expect("invocation");
        assert_eq!(invocation.program, "powershell.exe");
        assert_eq!(
            invocation.args,
            vec!["-NoLogo", "-NoProfile", "-Command", command]
        );
        assert_eq!(invocation.cwd, "C:\\dev\\app");
        assert!(invocation.env.is_empty());
    }

    #[test]
    fn cmd_invocation_carries_command_as_one_value() {
        let command = "echo \"hello world\" && dir";
        let invocation =
            build_invocation(&spec("cmd", "C:\\dev\\app", command)).expect("invocation");
        assert_eq!(invocation.program, "cmd.exe");
        assert_eq!(
            invocation.args,
            vec![
                "/D".to_owned(),
                "/C".to_owned(),
                format!("%{CMD_COMMAND_ENV}%")
            ]
        );
        assert_eq!(
            invocation.env,
            vec![(CMD_COMMAND_ENV.to_owned(), command.to_owned())]
        );
    }

    #[test]
    fn wsl_invocation_matches_documented_form() {
        let command = "npm run test:auth -- --watch=false";
        let invocation =
            build_invocation(&spec("wsl", "C:\\Users\\Pat\\projects\\core-api", command))
                .expect("invocation");
        assert_eq!(invocation.program, "wsl.exe");
        assert_eq!(
            invocation.args,
            vec![
                "-d",
                "Ubuntu-24.04",
                "--cd",
                "/mnt/c/Users/Pat/projects/core-api",
                "--",
                "bash",
                "-lc",
                command
            ]
        );
        assert_eq!(invocation.cwd, "C:\\Users\\Pat\\projects\\core-api");
    }

    #[test]
    fn bash_and_zsh_invocations_pass_command_as_single_argument() {
        for shell in ["bash", "zsh"] {
            let command = "printf '%s\\n' \"hello world\" && pwd";
            let invocation =
                build_invocation(&spec(shell, "/home/ada/app", command)).expect("invocation");
            assert_eq!(invocation.program, shell);
            assert_eq!(invocation.args, vec!["-lc", command]);
            assert_eq!(invocation.cwd, "/home/ada/app");
            assert!(invocation.env.is_empty());
        }
    }

    #[test]
    fn unix_shell_env_vars_go_through_invocation_env() {
        for shell in ["bash", "zsh"] {
            let mut item = spec(shell, "/home/ada/app", "echo \"$API_TOKEN\"");
            item.env_vars = vec![env(" API_TOKEN ", "s3cr3t &; value"), env("MODE", "test")];
            let invocation = build_invocation(&item).expect("invocation");
            assert_eq!(
                invocation.env,
                vec![
                    ("API_TOKEN".to_owned(), "s3cr3t &; value".to_owned()),
                    ("MODE".to_owned(), "test".to_owned()),
                ]
            );
            assert_eq!(
                invocation.args.last().map(String::as_str),
                Some("echo \"$API_TOKEN\"")
            );
        }
    }

    #[test]
    fn platform_shell_lists_and_availability_match_the_host() {
        if cfg!(windows) {
            assert_eq!(available_shells(), &["powershell", "cmd", "wsl"] as &[&str]);
            assert_eq!(default_shell(), "powershell");
            assert!(ensure_available("powershell").is_ok());
            assert!(ensure_available("wsl").is_ok());
            for unix_shell in ["bash", "zsh"] {
                assert!(ensure_available(unix_shell).is_err(), "{unix_shell}");
            }
        } else {
            assert_eq!(available_shells(), &["bash", "zsh"] as &[&str]);
            assert!(matches!(default_shell(), "bash" | "zsh"));
            assert!(ensure_available("bash").is_ok());
            assert!(ensure_available("zsh").is_ok());
            for windows_shell in ["powershell", "cmd", "wsl"] {
                assert!(ensure_available(windows_shell).is_err(), "{windows_shell}");
            }
        }
        assert!(ensure_available("fish").is_err());
        assert_eq!(shell_label("bash"), "Bash");
        assert_eq!(shell_label("zsh"), "Zsh");
        assert_eq!(shell_label("wsl"), "WSL");
    }

    #[test]
    fn wsl_path_conversion_handles_windows_and_unix_forms() {
        assert_eq!(
            to_wsl_path("C:\\Users\\Ada\\My App", "Ubuntu"),
            "/mnt/c/Users/Ada/My App"
        );
        assert_eq!(
            to_wsl_path("d:/work/project/", "Ubuntu"),
            "/mnt/d/work/project"
        );
        assert_eq!(to_wsl_path("C:\\", "Ubuntu"), "/mnt/c");
        assert_eq!(
            to_wsl_path("\\\\wsl$\\Ubuntu\\home\\ada\\repo", "Ubuntu"),
            "/home/ada/repo"
        );
        assert_eq!(
            to_wsl_path("\\\\wsl.localhost\\ubuntu-24.04\\srv\\app", "Ubuntu-24.04"),
            "/srv/app"
        );
        assert_eq!(to_wsl_path("/home/ada/repo", "Ubuntu"), "/home/ada/repo");
        assert_eq!(to_wsl_path("~/repo", "Ubuntu"), "~/repo");
        assert_eq!(
            to_wsl_path("\\\\wsl$\\Debian\\srv", "Ubuntu"),
            "\\\\wsl$\\Debian\\srv"
        );
    }

    #[test]
    fn invocation_rejects_missing_fields_and_unknown_shells() {
        assert!(build_invocation(&spec("powershell", "   ", "dir")).is_err());
        assert!(build_invocation(&spec("powershell", "C:\\dev", "   ")).is_err());
        assert!(build_invocation(&spec("fish", "C:\\dev", "dir")).is_err());

        let mut wsl = spec("wsl", "C:\\dev", "pwd");
        wsl.wsl_distro = "  ".to_owned();
        assert!(build_invocation(&wsl).is_err());
    }

    #[test]
    fn working_dir_validation_checks_local_folders() {
        let existing = std::env::temp_dir();
        let folder = existing.to_string_lossy().into_owned();
        assert!(validate_working_dir(&spec("powershell", &folder, "dir")).is_ok());

        let missing = existing.join("stickydev-folder-that-does-not-exist-42");
        let missing_text = missing.to_string_lossy().into_owned();
        assert!(validate_working_dir(&spec("cmd", &missing_text, "dir")).is_err());

        assert!(validate_working_dir(&spec("wsl", "C:\\does-not-matter", "pwd")).is_ok());
    }

    #[test]
    fn env_vars_go_through_invocation_env_for_every_shell() {
        let mut ps = spec("powershell", "C:\\dev\\app", "Write-Output $env:API_TOKEN");
        ps.env_vars = vec![env(" API_TOKEN ", "s3cr3t &; value")];
        let ps_invocation = build_invocation(&ps).expect("powershell invocation");
        assert_eq!(
            ps_invocation.env,
            vec![("API_TOKEN".to_owned(), "s3cr3t &; value".to_owned())]
        );
        assert_eq!(
            ps_invocation.args.last().map(String::as_str),
            Some("Write-Output $env:API_TOKEN")
        );

        let mut cmd = spec("cmd", "C:\\dev\\app", "echo %API_TOKEN%");
        cmd.env_vars = vec![env("API_TOKEN", "abc")];
        let cmd_invocation = build_invocation(&cmd).expect("cmd invocation");
        assert_eq!(
            cmd_invocation.env,
            vec![
                ("API_TOKEN".to_owned(), "abc".to_owned()),
                (CMD_COMMAND_ENV.to_owned(), "echo %API_TOKEN%".to_owned())
            ]
        );
        assert_eq!(cmd_invocation.args, vec!["/D", "/C", "%STICKYDEV_COMMAND%"]);

        let mut wsl = spec("wsl", "C:\\dev\\app", "echo \"$API_TOKEN\"");
        wsl.env_vars = vec![env("API_TOKEN", "abc"), env("MODE", "test")];
        let wsl_invocation = build_invocation(&wsl).expect("wsl invocation");
        assert!(wsl_invocation
            .env
            .contains(&("API_TOKEN".to_owned(), "abc".to_owned())));
        assert!(wsl_invocation
            .env
            .contains(&("MODE".to_owned(), "test".to_owned())));
        let wslenv = wsl_invocation
            .env
            .iter()
            .find(|(key, _)| key == WSL_ENV_FORWARD)
            .map(|(_, value)| value.clone())
            .expect("WSLENV");
        let entries: Vec<&str> = wslenv.split(':').collect();
        assert!(entries.contains(&"API_TOKEN"));
        assert!(entries.contains(&"MODE"));
        assert_eq!(
            wsl_invocation.args.last().map(String::as_str),
            Some("echo \"$API_TOKEN\"")
        );
    }

    #[test]
    fn env_validation_rejects_invalid_keys_duplicates_and_reserved_names() {
        assert!(normalize_env_vars(&[env("1BAD", "x")]).is_err());
        assert!(normalize_env_vars(&[env("BAD-KEY", "x")]).is_err());
        assert!(normalize_env_vars(&[env("", "x")]).is_err());
        assert!(normalize_env_vars(&[env("TOKEN", "a"), env("token", "b")]).is_err());
        assert!(normalize_env_vars(&[env("STICKYDEV_COMMAND", "x")]).is_err());
        assert!(normalize_env_vars(&[env("wslenv", "x")]).is_err());
        assert!(normalize_env_vars(&[env("TOKEN", "a\0b")]).is_err());
        assert!(normalize_env_vars(&[env("TOKEN", &"x".repeat(4001))]).is_err());
        let too_many: Vec<EnvVar> = (0..33)
            .map(|index| env(&format!("KEY_{index}"), "x"))
            .collect();
        assert!(normalize_env_vars(&too_many).is_err());

        let too_long_key = "K".repeat(129);
        assert!(normalize_env_vars(&[env(&too_long_key, "x")]).is_err());
        let mut invalid_spec = spec("powershell", "C:\\dev", "dir");
        invalid_spec.env_vars = vec![env("STICKYDEV_COMMAND", "oops")];
        assert!(build_invocation(&invalid_spec).is_err());
    }

    #[test]
    fn merge_wslenv_preserves_existing_entries_and_dedupes() {
        assert_eq!(merge_wslenv(None, &["A", "B"]), "A:B");
        assert_eq!(merge_wslenv(Some("PATH/u:A"), &["A", "B"]), "PATH/u:A:B");
        assert_eq!(merge_wslenv(Some("  "), &["A"]), "A");
    }
}
