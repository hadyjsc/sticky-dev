<!-- antislop:start -->
## antislop
For UI, copy, people, mobile layout, code comments, or a pixel clone from a reference, read these installed skill files directly (use these paths even if a same-named global skill exists):
- Core filter, UI, copy, or code comments: `antislop`: `.cline/skills/antislop/SKILL.md`
- UI / visual: `antislop-ui`: `.cline/skills/antislop-ui/SKILL.md`
- Code comments: `antislop-code`: `.cline/skills/antislop-code/SKILL.md`
Before starting UI, web, copy, or code comment work, follow the core's "Two Usage Modes" section in strict order: explicit session instruction first, then global preference, then ask. A session instruction always wins. For a resolved mode, say `antislop active: <mode> (session override).` or `antislop active: <mode> (global preference).` once before presenting findings or making edits, using the actual mode and source. Acknowledging the user's request without naming the source does not replace this notice. For a task with no UI, copy, interface, or comment surface, do not load or apply antislop and do not ask the mode question.
Only an explicit choice of antislop during or after selects a session mode. A request to review, audit, or avoid file edits does not select a mode; read the global preference in that case. Another skill's mode does not select antislop's mode.
If the mode is unresolved, ask during/after and end the response; wait for the answer before any UI review, planning, or concept. For read-only tasks, put the active-mode notice only at the start of the final answer, never in progress messages. For editing tasks, announce before the first edit and omit it from the final answer.
To update antislop later: `npx antislop-ai --update`, or run `npx antislop-ai` and pick Overwrite them.
<!-- antislop:end -->

# StickyDev maintainer guide

This file is the single source of truth for anyone maintaining StickyDev, including AI agents and external tools. Read it before changing code. User-facing behavior lives in `README.md`, release history lives in `CHANGELOG.md`, and visual rules live in `design/stickydev_design_system.md`.

## Product and stack

StickyDev is a local-first desktop sticky-notes and project manager for developers.

- Frontend: React 19, TypeScript 7, Vite 8, Tailwind CSS 4, TipTap 3, xterm.js, Shiki, pdf.js, Vitest, and Testing Library.
- Backend: Rust, Tauri 2, SQLite through rusqlite with bundled SQLite, portable-pty, Argon2id, and ChaCha20-Poly1305.
- Targets: Windows 10/11, macOS, and Linux. Shell choices follow the host platform.
- Current release line: `1.1.0`, schema version `12`, backup format version `1`.
- App identifier: `dev.stickydev.desktop`.

## Non-negotiable guardrails

- Never stage, commit, print, or copy secrets. The repo-root `~/` folder contains local signing material (`~/.tauri/stickydev.key` and `.pub`), is ignored by git, and must stay untracked.
- Never commit `src-tauri/tauri.release.conf.json`, certificate files, updater private keys, passphrases, or `TAURI_SIGNING_PRIVATE_KEY` values.
- Preserve the checked-in updater `pubkey` and GitHub releases endpoint in `src-tauri/tauri.conf.json` when editing the file. The pubkey matches the local signing key kept outside the repository at `C:\Users\Avows\Documents\HES\key\stickydev.key` (minisign key ID `694F0174BFFB2B18`); never copy that private key into the repo or print its contents. `src-tauri/tauri.dev.conf.json` overrides only the identifier to `dev.stickydev.desktop.dev`, so dev runs use the same updater public key and endpoint as release builds.
- Do not publish internal planning, audit, localization, or design-notes documents. `docs/` intentionally contains only `RELEASE_NOTES_TEMPLATE.md`, which `scripts/release-notes.mjs` requires.
- Keep the five version locations synchronized through `npm run bump:version <version>`: `package.json`, root entries in `package-lock.json`, `src-tauri/Cargo.toml`, the `stickydev` package in `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`. The script does not edit `CHANGELOG.md` or create commits and tags.
- Ask the user before terminating or closing a StickyDev process they may have running, and before actions with shared or irreversible impact. Local edits and tests are fine.
- Use no em dashes in UI copy, documentation, or comments. Keep copy direct and specific.
- Read the installed antislop skill files listed above before UI, copy, comment, or layout work, and follow their mode rules.

## Repository map

