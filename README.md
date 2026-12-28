# StickyDev

StickyDev is a desktop sticky-notes and project manager for developers, built with Tauri 2, React 19, TypeScript, and SQLite. It targets Windows 10/11, macOS, and Linux, with shell choices that follow the host platform.

Organize work into projects and notes, write long-form rich-text notes with in-content checklists and separate tracked todo checklists, attach and preview files, store highlighted code snippets, and run saved commands or ordered command groups in an embedded terminal dock, a new window, or WSL on Windows, or attach installed system applications and launch them with their icons. Commands, groups, and applications never start on their own: every run needs an explicit click and, until the note is trusted, a confirmation dialog that shows the command details or every group step in order.

## Features

- **Projects, notes, todos, and ordering.** Create colored projects and notes, pin important notes, edit titles inline, and autosave changes. Pinned notes show a filled pin icon and unpinned notes show an outlined one. Notes can be long-form documents without any todos. In note details, Todos, Code, Files, and Commands are grouped into compact tabs with item counts and arrow-key navigation. Projects, notes, todo items, code snippets, commands, and attachments can all be reordered by drag and drop or with `Alt+Arrow Up` / `Alt+Arrow Down` on the focused drag handle. Note cards show a note content or todo preview and badges for note content, todos, attachments, and commands.
- **Long-form rich-text note content.** Every note has an optional WYSIWYG content editor for documents that are not checklists, or for notes that keep both long-form content and tracked todos. Write long text and format it with the toolbar: a style selector for paragraphs and headings, bold, italic, underline, strikethrough, bullet, numbered, and checklist blocks with indent and outdent, and **Clear formatting** to strip pasted web styling and reset selected content to plain paragraphs at default editor spacing. Table insertion supports a header row and header column, columns resize by dragging, and icon-only contextual actions add or delete rows and columns, merge a column or selected cells, split merged cells back into individual cells, toggle a header column, and delete the table. Drag across cells or Shift-click to select a cell range, which is highlighted in the primary color, and merge it. A hyperlink dialog validates `http`, `https`, and `mailto` addresses and can edit or remove links, alongside a symbol picker and undo and redo. Checklists inside note content are independent of the Todos section below: checking an item saves in the note content HTML, and items support nested levels and keyboard toggling. URLs auto-link as you type, formatting appears directly in the editor without markdown syntax, and content autosaves as HTML up to 100,000 characters. Todos remain optional.
- **Todo checklists with markdown.** Each todo has a title, an open or done state, and a long markdown description with bullet and numbered lists, nested sub-items, links, and fenced code blocks. An icon-only formatting toolbar adds or toggles lists, indents and outdents lines, and Enter at the end of a list item continues the list.
- **Search and move.** Filter the selected project's notes as you type across titles, note content, todo text, code titles, languages and text, command titles, folders and text, and attachment names. Global quick search (`Ctrl+K`) finds projects, notes, note content, and todos. Move a note and everything inside it to another project from the note header.
- **Code snippets.** Add language-tagged code blocks with an optional title, Shiki syntax highlighting, a collapse toggle, a copy button, and drag or keyboard reorder. Languages include TypeScript, JavaScript, Bash, PowerShell, SQL, JSON, Rust, Python, Markdown, HTML, CSS, YAML, TOML, C#, C++, Java, Go, Dockerfile, and plain text.
- **Attachments and viewers.** Copy a file into StickyDev storage or link a file in place. Types are detected from magic bytes with an extension fallback. Images have zoom from 10% to 400%, Fit, and Actual size controls; PDFs render with pdf.js; Markdown, plain text, and code render with Shiki highlighting; CSV files render as tables with comma, semicolon, tab, and pipe delimiter sniffing; other files can open with the system default app. Display names can be renamed without touching the file on disk, linked files can be relinked after a move, and attachments can be reordered.
- **Saved commands.** Store a shell command with an optional title, a shell (`powershell`, `cmd`, `wsl`, `bash`, or `zsh`), a WSL distribution when needed, a working folder, per-command environment variables, and command text. Windows offers PowerShell, cmd, and WSL; macOS and Linux offer Bash and Zsh. Existing commands with a shell unavailable on the current platform stay editable and show a clear error if run.
- **Installed applications.** Add an application command by picking an installed app from a searchable list instead of typing a shell command. StickyDev lists Start Menu shortcuts on Windows, `.app` bundles on macOS, and `.desktop` entries on Linux, stores the app path and a PNG icon with the note, and shows the icon in the command list, sticky windows, and run dialogs. Use **Browse** to pick an application that is not in the list. Launch opens the application through the operating system's default open handler, the same way it opens from the desktop or Finder, and the saved path is validated again first. Environment variables are passed to the application process.
- **Command groups.** Create named groups per note and order saved commands as numbered steps inside each group. Running a group opens a terminal tab or new window for each shell step in order and launches application steps outside StickyDev, waiting for the previous terminal, window, or launch to finish opening before starting the next step. If a step fails to open, later steps do not start and already-opened terminals, windows, or applications stay open. An all-application group shows a single Launch button. A command belongs to at most one group, and deleting a group moves its commands back to ungrouped commands.
- **Run targets.** Run a shell command or group step in an embedded terminal dock tab or in a new window, or launch an installed application outside StickyDev. The command title names the tab and new window when set. On Windows, new-window runs use Windows Terminal first and fall back to a detached console. On macOS they open Terminal; on Linux StickyDev tries `$TERMINAL` and common terminal emulators in order.
- **WSL support.** List installed distributions, convert Windows folders to WSL paths, run commands inside the selected distribution, and forward environment variables through `WSLENV`. WSL commands can be stored and backed up on any platform but only run on Windows.
- **Terminal dock.** Multiple PTY tabs run in xterm.js with Stop, Restart, close, preserved scrollback when collapsed, and font size and scrollback from Settings. The toolbar provides literal case-insensitive search (`Ctrl+F`, next and previous match, match count, and a no-match state), Copy selection, Clear, and font size controls from 9 to 24 points.
- **Command history.** Each note lists its command runs newest first with title, shell and distribution or application path, working folder, command text, environment snapshot, run mode, status, timestamps, and exit code. Embedded runs report completed, failed, or stopped; new-window runs report launched or failed and have no exit code; application runs report launched or failed and have no exit code.
- **Floating sticky notes.** Open up to 20 frameless, always-on-top windows per note with rich rendered note content, todos, code snippets, attachments, commands, a pin toggle, native dragging, a resize grip, and buttons to focus or reopen the main window or dock the note back. Each sticky window hides its section headings and shows the note content, then only the items enabled with the eye toggle in the main window: todos, code snippets, attachments, and commands. New items are shown by default, an eye-off icon hides the item from sticky windows, and an empty state explains when every item is hidden. Attachments appear as compact name, icon, and size rows; commands show a title or first line with a shell badge, and application commands show their stored icon and an `app` badge with a Launch button. Note content keeps headings, inline formatting, lists, read-only checklists with their checked state, safe links, and tables, and wide tables scroll horizontally within the sticky window. Each slot remembers its position, size, and pin state. Edits sync live with the main window. The pin button uses an outlined icon when unpinned and a filled icon when pinned.
- **Tray and quick capture.** The tray menu offers New note, Quick capture, Open StickyDev, and Quit. Closing the main window keeps StickyDev in the tray. Quick capture is a small frameless window that remembers the selected project, accepts a title and an optional first todo, saves with `Ctrl+Enter`, and hides with `Esc`. An opt-in global shortcut (`Ctrl+Alt+N` on Windows and Linux, `Cmd+Option+N` on macOS) opens it from any app.
- **Archive and templates.** Archive notes from the note header to hide them from projects, counts, and search without deleting them. Restore or delete archived notes under Data > Archived notes. Save a note's title, note content, todos, and code snippets as a custom template, or start from the built-in Bug investigation, Meeting notes, and Release checklist templates.
- **Recently deleted.** Deleting projects and notes moves them to Recently deleted. Restore them with their contents or delete permanently after confirmation. Stored copies of attachments are removed only on permanent delete.
- **Encrypted backups.** **Export encrypted backup…** validates a passphrase (at least 8 characters and at most 1024 bytes, entered twice), flushes pending edits, and writes a `.stn` file with a default name of `stickydev-backup-YYYY-MM-DD.stn`. The file contains the full validated backup payload: the workspace, command groups and their step order, installed application paths and icons, copied attachment files, environment variables, run history, custom templates, and sticky window state, encrypted with Argon2id and ChaCha20-Poly1305. **Import backup…** accepts `.stn` encrypted backups and legacy `.json` or `.sdev` backups, detects encrypted contents, asks for the passphrase, decrypts and validates in memory, shows a summary, takes a `pre-import` snapshot, and replaces the workspace only after confirmation. The passphrase is never stored or logged and cannot be recovered. Plain JSON export is no longer offered.
- **Safe migrations and local data.** Migrations run in single transactions after a snapshot, with integrity and foreign-key checks and automatic restore on failure. The Data menu can open StickyDev's own data folder. See "Data location and safety".
- **Settings.** Configure the light theme palette (Amber, Sage, Cobalt, Rose, Violet, or Slate), terminal font size (9 to 24), scrollback (500 to 50000 lines), default shell, default working folder, whether new sticky notes start always on top, and whether the global capture shortcut is enabled. The dialog also shows the version and update status.
- **Signed updates.** Release builds embed the updater public key and check the latest GitHub release manifest (`latest.json`) at `https://github.com/hadyjsc/sticky-dev/releases/latest/download/latest.json`. The startup check is silent when it fails, shows release notes and staged confirmations before downloading and installing, reports progress and errors, and writes a `pre-update` snapshot before launching the installer. Development runs use the same endpoint and key with the `dev.stickydev.desktop.dev` identifier.
- **Themes and accessibility.** Dark, light, and high contrast themes cycle from the app bar and sync to sticky windows. The light theme supports six overall palettes chosen in Settings: Amber, Sage, Cobalt, Rose, Violet, and Slate; dark and high contrast keep their own palettes. High contrast uses a black background, white text, bright amber focus accents, strong borders, dedicated syntax highlighting, and a high-luminance terminal palette. System `prefers-contrast: more` and `forced-colors: active` preferences are honored. Data and project action menus support arrow keys, Home, End, Escape, and Tab, and the keyboard shortcuts dialog opens with `?`.
- **Safe links and keyboard shortcuts.** `http`, `https`, and `mailto` links in note content, todo descriptions, and legacy markdown open in the system handler; other schemes are blocked. A dialog lists the current shortcuts.
- **No WebView context menu.** Right-click context menus from the WebView, including Save as, Print, More tools, and Inspect, are disabled in the main, sticky, and quick-capture windows.
- **Autosave.** Note titles and note content save automatically; todo and command forms save with their save buttons, and snippet edits, attachment changes, todo check-offs, and reorder operations save immediately.

