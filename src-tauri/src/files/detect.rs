use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DetectedFile {
    pub mime_type: String,
    pub kind: &'static str,
}

fn kind_from_mime(mime: &str) -> &'static str {
    let mime = mime.to_ascii_lowercase();
    if mime == "application/pdf" {
        "pdf"
    } else if mime.starts_with("image/") {
        "image"
    } else if mime == "text/markdown" || mime == "text/x-markdown" {
        "markdown"
    } else if mime == "text/csv" {
        "csv"
    } else if matches!(
        mime.as_str(),
        "application/json"
            | "text/javascript"
            | "application/javascript"
            | "text/typescript"
            | "text/html"
            | "text/css"
            | "text/x-rust"
            | "text/x-python"
            | "text/x-powershell"
            | "text/x-csharp"
            | "text/x-c++"
            | "text/x-java"
            | "text/x-go"
            | "text/x-dockerfile"
            | "application/x-sh"
            | "application/sql"
            | "application/yaml"
            | "application/toml"
    ) {
        "code"
    } else if mime.starts_with("text/") {
        "text"
    } else {
        "other"
    }
}

fn extension_mime(extension: &str) -> Option<(&'static str, &'static str)> {
    let lower = extension.to_ascii_lowercase();
    let result = match lower.as_str() {
        "md" | "markdown" | "mdown" | "mkd" => ("text/markdown", "markdown"),
        "csv" => ("text/csv", "csv"),
        "ts" | "tsx" | "mts" | "cts" => ("text/typescript", "code"),
        "js" | "jsx" | "mjs" | "cjs" => ("text/javascript", "code"),
        "json" => ("application/json", "code"),
        "rs" => ("text/x-rust", "code"),
        "py" => ("text/x-python", "code"),
        "sh" | "bash" | "zsh" => ("application/x-sh", "code"),
        "ps1" | "psm1" | "psd1" => ("text/x-powershell", "code"),
        "sql" => ("application/sql", "code"),
        "html" | "htm" => ("text/html", "code"),
        "css" => ("text/css", "code"),
        "yml" | "yaml" => ("application/yaml", "code"),
        "toml" => ("application/toml", "code"),
        "cs" => ("text/x-csharp", "code"),
        "c" | "h" | "cc" | "cpp" | "cxx" | "hpp" => ("text/x-c++", "code"),
        "java" => ("text/x-java", "code"),
        "go" => ("text/x-go", "code"),
        "txt" | "text" | "log" | "ini" | "cfg" | "conf" => ("text/plain", "text"),
        _ => return None,
    };
    Some(result)
}

pub fn detect_file(path: &Path, bytes: &[u8]) -> DetectedFile {
    if let Some(info) = infer::get(bytes) {
        let mime = info.mime_type().to_owned();
        let kind = kind_from_mime(&mime);
        return DetectedFile {
            mime_type: mime,
            kind,
        };
    }

    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    let lower_name = file_name.to_ascii_lowercase();
    if lower_name == "dockerfile" || lower_name.starts_with("dockerfile.") {
        return DetectedFile {
            mime_type: "text/x-dockerfile".to_owned(),
            kind: "code",
        };
    }
    if lower_name.starts_with(".env") {
        return DetectedFile {
            mime_type: "text/plain".to_owned(),
            kind: "text",
        };
    }

    if let Some(extension) = path.extension().and_then(|ext| ext.to_str()) {
        if let Some((mime, kind)) = extension_mime(extension) {
            return DetectedFile {
                mime_type: mime.to_owned(),
                kind,
            };
        }
        if let Some(mime) = mime_guess::from_ext(extension).first_raw() {
            return DetectedFile {
                mime_type: mime.to_owned(),
                kind: kind_from_mime(mime),
            };
        }
    }

    DetectedFile {
        mime_type: "application/octet-stream".to_owned(),
        kind: "other",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn magic_bytes_override_a_misleading_extension() {
        let png = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13];
        let detected = detect_file(Path::new("screenshot.txt"), &png);
        assert_eq!(detected.kind, "image");
        assert_eq!(detected.mime_type, "image/png");

        let pdf = b"%PDF-1.7\n1 0 obj\n";
        let detected = detect_file(Path::new("renamed.txt"), pdf);
        assert_eq!(detected.kind, "pdf");
        assert_eq!(detected.mime_type, "application/pdf");
    }

    #[test]
    fn extension_fallback_classifies_text_markdown_csv_and_code() {
        let cases = [
            ("notes.md", "text/markdown", "markdown"),
            ("export.csv", "text/csv", "csv"),
            ("app.ts", "text/typescript", "code"),
            ("main.rs", "text/x-rust", "code"),
            ("deploy.ps1", "text/x-powershell", "code"),
            ("build.sh", "application/x-sh", "code"),
            ("Dockerfile", "text/x-dockerfile", "code"),
            ("readme.txt", "text/plain", "text"),
            (".env.local", "text/plain", "text"),
        ];
        for (name, mime, kind) in cases {
            let detected = detect_file(Path::new(name), b"plain bytes");
            assert_eq!(detected.mime_type, mime, "{name} mime");
            assert_eq!(detected.kind, kind, "{name} kind");
        }
    }

    #[test]
    fn image_extensions_fall_back_to_image_kind() {
        let detected = detect_file(Path::new("diagram.png"), b"not a real png");
        assert_eq!(detected.kind, "image");
        assert_eq!(detected.mime_type, "image/png");
    }

    #[test]
    fn unknown_binary_falls_back_to_other() {
        let detected = detect_file(Path::new("archive.bin"), &[0, 1, 2, 3, 4, 5]);
        assert_eq!(detected.kind, "other");
        assert_eq!(detected.mime_type, "application/octet-stream");
    }
}