| Area | Primary files |
| --- | --- |
| Frontend entry and context menu | `src/main.tsx`, `src/lib/contextMenu.ts` |
| Workspace state and IPC bindings | `src/state/workspace.tsx`, `src/lib/api.ts`, `src/types.ts` |
| Note detail and rich text | `src/components/NoteDetail.tsx`, `NoteContentSection.tsx`, `RichTextToolbar.tsx`, `src/lib/noteContent.ts` |
| Note item sections and sticky toggles | `src/components/TodoSection.tsx`, `CodeSection.tsx`, `AttachmentsSection.tsx`, `CommandsSection.tsx`, `StickyVisibilityToggle.tsx` |
| Command groups | `src-tauri/src/db/command_groups.rs`, `src-tauri/migrations/0010_command_groups.sql`, `src/components/RunCommandGroupDialog.tsx`, `src/lib/commandSequence.ts` |
| Application commands | `src-tauri/src/apps.rs`, `src-tauri/migrations/0011_app_commands.sql`, `src-tauri/migrations/0012_repair_app_command_constraints.sql`, `src/lib/commands.ts` |
| Sticky windows | `src-tauri/src/sticky.rs`, `src-tauri/src/db/sticky_windows.rs`, `src/components/StickyApp.tsx`, `src/components/CommandRunBridge.tsx`, `src-tauri/capabilities/sticky.json` |
| Tray, quick capture, shortcut | `src-tauri/src/tray.rs`, `quick_capture.rs`, `shortcuts.rs`, `src/components/QuickCaptureApp.tsx`, `src-tauri/capabilities/quick-capture.json` |
| Schema and migrations | `src-tauri/migrations/0001` through `0012`, `src-tauri/src/db/mod.rs`, `src-tauri/tests/fixtures/v1.db` through `v8.db` |
| Database queries and models | `src-tauri/src/db/*.rs`, `src-tauri/src/models.rs` |
| Backups and encryption | `src-tauri/src/backup.rs`, `src-tauri/src/encryption.rs`, `src/components/DataMenu.tsx`, `PassphraseDialog.tsx` |
| Shells, WSL, terminal, run history | `src-tauri/src/shell/`, `src-tauri/src/terminal/`, `src/state/terminal.tsx`, `src/components/TerminalDock.tsx`, `RunCommandDialog.tsx` |
| Settings | `src-tauri/src/settings.rs`, `src/components/SettingsDialog.tsx` |
| Updates and release tooling | `src-tauri/src/update.rs`, `src/state/updater.ts`, `UpdateDialog.tsx`, `scripts/bump-version.mjs`, `release-config.mjs`, `release-notes.mjs`, `verify-windows-signatures.ps1` |
| Themes and accessibility | `src/state/theme.tsx`, `src/styles/tokens.css`, `src/styles/index.css`, `src/styles/contrast.test.ts`, `src/lib/menuKeyboard.ts`, `src/lib/highlight.ts` |
| End-to-end harness | `scripts/e2e.mjs` |

## Commands

```bash
npm install
npm run tauri:dev

# Verification
npm run format
npm run build
npm test
node scripts/bump-version.mjs --check
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml

# Release executable and E2E (Windows)
npm run tauri build -- --no-bundle
npm run test:e2e
```

- `npm run tauri:dev` merges `src-tauri/tauri.dev.conf.json`, which overrides the identifier to `dev.stickydev.desktop.dev`, so dev runs use separate app data and WebView2 folders from an installed release build. Release builds keep `dev.stickydev.desktop`.
- `npm run format` is a Prettier check. Use `npm run format:fix` or `npx prettier --write <paths>` to rewrite files.
- `npm test` runs Vitest once. Run focused files with `npx vitest run src/components/NoteContentSection.test.tsx`.
- `scripts/e2e.mjs` drives the release executable through WebView2 DevTools. It temporarily moves aside `%APPDATA%\dev.stickydev.desktop` and `%LOCALAPPDATA%\dev.stickydev.desktop`, so close any running StickyDev window first and ask before stopping processes. Set `STICKYDEV_E2E_EXE` to test another executable path.
- E2E is Windows-only. It does not automate native Windows file pickers, installers, tray menu, global shortcut, signed update handoff, or macOS/Linux desktops.

## Architecture and data flow