## Requirements

- Node.js `20.19+` or `22.12+` (required by Vite 8).
- Rust `1.92+` with the Tauri build prerequisites for your platform.
- **Windows 10 or 11:** WebView2 runtime, Visual Studio Build Tools with the C++ workload and a Windows SDK, and the MSVC Rust toolchain. Optional: WSL with an installed distribution for WSL commands, and Windows Terminal (`wt.exe`) for new-window runs in Windows Terminal.
- **macOS:** Xcode Command Line Tools and a supported Rust toolchain. The system Terminal app receives new-window runs.
- **Linux:** the Tauri Linux prerequisites (`libwebkitgtk-4.1-dev`, `build-essential`, `curl`, `wget`, `file`, `libxdo-dev`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, and `patchelf` on Debian and Ubuntu). New-window runs need `$TERMINAL` or one of `gnome-terminal`, `konsole`, `xfce4-terminal`, `alacritty`, `kitty`, `wezterm`, or `xterm` on `PATH`.

## Getting started

```bash
npm install
npm run tauri:dev
```

`npm run tauri:dev` merges `src-tauri/tauri.dev.conf.json`, which sets the identifier `dev.stickydev.desktop.dev` and keeps the updater configuration from `tauri.conf.json`. Development runs therefore use their own app data and WebView2 folders and never collide with an installed StickyDev build, which keeps identifier `dev.stickydev.desktop`.

Useful checks:

```bash
npm run format                                                  # Prettier check; npm run format:fix rewrites files
npm run build                                                   # tsc --noEmit and Vite production build
npm test                                                        # Vitest and Testing Library
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
node scripts/bump-version.mjs --check                           # confirm all five version files agree
```

End-to-end harness (Windows only, runs against the release executable):

```bash
npm run tauri build -- --no-bundle
npm run test:e2e
```

`scripts/e2e.mjs` drives the app through the WebView2 DevTools protocol, covers 11 scenarios from project creation through themes, menu keyboard navigation, and encrypted export passphrase validation, plus compact item tabs, and exits non-zero on failure. The note scenario also edits WYSIWYG content with the toolbar and dialogs, clears pasted formatting, creates a checklist and toggles an item state, verifies saved HTML and checklist state alongside the separate Todos section, checks legacy markdown conversion, icon-only table actions including Split cell and Header column, drag-selected cell ranges with highlighted cells and merge with undo, context menu suppression, and verifies rich note content with read-only checklist state and per-item visibility in sticky sync, delete and restore, and template snapshot flows. The theme stage invokes the backup commands directly to verify that `.stn` export requires a passphrase, writes encrypted bytes, inspects the encrypted file, and rejects a wrong passphrase. The harness temporarily moves aside any existing `%APPDATA%\dev.stickydev.desktop` and `%LOCALAPPDATA%\dev.stickydev.desktop` folders and restores them afterward, so close any running StickyDev window first. Set `STICKYDEV_E2E_EXE` to test a different executable path.

## Using StickyDev

### Projects, notes, and todos

