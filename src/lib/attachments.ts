import { CODE_LANGUAGES, type Attachment, type AttachmentKind } from "../types";

export const ATTACHMENT_KIND_ICONS: Record<AttachmentKind, string> = {
  image: "image",
  pdf: "picture_as_pdf",
  markdown: "description",
  code: "code",
  text: "article",
  csv: "table_chart",
  other: "insert_drive_file",
};

export const ATTACHMENT_KIND_LABELS: Record<AttachmentKind, string> = {
  image: "Image",
  pdf: "PDF",
  markdown: "Markdown",
  code: "Code",
  text: "Text",
  csv: "CSV table",
  other: "File",
};

export function attachmentIconClass(kind: AttachmentKind): string {
  switch (kind) {
    case "markdown":
    case "code":
    case "csv":
      return "text-primary";
    case "pdf":
      return "text-tertiary";
    case "image":
    case "text":
    case "other":
      return "text-on-surface-variant";
  }
}

export function languageForFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower === "dockerfile" || lower.startsWith("dockerfile.")) {
    return "dockerfile";
  }
  if (lower.startsWith(".env")) {
    return "text";
  }
  const dot = lower.lastIndexOf(".");
  const extension = dot >= 0 ? lower.slice(dot + 1) : "";
  const map: Record<string, string> = {
    ts: "typescript",
    tsx: "typescript",
    mts: "typescript",
    cts: "typescript",
    js: "javascript",
    jsx: "javascript",
    mjs: "javascript",
    cjs: "javascript",
    sh: "bash",
    bash: "bash",
    zsh: "bash",
    ps1: "powershell",
    psm1: "powershell",
    psd1: "powershell",
    sql: "sql",
    json: "json",
    rs: "rust",
    py: "python",
    md: "markdown",
    markdown: "markdown",
    mdown: "markdown",
    mkd: "markdown",
    html: "html",
    htm: "html",
    css: "css",
    yml: "yaml",
    yaml: "yaml",
    toml: "toml",
    cs: "csharp",
    c: "cpp",
    h: "cpp",
    cc: "cpp",
    cpp: "cpp",
    cxx: "cpp",
    hpp: "cpp",
    java: "java",
    go: "go",
  };
  return map[extension] ?? "text";
}

export function codeLanguageLabel(filename: string): string {
  const language = languageForFilename(filename);
  return CODE_LANGUAGES.find((item) => item.value === language)?.label ?? "Plain text";
}

export function attachmentModeLabel(mode: "copy" | "link"): string {
  return mode === "copy" ? "Copied into StickyDev" : "Linked by path";
}

export function attachmentRevision(attachment: Attachment): string {
  return [
    attachment.mode,
    attachment.sourcePath,
    attachment.sizeBytes,
    attachment.mimeType,
    attachment.kind,
  ].join(":");
}
