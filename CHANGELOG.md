# Changelog

All notable changes to StickyDev are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-28

### Added

- Command groups: create named groups per note, order saved commands as numbered steps, run a group in sequence in a terminal tab or new window, launch all-application groups with a single Launch button, and collapse or expand groups with a header chevron. Groups and step order are included in backups.
- Installed application commands that discover Start Menu shortcuts on Windows, `.app` bundles on macOS, and `.desktop` entries on Linux, store the application path and PNG icon, show the icon in command lists, sticky windows, and dialogs, and launch applications outside StickyDev after confirmation.
- **Browse** in the Installed application tab to pick an application that is not in the discovered list. StickyDev validates the file, derives its name, and stores its icon.
- Application steps inside command groups, including all-application groups with a single Launch button.
- Application runs in command history with run mode `app`, path, and unavailable exit code.
- Icon-only Run button on command rows in floating sticky windows that opens or focuses the main window and runs the command after the usual confirmation.

### Changed

- Closing a terminal tab checks whether its process is still running and asks for confirmation before stopping and closing it.
- Sticky windows update in place when notes and commands change in the main window, and close when their note is deleted.
- Applications open through the operating system's default open handler, like opening them from the desktop. Environment variables still use the child process launcher so they reach the process.
- Release builds embed the updater public key and check `https://github.com/hadyjsc/sticky-dev/releases/latest/download/latest.json`, so the startup check and **Check for updates** in Settings can find, download, verify, and install new releases. Development runs use the `dev.stickydev.desktop.dev` identifier with the same update endpoint and key.
- Schema v10 adds `command_groups` and step ordering. Schema v11 rebuilds `commands` and `command_runs` for application commands while keeping existing shell commands and fixtures upgrading cleanly. Schema v12 repairs databases stamped as v11 without a full rebuild and allows `run_mode = 'app'`.
- Encrypted backups now include command groups, step order, application paths, and icons.

### Fixed

- Saving an application command no longer fails with `CHECK constraint failed: shell IN ('powershell', 'cmd', 'wsl', 'bash', 'zsh')` on databases created by a build that stamped schema v11 without rebuilding the command tables. Schema v12 repairs those databases and allows application run history rows.

## [1.0.0] - 2026-12-22

First public release of StickyDev.

### Added

- Projects and notes with colors, inline title editing, autosave, pinning, drag and keyboard reorder, move note, archive, restore, and confirmation-based delete.
- Optional long-form rich-text note content with a WYSIWYG editor: paragraph and heading styles, bold, italic, underline, strikethrough, bullet, numbered, and checklist blocks, indent and outdent, hyperlinks, symbol picker, auto-linked URLs, undo and redo, and autosave up to 100,000 characters.
- Clear formatting action that removes headings, marks, lists, links, and quotes from the selection and resets content to plain paragraphs at default editor spacing.
- Resizable tables with optional header rows and header columns, icon-only contextual actions for adding, deleting, merging, splitting, and toggling headers, and drag or Shift-click cell range selection with highlighted selected cells and range merge.
- Compact note detail tabs for Todos, Code, Files, and Commands with item counts and arrow-key navigation.
- Markdown todo checklists with open and done states, markdown descriptions, list formatting controls, and independent in-content checklist blocks inside note content.
- Per-item sticky visibility toggles for todos, code snippets, attachments, and commands, saved with each item and included in backups.
- Floating sticky windows, up to 20 per note, with live sync, transparent frameless windows, native drag, resize grip, per-slot geometry and pin state, rich rendered note content, read-only checklists, horizontally scrolling tables, and compact attachment and command rows.
- Distinct outlined and filled pin icons for unpinned and pinned notes and sticky windows.
- Code snippets with language selection, Shiki highlighting, collapse and copy controls, and drag or keyboard reorder.
- Attachments by copied file or linked path, type detection, image, PDF, Markdown, code, text, CSV, and system default viewers, rename, relink for linked files, and reorder.
- Saved shell commands for PowerShell, cmd, WSL, Bash, and Zsh with working folders, per-command environment variables, explicit confirmation, per-note trust, and run in terminal tab or new window.
- Terminal dock with multiple PTY tabs, Stop, Restart, preserved scrollback, literal search, Copy selection, Clear, and persisted font size and scrollback.
- Per-note command run history with environment snapshots, run mode, status, timestamps, and exit codes.
- Note templates, three built-in templates, custom template save and delete, quick capture with remembered project, tray menu, and opt-in global capture shortcut.
- Encrypted `.stn` backup export with mandatory passphrase, Argon2id and ChaCha20-Poly1305 encryption, authenticated header, and in-memory decryption and validation on import.
- Legacy backup import for `.json` and `.sdev` files, whole-workspace replacement after a `pre-import` snapshot, and validation summaries that include run history.
- Transactional SQLite migrations with pre-migration snapshots, integrity and foreign-key checks, automatic restore on failure, and a downgrade guard, including schema v9 for per-item sticky visibility and fixture upgrade coverage from v1 through v8.
- Dark, light, and high contrast themes, six light theme palettes (Amber, Sage, Cobalt, Rose, Violet, and Slate), system contrast and forced-colors handling, and contrast token tests.
- Settings for appearance palette, terminal font size, scrollback, default shell, default working folder, sticky always-on-top default, global shortcut, and update status.
- Signed update flow with staged confirmations, download progress, updater signature verification, pre-update snapshot, Windows Authenticode signing and verification scripts, release manifest generation, and a three-OS CI verify matrix with Windows E2E and platform bundle jobs.
- Safe link allowlist for `http`, `https`, and `mailto`, keyboard shortcuts dialog, Data and project menu keyboard navigation, and native file pickers with minimal Tauri capabilities.
- Unit, component, Rust, and Windows CDP end-to-end test suites covering core data flows, rich-text editing and tables, sticky windows, themes, backups, and security behavior.

### Changed

- Backup export now always writes an encrypted `.stn` file with a required passphrase; plain JSON export was removed from the UI and backend command.
- Import accepts `.stn`, `.sdev`, and `.json` files and detects encrypted `.stn` and `.sdev` contents before prompting for a passphrase.
- Floating sticky windows hide section headings and render only the items enabled with their visibility toggles, with an explicit empty state when everything is hidden.
- Header column toggling updates body cells for the selected column while preserving the header row.
- Release documentation was consolidated for 1.0.0: the README reflects current behavior, internal planning documents were removed, and maintainer guidance lives in `AGENTS.md`.
- Version metadata across the frontend, Rust workspace, lockfiles, and Tauri config is synchronized at 1.0.0.

### Security

- Disabled the WebView right-click context menu, including Save as, Print, More tools, and Inspect, across the main, sticky, and quick-capture windows.
- Backup passphrases are never stored or logged and cannot be recovered; exported backup bytes do not expose plaintext JSON or workspace strings.
- Commands never start automatically, show shell, folder, command, and environment details before the first run in a note, and pass environment variables through the process environment rather than command text.
- Raw HTML in markdown stays disabled, legacy markdown converts to sanitized HTML, and disallowed link schemes are blocked.

### Fixed

- Archiving or restoring a note updates the notes list, counts, selection, and cached note data immediately.
- Quick search keeps its focus outline visible and uses a full-opacity primary focus ring.
- Terminal search keeps Copy enabled after cycling back to the same match.
- Dialogs ignore stale native close events when quickly reopened after cancellation.
- Sticky window pin state and per-item visibility stay in sync with the main window and backups.