1. Create a project from the sidebar. Its action menu renames, recolors, or deletes it. Deleting a project moves it and all contents to Recently deleted after confirmation and stops running command tabs for its notes. Reorder projects with the drag handle or `Alt+Arrow` on the focused handle.
2. Add a note from the notes column or with `Ctrl+N`. Pin notes to keep them above unpinned notes. Reorder notes within their pinned or unpinned group by dragging the card or using `Alt+Arrow` on its focused handle.
3. Edit a note title inline, change its color from the note toolbar, archive it, save it as a template, pop it into a sticky window, move it to another project, or delete it after confirmation.
4. In the note detail view, write note content above the item tabs in the rich-text editor. Use the style selector for paragraphs or headings, the toolbar for bold, italic, underline, strikethrough, bullet and numbered lists, checklist blocks, indentation, Clear formatting, table insertion, icon-only contextual table actions, hyperlinks, symbols, and undo or redo. Checklist checkboxes in note content save independently and stay separate from Todos. Formatting appears directly in the editor without markdown syntax, and URLs auto-link as you type. Todos are optional, so a note can hold only long-form content.
5. In the editor, **Clear formatting** removes headings, marks, lists, links, and quotes from the selection and resets the text to plain paragraphs with default spacing, which is useful after pasting from a web page. Tables let you resize columns by dragging a column edge, insert with a header row or header column, select a cell range by dragging across cells or Shift-clicking, merge the selected cells or a column, split merged cells, and toggle the Header column action for the selected column. Selected cells are highlighted with a primary color tint and border.
6. Below the editor, switch between Todos, Code, Files, and Commands with the compact tabs or Left, Right, Home, and End arrow keys. Add todos, check them off, edit titles and descriptions inline, expand descriptions for markdown preview, reorder them, and delete them after confirmation. Enter at the end of a list item continues the list with the same indentation; the toolbar above the description toggles lists and indents or outdents lines.
7. To start from a template, use **New note from template** in the notes column header or **From template** in the empty notes list.

### Search, quick search, and moving notes

- The project search field filters the selected project's notes as you type. It matches titles, note content, todo titles and descriptions, code snippet titles, languages and text, command titles, working folders and text, and attachment names. Multiple words must all match in any order.
- A count line shows results such as `1 of 3 notes`. With no matches, the list shows a no-match message and **Clear search**. Drag and keyboard reorder are disabled while a query is active, and the query resets when you change projects.
- `Ctrl+K` opens global quick search for projects, active notes, and todos. Note results also match note content and label the matched content excerpt. Arrow keys move through results and Enter opens one. Archived notes are excluded.
- **Move note** in the note header lists the other active projects. Confirming moves the note with its note content, todos, code snippets, attachments, and commands, selects the destination project, and keeps the note open.

### Code snippets

Add a code block, optionally enter a title up to 120 characters, choose a language, and paste or write up to 200,000 characters. Copy uses the clipboard; collapsing while editing saves the pending edit first. Drag the handle or use `Alt+Arrow` on it to reorder.

### Attachments and viewers

- **Attach file** copies the chosen file into StickyDev storage under the data folder. **Link file** stores a reference to the original path and leaves the file in place.
- Click an attachment to open the built-in viewer. Images offer zoom out, zoom in, Fit, Actual size (100%), and Open with default app. Markdown previews have Preview and Source tabs. Missing linked files show an error with **Locate file** for relinking.
- **Rename** changes the display name only, limited to 255 trimmed, non-empty characters. The file on disk or in app storage keeps its original name.
- **Relink** appears for linked attachments whose original file may have moved. It keeps the display name and previews from the new path. Copied attachments live in app storage and cannot be relinked.
- CSV previews sniff comma, semicolon, tab, and pipe delimiters from the first 8 rows, fall back to comma, and display at most 2000 rows.
- Reorder attachments with the drag handle or `Alt+Arrow`. Removing an attachment deletes copied storage but leaves linked files on disk.

### Saved commands and applications

1. Add a command with an optional title (up to 120 characters), shell, WSL distribution when applicable, working folder, environment variables, and command text (up to 8000 characters). The shell and working folder start from Settings. Use **Browse** to pick a folder or type it directly.
2. To attach an installed application, choose **Installed application** in the command form, search the list, pick an application, and optionally enter a title. Use **Rescan** to refresh the list after installing something, or **Browse** to choose an application file that is not listed. StickyDev rejects files that are not applications on the current platform. StickyDev stores the application path and its PNG icon with the note and leaves the shell, folder, and command text fields empty.
3. Add up to 32 environment variables per command. Names are trimmed, must match `[A-Za-z_][A-Za-z0-9_]*`, and are limited to 128 characters; values are limited to 4000 characters. Duplicates are rejected case-insensitively, values cannot contain null characters, and `STICKYDEV_COMMAND` and `WSLENV` are reserved.
4. Click **Run** to open the confirmation dialog. It shows the title when set, shell, working directory, complete command text, and environment variables in a separate section with the note that they are passed to the process environment. Application commands show the path and icon instead and say the application opens outside StickyDev. The first run in a note needs confirmation.
5. Use the split arrow next to **Run** to choose **Run in terminal tab** or **Run in new window**. Application commands show a single **Launch** button instead. The tab label and new-window title use the command title when present; otherwise they use a command summary.
6. After a confirmed run, check **Trust this note** to skip the dialog for later explicit Run clicks in that note. **Revoke trust** in the commands section restores the dialog.
7. Edit or delete commands after confirmation. Editing reuses the saved title, folder, and environment variables. Deleting a command leaves its earlier run history snapshots readable.
8. **History** opens the note's run history with **Refresh** and **Close**.
9. Reorder commands with the drag handle or `Alt+Arrow`.

### Command groups

1. Click **New group**, enter a name up to 120 characters, and create it. Use the edit button on a group to rename it, or the delete button to remove the group after confirmation. Use the chevron button in the group header to collapse or expand its steps and **Add existing command** control. The header keeps **Run**, rename, and delete controls available while collapsed.
2. Add commands as steps by choosing an ungrouped command from **Add existing command** in the group card, choosing a group while adding or editing a command, or editing an existing command. Each command belongs to at most one group.
3. Reorder steps inside a group with the drag handle or `Alt+Arrow`. Steps run top to bottom in the numbered order shown.
4. Click the group's **Run** button or choose **Run group in terminal tab** or **Run group in new window** from its split menu. An all-application group shows a single **Launch** button. The confirmation dialog for an untrusted note lists every step in order with its shell, working folder, command text, application path, and environment variables. Checking **Trust this note** skips the dialog for later explicit group runs in that note.
5. Each step waits for the previous terminal tab, new window, or application launch to finish opening before the next step starts. A long-running command keeps running while later steps open; steps do not wait for a command to exit. Application steps ignore the terminal tab or new window choice and open outside StickyDev. If a step fails to open, later steps do not start, terminals, windows, or applications already opened stay open, and the notice names the failed step and reason.
6. Deleting a group keeps its commands and moves them back to ungrouped commands. Deleting a command removes it from its group. Groups and step order travel in backups.

### Terminal dock