- The frontend calls Rust only through Tauri commands wrapped in `src/lib/api.ts`; every new command must be registered in `invoke_handler` in `src-tauri/src/lib.rs`.
- `src/state/workspace.tsx` owns workspace collections, optimistic patches, debounced autosave queues, cross-window sync events, and rollback on save failure. Keep UI-only state local and persisted model state in Rust.
- SQLite lives at `<app data dir>/stickydev.db`; copied attachments live in `attachments/`, snapshots in `backups/`, and settings in `settings.json`.
- Schema migrations in `src-tauri/src/db/mod.rs` run in single transactions after a `VACUUM INTO` snapshot. Migrations are forward-only, perform integrity and foreign-key checks, restore the snapshot on failure, and refuse a database whose `user_version` is newer than the app.
- Schema v10 adds `command_groups` for named per-note groups and adds `group_id` and `group_order` to `commands` for ordered steps. Schema v11 rebuilds `commands` and `command_runs` so shell checks apply only to `kind = 'shell'` rows and adds `app_path` and `app_icon` for application commands. Schema v12 rebuilds both tables again to repair databases stamped v11 by a build that added the application columns with `ALTER TABLE` and kept the shell-only `CHECK` constraints, and allows `run_mode = 'app'`. Old fixtures upgrade with zero groups, ungrouped shell commands, and empty application fields. Fixtures cover v1 through v8 and must keep upgrading cleanly to the latest schema.
- Sticky windows are separate Tauri windows that read the same workspace data, filter each item by `showOnSticky`, omit section headings, and sync edits live with the main window through `workspace-changed` refreshes. `open_sticky_note` focuses an existing sticky window for the note instead of creating another slot. Note and project deletion broadcast a note change and close related sticky windows; `close_sticky_window` lets a sticky window close itself if its note disappears from the refreshed workspace. Visible command rows include an icon-only Run button that calls `run_command_in_main`; Rust validates sticky-note ownership, opens or focuses main, queues the command ID in `AppState`, and emits `sticky-run-command`. `CommandRunBridge` inside `TerminalProvider` drains pending IDs and either runs trusted commands in the terminal dock or shows `RunCommandDialog` for untrusted notes.

### Adding a schema or backup change

1. Add `src-tauri/migrations/00NN_name.sql` and register it in `MIGRATIONS` in `src-tauri/src/db/mod.rs`.
2. Update Rust models and queries, `src/types.ts`, `src/lib/api.ts`, and `src/state/workspace.tsx` as needed.
3. Add `#[serde(default)]` on new backup fields so older backups remain importable. Update backup export, validation, summary counts, and round-trip tests. Bump `BACKUP_FORMAT_VERSION` only for an incompatible envelope change.
4. Generate a fixture for the previous schema if appropriate with `src-tauri/examples/make_fixtures.rs`, register it in `FIXTURES`, and assert old rows survive the upgrade.
5. Run Rust migration, backup, and persistence tests, then the full verification suite.

### Backups and encryption

- Every export now requires a passphrase. `.stn` is the default and only exported backup file.
- Export files contain the same validated `BackupFile` payload as legacy backups, encrypted with the `STICKYDEV-ENC-1` container: 15-byte magic, random 16-byte salt, random 12-byte nonce, then ChaCha20-Poly1305 ciphertext and tag. Header bytes are authenticated as additional data.
- Key derivation is Argon2id with 64 MiB memory, 3 iterations, and 1 lane. Passphrases must be at least 8 characters and at most 1024 bytes, are never stored or logged, and cannot be recovered.
- Import accepts `.stn`, `.sdev`, and `.json`, detects encrypted contents with `backup_is_encrypted`, decrypts and validates in memory, shows a summary, writes a `pre-import` snapshot, and replaces the whole workspace only after confirmation.
- Plain `.json` and `.sdev` backups remain supported for import only. Test-only helpers may create plain fixtures for legacy import tests.
- Backup payloads include `commandGroups`, `commands.groupId` / `groupOrder`, `commands.kind` / `appPath` / `appIcon`, and `commandRuns.kind` / `appPath`. Older backups without those fields import with an empty group list, ungrouped shell commands, and empty application fields. Validation checks group IDs, note ownership, titles, timestamps, step order references, command kinds, app paths, and PNG icon data URLs.

### Command execution and security

