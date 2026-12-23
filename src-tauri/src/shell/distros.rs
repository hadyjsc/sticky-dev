#[cfg(windows)]
use std::process::{Command, Stdio};

use crate::error::{AppError, AppResult};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[tauri::command]
pub fn list_wsl_distros() -> AppResult<Vec<String>> {
    #[cfg(not(windows))]
    {
        Err(AppError::Validation(
            "WSL is only available on Windows.".to_owned(),
        ))
    }

    #[cfg(windows)]
    {
        let output = Command::new("wsl.exe")
            .args(["-l", "-q"])
            .stdin(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|error| AppError::Validation(format!("Could not start WSL: {error}")))?;

        let stdout = decode_wsl_output(&output.stdout);
        let stderr = decode_wsl_output(&output.stderr);
        let distros = parse_wsl_distros_text(&stdout);
        if !distros.is_empty() {
            return Ok(distros);
        }
        if output.status.success() || is_wsl_availability_message(&stdout, &stderr) {
            return Ok(Vec::new());
        }
        let detail = first_non_empty_line(&stderr)
            .or_else(|| first_non_empty_line(&stdout))
            .unwrap_or_else(|| "WSL returned an error.".to_owned());
        Err(AppError::Validation(format!(
            "Could not list WSL distributions: {detail}"
        )))
    }
}

#[cfg(any(windows, test))]
fn decode_wsl_output(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return String::new();
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        return decode_utf16le(rest);
    }
    if bytes.len().is_multiple_of(2) && bytes.as_chunks::<2>().0.iter().any(|pair| pair[1] == 0) {
        return decode_utf16le(bytes);
    }
    String::from_utf8_lossy(bytes).replace('\u{feff}', "")
}

#[cfg(any(windows, test))]
fn decode_utf16le(bytes: &[u8]) -> String {
    let units: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| u16::from_le_bytes(*pair))
        .collect();
    String::from_utf16_lossy(&units).replace('\u{feff}', "")
}

#[cfg(any(windows, test))]
fn parse_wsl_distros_text(text: &str) -> Vec<String> {
    let mut distros = Vec::new();
    for raw_line in text.lines() {
        let line = raw_line
            .trim_matches(|ch: char| ch == '\0' || ch.is_whitespace())
            .trim_start_matches('\u{feff}');
        if line.is_empty() || is_wsl_diagnostic_line(line) {
            continue;
        }
        if !distros.iter().any(|existing| existing == line) {
            distros.push(line.to_owned());
        }
    }
    distros
}

#[cfg(any(windows, test))]
fn is_wsl_diagnostic_line(line: &str) -> bool {
    let lower = line.to_ascii_lowercase();
    lower.contains("windows subsystem for linux")
        || lower.contains("no installed distributions")
        || lower.contains("wsl --install")
        || lower.contains("optional component")
        || lower.starts_with("wsl:")
}

#[cfg(any(windows, test))]
fn is_wsl_availability_message(stdout: &str, stderr: &str) -> bool {
    [stdout, stderr]
        .into_iter()
        .flat_map(|text| text.lines())
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .all(is_wsl_diagnostic_line)
}

#[cfg(any(windows, test))]
fn first_non_empty_line(text: &str) -> Option<String> {
    text.lines()
        .map(|line| line.trim_matches(|ch: char| ch == '\0' || ch.is_whitespace()))
        .find(|line| !line.is_empty())
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utf16le(text: &str) -> Vec<u8> {
        text.encode_utf16().flat_map(u16::to_le_bytes).collect()
    }

    #[test]
    fn wsl_output_decoding_handles_utf16le_without_bom_and_utf8() {
        let mut bytes = utf16le("Ubuntu-24.04\r\nDebian\r\n");
        assert_eq!(
            parse_wsl_distros_text(&decode_wsl_output(&bytes)),
            vec!["Ubuntu-24.04", "Debian"]
        );

        let mut with_bom = vec![0xFF, 0xFE];
        with_bom.extend(utf16le("Ubuntu\r\n"));
        assert_eq!(
            parse_wsl_distros_text(&decode_wsl_output(&with_bom)),
            vec!["Ubuntu"]
        );

        bytes = b"Ubuntu\nDebian\n".to_vec();
        assert_eq!(
            parse_wsl_distros_text(&decode_wsl_output(&bytes)),
            vec!["Ubuntu", "Debian"]
        );
    }

    #[test]
    fn wsl_output_parser_drops_blank_lines_duplicates_and_messages() {
        let text = "\r\nUbuntu\r\nUbuntu\r\nWindows Subsystem for Linux has no installed distributions.\r\nInstall with: wsl --install\r\nDebian\r\n";
        assert_eq!(parse_wsl_distros_text(text), vec!["Ubuntu", "Debian"]);
        assert!(parse_wsl_distros_text(
            "Windows Subsystem for Linux has no installed distributions.\r\n"
        )
        .is_empty());
    }
}