A terminal tab starts when a command runs in terminal-tab mode. Each tab shows a status indicator and its title, with **Stop**, **Restart**, and close controls. Closing a tab checks whether its process is still running. If it is running or starting, a confirmation dialog shows the command and working folder; confirming stops the process and its child processes before closing the tab, while Cancel keeps the tab open. Restart runs the saved command again in a fresh process. Collapsing the dock keeps scrollback. Closing the app stops all terminal sessions.

- **Find** or `Ctrl+F` opens search. Typing highlights matches and shows the match position. Enter or the arrow buttons move to the next or previous match, Shift+Enter moves to the previous match, and Escape or Close clears decorations and returns focus to the terminal. A query with no matches shows `No matches`.
- **Copy** copies the current selection and is disabled without one. Selecting a search match enables it.
- **Clear** empties the buffer and recalculates active search matches.
- Font size buttons change the terminal from 9 to 24 points in whole steps and save the new size to Settings for open and new tabs.

### Floating sticky notes

Each sticky window shows only the note content and the enabled todos, code snippets, attachments, and commands, without section headings. Rich note content keeps headings, inline formatting, lists, safe links, read-only checklists with their checked state, and tables, and wide tables scroll horizontally when the window is narrow. Attachments appear as compact rows with type icon, name, and size; commands show a title or first line with a shell badge or an `app` badge and the stored application icon, plus an icon-only Run or Launch button. Clicking the command Run icon opens or focuses the main app and starts the command in its terminal dock or launches the application outside StickyDev. On an untrusted note, the main app shows the same command confirmation dialog first. Opening a note that already has a floating sticky window brings that existing window forward instead of opening another.

Use the eye toggle on each todo, code snippet, attachment, and command in the main window to control whether it appears on floating sticky windows. The eye icon with a slash hides an item, the open eye shows it, and the choice saves with the item and travels in backups. New items are shown by default. If every item is hidden and there is no note content, the sticky window explains that nothing is shown and points back to the main window eye toggles.

Drag the header to move the window, drag the bottom-right grip to resize it, and use the pin button to toggle always-on-top. The pin icon is outlined when unpinned and filled when pinned. **Open main app** focuses the main window or recreates it if closed. The dock button closes the sticky window and focuses or recreates the main window. Each slot saves position, size, and pin state between launches. New windows start pinned according to the **Keep new sticky notes always on top** setting, and the pin button saves the new state for that slot. Edits and deletions sync live with the main window, updating existing sticky windows in place, and deleting a note or its project closes its sticky windows. `Ctrl+Enter` adds a todo from a sticky window.

### Tray and quick capture

- Closing the main window leaves StickyDev running in the tray. Clicking the tray icon reopens the main window. The tray menu offers **New note**, **Quick capture**, **Open StickyDev**, and **Quit**. Quit stops running terminals and closes sticky windows before exiting.
- **Quick capture** opens a small frameless window with a project picker remembered across opens, a note title (up to 200 characters), an optional first todo (up to 300 characters), **Save note**, and **Cancel**. `Ctrl+Enter` saves and hides the window; `Esc` clears and hides it. If no project exists, the window offers **Open StickyDev** instead.
- Enable **Open quick capture with Ctrl+Alt+N from any app** (or `Cmd+Option+N` on macOS) in Settings to register the global shortcut. If registration fails, the error is shown and the setting is not saved. The tray menu always offers Quick capture.

### Archive and templates

- **Archive** in the note header hides a note from projects, note counts, project search, quick search, and selection. Use **Unarchive** or **Data > Archived notes** to restore it. Deleting an archived note from the dialog moves it to Recently deleted after confirmation.
- **Save as template** in the note header stores the title, note content, todos with markdown descriptions, and code snippets. Attachments, commands, note color, and pin state are not included. Template names are trimmed, non-empty, and limited to 80 characters; a template can hold up to 50 todos, 50 code snippets, and 100,000 characters of note content.
- Built-in templates are Bug investigation, Meeting notes, and Release checklist. They and custom templates create a new note in the current project. Custom templates can be deleted after confirmation; built-in templates cannot.

### Recently deleted

Open **Data > Recently deleted** to see deleted projects and notes with their deletion time.

- **Restore** returns a project with all notes deleted alongside it, or a single note with its note content, todos, code snippets, attachments, and commands. A note deleted on its own before its project stays in Recently deleted until restored separately.
- **Delete permanently** removes the item and its contents after confirmation, including stored copies of attachments.
- Items have no retention timer and stay until restored or permanently deleted. Todos, code snippets, commands, and attachments themselves are deleted immediately after confirmation and do not enter Recently deleted.

### Backups and data folder

The **Data** menu holds backups, archived notes, and the data folder shortcut:

- **Export encrypted backup…** validates the passphrase (at least 8 characters and at most 1024 bytes, entered twice), flushes pending edits, and writes an encrypted `.stn` backup with a default name of `stickydev-backup-YYYY-MM-DD.stn`. It contains projects, notes, todos, code snippets, attachments, commands with environment variables, installed application paths and icons, command groups and step order, run history, custom templates, sticky window state, and copied attachment file bytes, protected with Argon2id and ChaCha20-Poly1305. Linked attachments are stored as paths only. The passphrase is never stored or logged and cannot be recovered. Plain JSON export is no longer available.
- **Import backup…** accepts `.stn`, `.sdev`, and `.json` files. Encrypted `.stn` and legacy `.sdev` backups are decrypted in memory after asking for the passphrase. StickyDev validates structure, limits, and schema version, then shows the file name, export date, app version, schema version, and item counts including command groups and run history. Confirming first saves a `pre-import` snapshot to `backups/`, stops running terminal tabs, closes sticky windows, and replaces the entire workspace including Recently deleted. Invalid, tampered, or newer-schema backups are rejected without touching your data.
- **Archived notes** lists archived notes with their project and archive time.
- **Open data folder** opens only StickyDev's own data folder in the system file manager.

### Settings and themes

Open **Settings** from the app bar gear button.

- **Appearance** chooses the light theme palette from six swatches: Amber (default), Sage, Cobalt, Rose, Violet, and Slate. The palette changes backgrounds, surfaces, text, outlines, accents, and selection colors when Light is active across the main, sticky, and quick-capture windows. Dark and high contrast are unchanged.
- **Font size** is a whole number from 9 to 24 points (default 12) and applies to open and new terminal tabs.
- **Scrollback lines** is a whole number from 500 to 50000 (default 5000) and applies to open and new tabs.
- **Default shell** defaults to PowerShell on Windows, Zsh on macOS, and Bash on Linux, plus the other shells available on that platform. **Default working folder** accepts up to 1000 characters, with **Browse** and **Clear** actions. Both prefill new commands; existing commands keep their own values.
- **Keep new sticky notes always on top** is on by default.
- **Quick capture** has one checkbox for the global shortcut, off by default.
- **Updates** shows the current version, whether updates are configured, and **Check for updates** when configured.
- Invalid values show an error and focus the field that needs attention. **Save settings** writes `settings.json` and shows a notice; **Cancel** or `Esc` discards the draft.

Settings are validated in Rust and written atomically through a temporary file and rename. Missing, partial, corrupted, or out-of-range values fall back to defaults at startup.