- Saved commands never run automatically. Every run requires an explicit click, including the icon-only Run button on floating sticky command rows. That handoff preserves the untrusted-note confirmation dialog in the main window before `start_terminal` runs. The first run in an untrusted note opens a confirmation dialog showing shell, folder, command text, and environment variables.
- Command groups run in sequence only after an explicit click. On untrusted notes the confirmation dialog lists every step in order, and per-note trust skips later group dialogs. Steps run through `runSequence` so the next step starts only after the previous terminal tab, new window, or application launch finishes. A failed step stops later steps, leaves already-opened terminals or windows running, and reports the failed step and reason. Group cards default expanded and include a header chevron to collapse or expand their steps and add-command control while keeping header actions available. All-application groups show a single Launch button.
- Command text is passed as one argument to the selected shell; environment variables travel through the child process environment, never concatenated into command text. `STICKYDEV_COMMAND` and `WSLENV` are reserved names.
- Application commands use `kind = 'app'`, store a validated existing path in `app_path` (and mirror it in `command_text`), keep shell fields empty, and may store a PNG data URL in `app_icon` (max 256 KiB). `list_installed_apps` discovers Start Menu shortcuts on Windows, `.app` bundles on macOS, and `.desktop` entries on Linux, caches results in memory, and rescans when `refresh` is true. The Installed application tab also has a Browse button that opens the native file dialog with platform filters and calls `inspect_app`, which validates the picked path is an application target (`.exe`, `.lnk`, `.bat`, `.cmd`, `.msc` on Windows; `.app` bundle or executable on macOS; `.desktop` or executable on Linux), derives its name, and extracts its icon. `run_app_command` launches outside the terminal, records a run with mode `app` and status `launched`, and validates the path again. With no environment variables it opens through `tauri_plugin_opener::open_path` (OS default handler); with environment variables it uses the per-platform child-process launcher because the opener cannot pass them. Shell launch paths reject application commands.
- Keep Tauri capabilities minimal: main has native open/save dialogs and events, sticky has events and window drag, quick capture has events only. Do not add filesystem, shell, or updater permissions to the frontend.
- External links allow only `http`, `https`, and `mailto`. Attachment opening and data-folder opening are restricted to known saved paths and the app data folder.
- Keep the strict CSP in `src-tauri/tauri.conf.json`, disable raw HTML in markdown, and keep note content display sanitized.
- The WebView right-click context menu is intentionally disabled by `disableContextMenu()` in `src/main.tsx` for all app windows. Do not remove it unless the product requirement changes.

### Editor, tables, and UI conventions

- The note editor is TipTap with `StarterKit`, `TaskList`, `TaskItem`, resizable `TableKit`, `CharacterCount`, and `Placeholder`. Clear formatting uses `unsetAllMarks().clearNodes()` so pasted content resets to default paragraphs.
- Table cell ranges use ProseMirror `CellSelection` (drag or Shift-click). Selected cells are styled by `.rich-editor-content .selectedCell::after` with a primary tint and border plus a forced-colors fallback. The custom Header column action converts body cells in the selected column between `tableHeader` and `tableCell` while preserving the header row.
- Icon-only toolbar controls must keep accessible `aria-label` and `title` text. Use Material Symbols icons and set `FILL` variation when a stateful icon (pins, task checkboxes) changes between outlined and filled.
- Follow `design/stickydev_design_system.md`: Modern Technical Minimalism, 4px/8px rhythm, tonal surfaces, hover and focus transitions only, and tokens from `src/styles/tokens.css`. Light theme palettes are Amber, Sage, Cobalt, Rose, Violet, and Slate; dark and high contrast keep their own palettes.
- Note detail groups Todos, Code, Files, and Commands into tabs with counts and roving arrow-key focus. Sticky visibility is controlled by per-item eye buttons in each section and persisted as `showOnSticky`.
- Closing a terminal tab checks `terminal_is_running` first. Running or starting tabs open a confirmation dialog showing the command and folder; confirming stops the process before removing the tab, and canceling or a stop failure keeps the tab open.

## Testing expectations