Cycle dark, light, and high contrast themes with the app bar theme button. The current theme and chosen light palette are shared with sticky and quick-capture windows and stored in webview local storage under `stickydev.theme` and `stickydev.lightPalette`, not in `settings.json`. Links in note content, markdown, and todo descriptions open only `http`, `https`, and `mailto`; other schemes produce a blocked-link notice. Press `?` outside a text field or use the app bar keyboard button to view the shortcut list.

## Keyboard shortcuts

On macOS, use `Cmd` in place of `Ctrl` and `Option` in place of `Alt`, except where a shortcut explicitly names the macOS keys.

| Action | Shortcut |
| --- | --- |
| Quick search | `Ctrl+K` |
| Open keyboard shortcuts dialog | `?` |
| New note | `Ctrl+N` |
| New project | `Ctrl+Shift+P` |
| Save note in quick capture | `Ctrl+Enter` |
| Toggle terminal dock | `Ctrl+J` |
| Run / confirm command | `Ctrl+Enter` |
| Add todo in a sticky window | `Ctrl+Enter` |
| Cancel dialog | `Esc` |
| Move a focused drag handle (project, note, todo, snippet, command, command group step, attachment) | `Alt+Arrow Up` / `Alt+Arrow Down` |
| Open quick capture from any app (enable in Settings) | `Ctrl+Alt+N` (`Cmd+Option+N` on macOS) |

## Security model

StickyDev treats saved commands as untrusted until you confirm them.

- **Commands never run automatically.** Every run starts from an explicit click on a command's or group's Run control, including the Run icon on a command row in a floating sticky window.
- **Command details are shown first.** The confirmation dialog shows the shell, working directory, complete command text, and any environment variables separately from the command text. Application commands show their path and icon and state that the application opens outside StickyDev. For a command group, the dialog lists every step in order with the same details.
- **Per-note trust.** Checking "Trust this note" in the confirmation dialog lets later explicit Run clicks in that note skip the dialog. Commands and groups still never start on their own. Trust can be revoked at any time.
- **Command groups run in sequence.** Group steps start only after the previous terminal tab, new window, or application launch finishes opening. A failed step stops later steps, leaves already-opened terminals, windows, or applications running, and reports the failed step and reason.
- **Running terminals are confirmed before close.** Closing a terminal tab checks the live PTY session. When the process is still running or starting, the dialog shows the command and working folder, and confirming stops the process and its child processes before removing the tab. Cancel leaves the tab and process running.
- **No shell string concatenation from fields.** Command text is passed as a single argument to the selected shell, and environment variables go through the child process environment rather than into the command text:
  - PowerShell: `powershell.exe -NoLogo -NoProfile -Command <command>` with variables in `CommandBuilder::env`.
  - cmd: `cmd.exe /D /C %STICKYDEV_COMMAND%` with the command text in the `STICKYDEV_COMMAND` environment value and variables in `CommandBuilder::env`.
  - WSL: `wsl.exe -d <distro> --cd <wsl-path> -- bash -lc <command>` with variables in `CommandBuilder::env` and their names merged into `WSLENV`.
  - Bash and Zsh: `bash -lc <command>` or `zsh -lc <command>` with variables in `CommandBuilder::env`.
  - Windows new-window runs set `$env:KEY = '<escaped>'` in a generated PowerShell launcher outside the command text. Unix new-window runs write `export KEY='<escaped>'` lines in a generated script outside the command text.
- **Validation everywhere.** Environment variable rules, path handling, lengths, and shell values are checked in Rust for database writes, backup import, and invocation building.
- **Minimal Tauri capabilities.** The main window has only native file pickers (`dialog:allow-open` and `dialog:allow-save`) plus event listen and unlisten. Sticky windows have event listen and unlisten plus window resize dragging for the resize grip. Quick capture has event listen and unlisten only. There are no filesystem, shell, or updater permissions for the frontend. Tray handling and the global shortcut run in Rust.
- **No WebView context menu.** A capture-phase context menu listener installed once in `src/main.tsx` cancels right-click menus for Save as, Print, More tools, and Inspect across the main, sticky, and quick-capture windows.
- **Verified updates and signing.** Updater downloads are verified against the updater public key compiled into the release build, and manifests require the signed artifact version to match the announced version. Optional Windows Authenticode signatures can be checked with `scripts/verify-windows-signatures.ps1` before publishing. Certificates and updater private keys stay outside the repository and are never committed.
- **Restricted openers.** Rust allows external links only for `http`, `https`, and `mailto`, opens attachment paths only for saved attachments, and opens only the StickyDev data folder on request.
- **Strict CSP and sanitized content.** The content security policy restricts scripts, workers, fonts, and connections to the app and its embedded worker. Raw HTML in markdown is disabled, legacy markdown note content converts to sanitized HTML, and disallowed link schemes render as plain text.
- **Encrypted backup exports.** Every exported backup uses a passphrase. StickyDev derives a 256-bit key with Argon2id (64 MiB memory, 3 iterations, 1 lane) and a random 16-byte salt, then encrypts with ChaCha20-Poly1305 and a random 12-byte nonce. The `STICKYDEV-ENC-1` magic, salt, and nonce form a 43-byte header authenticated as additional data, so changing the header, ciphertext, or tag makes decryption fail. Exported `.stn` files are encrypted; the live database, copied attachments, and automatic local snapshots in `backups/` remain unencrypted local files. Legacy plain `.json` and `.sdev` backups can still be imported.

## How commands run

- **Embedded terminal tabs.** StickyDev starts the selected shell as a PTY through `portable-pty` and streams output to xterm.js. PowerShell receives the command as one `-Command` argument. cmd receives `%STICKYDEV_COMMAND%` as its `/C` argument with the command text in `STICKYDEV_COMMAND`, because `portable-pty` quotes argv with C-style backslashes that `cmd.exe` does not parse. WSL runs `wsl.exe -d <distro> --cd <path> -- bash -lc <command>` with variable names merged into `WSLENV` and values in the process environment. Bash and Zsh start as PTYs with the command passed as one `-lc` argument and variables in the process environment.
- **Environment variables.** For every shell, per-command variables are passed through `CommandBuilder::env`, never concatenated into command text. `STICKYDEV_COMMAND` and `WSLENV` are reserved. PowerShell and WSL commands read values with `$env:NAME` or `$NAME`, and Bash and Zsh with `$NAME`. Child processes inherit the variables, and `set NAME` in cmd prints the value. Because cmd expands `STICKYDEV_COMMAND` in one pass, a `%NAME%` reference written inside saved cmd command text is not re-expanded; reference the variable through `set` or a child process instead.
- **Stopping Unix runs.** On Unix, Stop sends `SIGKILL` to the child's process group with `kill(-pgid, SIGKILL)` and falls back to the PTY killer. Closing a running tab uses the same termination path, and on Windows it terminates the process tree with `taskkill /PID <pid> /T /F` before falling back to the PTY killer.
- **Application commands stay outside the shell.** Application commands store a validated existing path and optional PNG icon, keep shell fields empty, and are rejected by terminal tab and new-window launch paths. Launching revalidates the path and that it is an application file before opening it. Without environment variables it opens through the operating system default handler (`ShellExecuteExW` on Windows, `open` on macOS, `gio launch` for `.desktop` entries and the desktop opener on Linux). When environment variables are set it starts the application as a child process so the variables reach the process environment.
- **Run history.** Embedded runs insert a `command_runs` row when the PTY starts, then finalize it as `completed` (exit code 0), `failed` (other exit code), or `stopped`. New-window runs record `running` then `launched` or `failed`, with no exit code. Application runs record `launched` or `failed` with run mode `app` and no exit code. Each run snapshots kind, shell, distribution, working folder, command text, application path, environment, run mode, title, and timestamps so history stays readable after edits or deletion.
- **Command groups.** The frontend runs steps one at a time and awaits each terminal launch or application launch. A terminal tab step resolves after the PTY, child process, and session record are created; a new-window step resolves after the launcher opens the window; an application step resolves after the process starts. The next step starts only after that promise resolves. A rejected step stops the remaining steps, and long-running commands are not awaited for exit.
- **Application discovery and launch.** On Windows StickyDev scans Start Menu `.lnk` shortcuts, resolves their targets, and extracts icons with `System.Drawing.Icon::ExtractAssociatedIcon` as PNG data URLs. On macOS it scans `/Applications`, `/System/Applications`, `/System/Applications/Utilities`, and `~/Applications` for `.app` bundles and converts `.icns` icons with `sips`. On Linux it reads `.desktop` entries from XDG, Flatpak, and Snap locations and resolves PNG icons from icon theme and pixmap folders. The list is cached in memory until **Rescan**. Applications launch through `cmd.exe` shortcuts, `mmc.exe`, `open`, `gio launch`, or a direct spawn depending on the stored path type.
- **Floating sticky handoff.** The floating sticky Run icon calls `run_command_in_main`, which checks that the command belongs to the sticky note, opens or focuses the main window, queues the command ID, and emits `sticky-run-command`. The main window's `CommandRunBridge` drains pending IDs and starts trusted commands in the terminal dock or shows the confirmation dialog for untrusted notes.
- **New window on Windows.** StickyDev writes the target command into a PowerShell script encoded as UTF-16LE base64 for `-EncodedCommand` and runs Windows Terminal as `wt.exe -w new new-tab --title <title> ... -- powershell.exe -NoLogo -NoProfile -EncodedCommand <script>`. For PowerShell and cmd commands the script sets `$env:KEY = '<escaped>'` assignments outside the command text, then runs the saved command in the chosen folder. For WSL commands it starts `wsl.exe` through `System.Diagnostics.ProcessStartInfo` with separately quoted arguments and environment variables placed on the started process. Without Windows Terminal, it falls back to `cmd.exe /D /C start "" powershell.exe ...` in a detached console.
- **New window on macOS and Linux.** StickyDev writes an executable `0700` script in a private `0700` temporary folder under the system temp directory. The script starts with `#!/bin/sh`, exports each variable as `export KEY='<escaped>'` outside the command text, changes to the working folder, and `exec`s the shell with the command as one argument. On macOS the script has a `.command` extension and opens with `open -a Terminal`. On Linux StickyDev runs `$TERMINAL -e <script>` when `$TERMINAL` is a plain executable name or path, then tries `gnome-terminal`, `konsole`, `xfce4-terminal`, `alacritty`, `kitty`, `wezterm`, and `xterm`. If none is found, the run fails with a message listing supported emulators.
- **Shell availability.** WSL distribution discovery runs `wsl.exe -l -q` and decodes UTF-16LE output. Before any run, Rust checks that the chosen shell is available on the host and rejects Windows-only shells on Unix and Unix shells on Windows.

## Data location and safety

StickyDev stores data in the Tauri app data directory for identifier `dev.stickydev.desktop`. Development runs use identifier `dev.stickydev.desktop.dev` instead, so their data stays separate from an installed app.

- Windows: `%APPDATA%\dev.stickydev.desktop\`
- macOS: `~/Library/Application Support/dev.stickydev.desktop/`
- Linux: `$XDG_DATA_HOME/dev.stickydev.desktop/` or `~/.local/share/dev.stickydev.desktop/`
- SQLite database: `stickydev.db`
- Copied attachments: `attachments/`
- Snapshots and backups: `backups/`
- Settings: `settings.json` with `terminalFontSize`, `terminalScrollback`, `defaultShell`, `defaultWorkingFolder`, `stickyAlwaysOnTop`, and `globalShortcutEnabled`

Schema migrations in `src-tauri/migrations` bring a new database to schema v12. Released fixture snapshots in `src-tauri/tests/fixtures` cover v1 through v8 and are tested through the v12 upgrade:

- v4 adds `commands.env_vars` and the `command_runs` table.
- v5 adds `notes.archived_at`, `sticky_windows`, and `note_templates`.
- v6 rebuilds the commands table without foreign-key violations to allow `bash` and `zsh` alongside `powershell`, `cmd`, and `wsl`.
- v7 adds `notes.body_markdown` and `note_templates.body_markdown` for long-form note content.
- v8 renames those columns to `body_html` so the WYSIWYG editor stores HTML. Legacy v7 markdown content stays readable and converts to sanitized HTML on display, and backups with `bodyMarkdown` still import.
- v9 adds `show_on_sticky` (default 1) to `todos`, `code_blocks`, `attachments`, and `commands` so each item can be shown or hidden on floating sticky windows.
- v10 adds `command_groups` for named per-note groups and adds `group_id` and `group_order` to `commands` so saved commands can run as ordered group steps. Deleting a group keeps its commands and clears their group fields; deleting a note cascades to its groups.
- v11 rebuilds `commands` and `command_runs` so shell checks apply only to shell commands, adds `kind`, `app_path`, and `app_icon` to `commands`, and adds `kind` and `app_path` to `command_runs`. Existing rows upgrade as shell commands with empty application fields.
- v12 rebuilds `commands` and `command_runs` again to repair databases stamped as v11 by a build that added the application columns with `ALTER TABLE` and left the old shell-only `CHECK` constraints in place, which rejected saving an application command with an empty shell. It also allows `app` as a `command_runs.run_mode`.

Linked attachments stay at their original paths. The theme and light palette choices live in webview local storage. Settings are validated and written atomically, with defaults restored when the file is missing, partial, corrupted, or out of range.

Before a schema migration, an update install, or a backup import, StickyDev writes a snapshot into `backups/` with SQLite `VACUUM INTO`. Snapshot names include purpose (`pre-migration`, `pre-update`, or `pre-import`), schema version, and timestamp, and only the five most recent are kept. Each migration runs in a single transaction followed by integrity and foreign-key checks. A failed migration restores the pre-migration snapshot and reports the error instead of opening a damaged database. A database whose `user_version` is newer than the app knows is refused.

Deleting a project or note requires confirmation in the UI and moves it to Recently deleted. Todos, code snippets, commands, and attachments are deleted immediately after confirmation. Permanent deletes cascade through database rows, remove stored attachment copies, and close related terminal sessions and sticky windows.

## Updating, installers, and uninstalling

Program files are separate from app data. Installers replace only the program and shortcuts; the database, copied attachments, snapshots, and `settings.json` stay in the app data directory across installs, upgrades, and uninstalls.

### Automatic updates

When the build has an updater public key and endpoint, StickyDev checks `latest.json` on startup. A newer version opens an **Update available** dialog with the version and release notes; a failed startup check stays silent. **Check for updates** in Settings opens the same flow and reports when the app is up to date or when a check fails.

1. **Download update** downloads the installer, verifies its updater signature against the compiled public key, and shows progress and a verifying state. Download bytes stay in memory until install or dismissal.
2. Review the **Ready to install** confirmation and choose **Install and restart**, or **Not now** to discard the download.
3. Before handing off to the installer, StickyDev checks database integrity, writes `pre-update-v<current schema>-<timestamp>.db` in `backups/`, then launches the signed installer and restarts. If the snapshot fails, install is canceled.
4. On first launch of the new version, StickyDev writes the normal `pre-migration` snapshot and applies schema migrations.

Buttons are hidden while an operation is busy, and closing the dialog is blocked during download or install. Failures keep the dialog open with an error and a retry action.

### Building installers

On Windows, build the release executable, MSI and NSIS installers, and updater signatures:

```bash
TAURI_SIGNING_PRIVATE_KEY=<path-or-key> npm run tauri build
```

Bundle targets come from platform configs merged over `src-tauri/tauri.conf.json`: `tauri.windows.conf.json` (`msi`, `nsis`), `tauri.macos.conf.json` (`app`, `dmg`), and `tauri.linux.conf.json` (`deb`, `appimage`). `src-tauri/tauri.ci.conf.json` disables updater artifacts for unsigned Unix bundle jobs.

Because `createUpdaterArtifacts` is enabled, Tauri requires `TAURI_SIGNING_PRIVATE_KEY` (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` when set) for any Windows bundle build. Without it, the build stops with "A public key has been found, but no private key". Use `npm run tauri build -- --no-bundle` for an executable-only build.