- Add or update unit or component tests for every behavior change. Frontend tests use Vitest, jsdom, Testing Library, and `userEvent`. Rust tests live beside modules and cover database, backup, encryption, shell, settings, and update logic.
- For UI behavior that cannot be covered in jsdom, extend `scripts/e2e.mjs` and run the release build and E2E suite.
- Before reporting a release or substantial change as complete, run:
  1. `npm run format`
  2. `npm test`
  3. `npm run build`
  4. `node scripts/bump-version.mjs --check`
  5. `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
  6. `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
  7. `cargo test --manifest-path src-tauri/Cargo.toml`
  8. `npm run tauri build -- --no-bundle`
  9. `npm run test:e2e` on Windows
- If a test or E2E step fails, fix the root cause rather than bypassing checks. Keep test artifacts and temporary files out of git.

## Release checklist

1. Run `npm run bump:version <version>` and verify `node scripts/bump-version.mjs --check`.
2. Update `CHANGELOG.md` with a `## [<version>] - YYYY-MM-DD` section. `scripts/release-notes.mjs` reads that section for release notes.
3. Update `README.md` for user-visible changes and keep `AGENTS.md` accurate for maintainers.
4. Run the full verification list above, including the Tauri executable build and Windows E2E.
5. Commit the release changes and tag the commit as `v<version>`. Push only when the user asks.
6. For bundles, set `TAURI_SIGNING_PRIVATE_KEY` to the path of the local key outside the repo (`C:\Users\Avows\Documents\HES\key\stickydev.key`) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` when set. Base builds need a signing key because `createUpdaterArtifacts` is enabled. Build Windows MSI and NSIS installers with `npm run tauri build`. `src-tauri/tauri.conf.json` already embeds the matching updater pubkey and the GitHub releases endpoint, so no release override config is needed unless custom endpoints or Authenticode signing are required; generated override configs stay ignored.
7. Verify optional Authenticode signatures with `pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/verify-windows-signatures.ps1`, then run `npm run release:notes` to write `release-notes.md`, `SHA256SUMS.txt`, and `latest.json` to `src-tauri/target/release/bundle/`. The script reads the repository from the updater endpoint and prints the assets to upload.
8. Publish manually on GitHub: create or edit the release for tag `v<version>`, mark it as Latest, upload `latest.json` plus the NSIS setup exe and MSI installer with the filenames the manifest references, and paste `release-notes.md` into the release description. The repository has no CI workflow.

## Known limitations and open verification gaps

Keep these honest when updating docs or release notes:

- No cloud or multi-device sync. Backups are manual whole-profile exports; automatic snapshots happen only before migrations, imports, and update installs.
- Live SQLite data, copied attachments, and automatic snapshots are unencrypted local files. Only exported `.stn` backups (and legacy encrypted `.sdev` imports) use encryption. There is no passphrase change, key rotation, or recovery.
- English only. There is no localization layer or language selector.
- Only projects and notes enter Recently deleted; todos, code snippets, attachments, and commands delete immediately after confirmation.
- Forward migrations only. Downgrades require a matching backup or pre-migration snapshot.
- New-window command runs are detached and have no Stop, Restart, or exit code. Environment variable values are stored in plain text.
- macOS and Linux builds, Unix shells, Unix new-window launchers, and desktop integration have not been run in this environment; they are covered by unit tests only.
- The updater is configured for GitHub releases at `hadyjsc/sticky-dev` with the matching signing key from 1.1.0 onward. 1.0.0 installs and builds on the release page have no `latest.json`, signatures, or endpoint, so they need one manual install of a 1.1.0 or later build before in-app updates work. Until a published release includes `latest.json`, the in-app check reports that no update manifest was found. Authenticode signing, installer flows, and live self-updates have not been exercised end to end with production certificates.
- Installer clean-install, upgrade, and uninstall checks were last run for 0.2.0 on a development machine, not a clean VM, and were not repeated for 1.0.0 or 1.1.0.
- E2E is Windows-only and cannot automate native file pickers, tray menu, global shortcut, multi-slot sticky resizing, installer flows, or signed update handoff. There is no frontend lint step beyond Prettier and `tsc --noEmit`.
- Accessibility checks are automated at the token, theme, component, and keyboard level only. No screen reader or manual OS high-contrast, forced-colors, or reduced-motion pass has been recorded.
- Note content has no embedded image insert, row or column reordering, or version history. CSV preview is read-only, capped at 2000 rows, and has no delimiter override.