Outputs:

- `src-tauri/target/release/bundle/msi/` (`.msi` and `.msi.sig`) on Windows
- `src-tauri/target/release/bundle/nsis/` (`.exe` setup and `.exe.sig`) on Windows
- `src-tauri/target/release/bundle/macos/` (`.app`) and `dmg/` (`.dmg`) on macOS
- `src-tauri/target/release/bundle/deb/` (`.deb`) and `appimage/` (`.AppImage`) on Linux
- `src-tauri/target/release/stickydev.exe` (unbundled executable on Windows)

The checked-in `src-tauri/tauri.conf.json` enables `createUpdaterArtifacts`, embeds the updater `pubkey`, and points `endpoints` at `https://github.com/hadyjsc/sticky-dev/releases/latest/download/latest.json`, with `requireSignedVersion: true` and passive Windows install mode. The embedded pubkey belongs to the local signing key kept outside the repository (`C:\Users\Avows\Documents\HES\key\stickydev.key`, minisign key ID `694F0174BFFB2B18`). Never commit that private key or print its contents. `npm run tauri:dev` merges `src-tauri/tauri.dev.conf.json`, which overrides only the identifier to `dev.stickydev.desktop.dev`, so development runs use the same updater public key and endpoint as release builds.

To build signed installers with the existing key:

```bash
TAURI_SIGNING_PRIVATE_KEY=<path to stickydev.key> npm run tauri build
```

Add `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` only when the key has a password. Tauri writes `.sig` files beside the MSI and NSIS installers, and those signatures are verified against the pubkey compiled into the app.

Windows Authenticode signing is separate from updater signing. To sign the installers, configure a certificate thumbprint and certificate requirement with `scripts/release-config.mjs` into the ignored `src-tauri/tauri.release.conf.json`, then pass it to the build:

```bash
STICKYDEV_CERT_THUMBPRINT=<40-char SHA-1 thumbprint> node scripts/release-config.mjs --out src-tauri/tauri.release.conf.json --require-cert
npm run tauri build -- --config src-tauri/tauri.release.conf.json
```

`scripts/release-config.mjs` also supports `--endpoint` or `--repository` overrides and `STICKYDEV_UPDATER_PUBKEY` when a different key pair is needed. Keep `src-tauri/tauri.release.conf.json` ignored and untracked.

Verify Authenticode signatures before publishing when the installers were signed:

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/verify-windows-signatures.ps1
```

The script requires a valid signature, signer certificate, timestamp countersignature, and, when `STICKYDEV_CERT_THUMBPRINT` is set, that thumbprint.

Generate release notes, checksums, and the update manifest:

```bash
npm run release:notes
```

`release:notes` accepts `--repository owner/repo` and `--tag vX.Y.Z`. When neither `GITHUB_REPOSITORY` nor `--repository` is set, it reads the GitHub repository from the updater endpoint in `src-tauri/tauri.conf.json`. It requires `.msi.sig` and `-setup.exe.sig` beside the installers. It writes `release-notes.md`, `SHA256SUMS.txt`, and `latest.json` to `src-tauri/target/release/bundle/`. The manifest lists `windows-x86_64-nsis`, `windows-x86_64-msi`, and a `windows-x86_64` fallback for the NSIS installer, each with its signature and asset URL, and the script prints the exact files to upload.

The NSIS installer installs per user without elevation into `%LOCALAPPDATA%\StickyDev`. The MSI is per machine, prompts for elevation, and installs into `C:\Program Files\StickyDev` on a clean machine; it reuses an install folder recorded by StickyDev in the registry when present. Both use the icon generated from `src-tauri/icons/app-icon.svg`.

### Version bump and release workflow

Five files record the app version. Update them together:

```bash
npm run bump:version 1.0.1
node scripts/bump-version.mjs --check
```

The script accepts strict `major.minor.patch` versions and updates `package.json`, root entries in `package-lock.json`, `src-tauri/Cargo.toml`, the `stickydev` package in `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`. It does not commit, tag, or edit `CHANGELOG.md`.

To publish a release manually:

1. Run `npm run bump:version <version>` and add a `## [<version>] - YYYY-MM-DD` section to `CHANGELOG.md`.
2. Run `npm ci`, `npm run format`, `npm run build`, `npm test`, `node scripts/bump-version.mjs --check`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, and `cargo test`. Build with `npm run tauri build -- --no-bundle` and run `npm run test:e2e` on Windows before tagging.
3. Build signed installers with `TAURI_SIGNING_PRIVATE_KEY` set to the local `stickydev.key` path:

   ```bash
   TAURI_SIGNING_PRIVATE_KEY=<path to stickydev.key> npm run tauri build
   ```

4. Run `npm run release:notes`. The script reads the repository from the updater endpoint, verifies the version matches `src-tauri/tauri.conf.json`, and writes `release-notes.md`, `SHA256SUMS.txt`, and `latest.json` to `src-tauri/target/release/bundle/`.
5. On GitHub, create or edit the release for tag `v<version>` and mark it as **Latest**. Upload these assets with their exact filenames:

   - `latest.json` from `src-tauri/target/release/bundle/`
   - The NSIS setup installer, for example `StickyDev_<version>_x64-setup.exe` from `src-tauri/target/release/bundle/nsis/`
   - The MSI installer, for example `StickyDev_<version>_x64_en-US.msi` from `src-tauri/target/release/bundle/msi/`
   - Optionally the `.sig` files beside both installers and `SHA256SUMS.txt`

   Paste `release-notes.md` into the release description. Asset filenames must match the URLs inside `latest.json`, and `latest.json` must be attached to the release marked Latest because the app fetches it from `/releases/latest/download/latest.json`.
6. Commit the changes and tag the commit as `v<version>`. Push only when needed.

Installed builds made before this updater configuration (including the 1.0.0 builds on the release page, whose `latest.json` and signatures are absent and whose endpoint list was empty) cannot update themselves. Install one 1.1.0 or later build manually; builds after that check the release page on startup and in Settings.

The repository has no continuous integration workflow; verification and publishing steps above run locally.

### Upgrading to a new version

1. Optionally export a backup from the Data menu before updating, especially if you rely on linked attachment paths.
2. Close StickyDev, including terminal tabs and sticky windows.
3. Run the new installer or use the in-app update flow.
4. Launch StickyDev. On first launch, a newer app finds the older schema in `stickydev.db` and runs missing migrations.

During that launch, StickyDev writes a `pre-migration-v<from schema>-<timestamp>.db` snapshot with `VACUUM INTO`, runs each migration in a transaction with `integrity_check` and `foreign_key_check`, and restores the snapshot and reports the error if anything fails. On success, existing rows and stored attachment files keep their IDs, timestamps, and contents. `settings.json` is untouched and carries over.

### Downgrades

A database newer than the installed app is refused, so an older build never modifies a newer schema. To return to an older build, close StickyDev and either import a backup exported before the upgrade from the older build or replace `stickydev.db` in the app data folder with a matching `pre-migration` snapshot from `backups/`. Migrations do not change stored attachment files. Backups exported by a newer schema are rejected by older builds.

### What uninstall does to app data

Both Windows installers were installed, upgraded, and uninstalled silently during the 0.2.0 verification run before the 1.0.0 release. The 1.0.0 and 1.1.0 releases have not repeated clean-machine installer and uninstall tests. Observed behavior from that run:

| Installer | Installs to | Uninstall entry | Shortcuts | Left behind after uninstall |
| --- | --- | --- | --- | --- |
| NSIS setup `.exe` | `%LOCALAPPDATA%\StickyDev` (per user, no elevation) | `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\StickyDev` | Start Menu in `%APPDATA%`, Desktop in the user profile | `%APPDATA%\dev.stickydev.desktop\`, `%LOCALAPPDATA%\dev.stickydev.desktop\`, `HKCU\Software\StickyDev\StickyDev` (install folder value) |
| MSI | `C:\Program Files\StickyDev` (per machine, elevation) | `HKLM\Software\Microsoft\Windows\CurrentVersion\Uninstall\{ProductCode}` | Start Menu in `%ProgramData%`, Public Desktop | `%APPDATA%\dev.stickydev.desktop\`, `%LOCALAPPDATA%\dev.stickydev.desktop\` |

Uninstall removes the install folder, shortcuts, and uninstall entry, and never deletes `stickydev.db`, `attachments/`, `backups/`, or `settings.json`. `%LOCALAPPDATA%\dev.stickydev.desktop` holds the WebView2 cache and is also left. To remove everything after uninstalling, delete both `dev.stickydev.desktop` folders. The MSI uninstaller also removes `HKLM\Software\StickyDev`; the NSIS uninstaller leaves `HKCU\Software\StickyDev\StickyDev`, which the MSI template can reuse as a previous install folder if you switch formats.

Linked attachments stay at their original paths and are unaffected by install, upgrade, or uninstall.

## Project structure

```text
design/                     Design reference files and design system
docs/                       Release notes template used by the release script
public/                     Static frontend assets (favicon)
scripts/                    Version bump, release config, release notes and manifest, Windows signature verification, and end-to-end harness scripts
src/                        React frontend
  components/               UI components (sidebar, notes, note content, todos, viewers, terminal, command history, sticky window, sticky visibility toggle, quick capture, archive and template dialogs, settings, shortcuts, move note, data menu, passphrase dialog, recently deleted, update dialog) and component tests
  hooks/                    Shared React hooks (attachment object URLs, relink, drag and keyboard reorder)
  lib/                      API bindings, environment variable validation, Markdown rendering and legacy conversion, rich-text note content helpers, todo list helpers, highlighting, CSV and delimiter sniffing, links, context menu suppression, menu keyboard navigation, shortcuts, formatting, and their unit tests
  state/                    Workspace, theme, terminal, and update flow providers and hooks
  styles/                   Tailwind entry, design tokens, base styles, and contrast token tests
  test/                     Vitest setup
src-tauri/                  Rust backend
  capabilities/             Minimal Tauri capability sets for main, sticky, and quick-capture windows
  examples/                 Fixture generator (make_fixtures.rs)
  icons/                    App icon source (app-icon.svg) and generated icon set
  migrations/               SQLite schema migrations (0001 through 0010)
  src/backup.rs             Pre-migration, pre-update, and pre-import snapshots, backup export, inspect, and import, and encrypted `.stn` backup encoding
  src/encryption.rs         Argon2id key derivation, ChaCha20-Poly1305 backup encryption, and passphrase validation
  src/db/                   Database models, queries, migrations runner, command run history, templates, sticky window state, trash queries
  src/files/                Attachment storage, type detection, link and file opening
  src/settings.rs           Validated app settings loaded from and saved to settings.json
  src/shortcuts.rs          Opt-in global quick-capture shortcut registration and sync
  src/shell/                Command invocation building, environment propagation, WSL helpers, and Windows and Unix new-window launchers
  src/terminal/             PTY sessions, run recording, process kill, and terminal manager
  src/sticky.rs             Floating sticky window management
  src/tray.rs               Tray icon, menu, and pending tray action handoff
  src/update.rs             Updater commands, phase lock, download events, and pre-update snapshot
  tests/fixtures/           Released schema fixture databases (v1.db through v8.db), tested through schema v12
  tauri.conf.json           Base Tauri config
  tauri.windows.conf.json   Windows bundle targets (msi, nsis)
  tauri.macos.conf.json     macOS bundle targets (app, dmg)
  tauri.linux.conf.json     Linux bundle targets (deb, appimage)
  tauri.ci.conf.json        CI override for unsigned Unix bundles (no updater artifacts)
AGENTS.md                   Single maintainer guide for human contributors and AI agents
CHANGELOG.md                Release history
LICENSE                     MIT license
```

## Contributing

Contributor and AI-agent maintenance rules, architecture notes, testing gates, release steps, and known limitations are consolidated in [AGENTS.md](AGENTS.md).

## License

StickyDev is released under the MIT License. See [LICENSE](LICENSE) for the full text.
