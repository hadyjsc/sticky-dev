use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};

const MIGRATIONS: [&str; 8] = [
    include_str!("../migrations/0001_init.sql"),
    include_str!("../migrations/0002_titles.sql"),
    include_str!("../migrations/0003_soft_delete.sql"),
    include_str!("../migrations/0004_command_runs_env.sql"),
    include_str!("../migrations/0005_organize_capture.sql"),
    include_str!("../migrations/0006_cross_platform_shells.sql"),
    include_str!("../migrations/0007_note_body.sql"),
    include_str!("../migrations/0008_note_content_html.sql"),
];

fn main() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures");
    std::fs::create_dir_all(&dir).expect("fixtures dir");
    for version in 1..=MIGRATIONS.len() {
        let path = dir.join(format!("v{version}.db"));
        build(&path, version);
        println!("wrote {} (schema version {version})", path.display());
    }
}

fn build(path: &Path, version: usize) {
    if path.exists() {
        std::fs::remove_file(path).expect("remove old fixture");
    }
    let conn = Connection::open(path).expect("open fixture");
    conn.pragma_update(None, "foreign_keys", "OFF")
        .expect("fk off");
    {
        let tx = conn.unchecked_transaction().expect("tx");
        for sql in &MIGRATIONS[..version] {
            tx.execute_batch(sql).expect("migration");
        }
        tx.commit().expect("commit");
    }
    conn.pragma_update(None, "foreign_keys", "ON")
        .expect("fk on");
    {
        let tx = conn.unchecked_transaction().expect("tx");
        seed(&tx, version);
        tx.pragma_update(None, "user_version", version as i64)
            .expect("user_version");
        tx.commit().expect("commit");
    }
    conn.execute_batch("VACUUM").expect("compact");
}

fn seed(tx: &Connection, version: usize) {
    tx.execute(
        "INSERT INTO projects (id, name, color, sort_order, created_at, updated_at)
         VALUES (1, 'Core API', 'amber', 0, '2026-01-05T09:00:00.000Z', '2026-01-06T10:30:00.000Z')",
        [],
    )
    .expect("project 1");
    tx.execute(
        "INSERT INTO projects (id, name, color, sort_order, created_at, updated_at)
         VALUES (2, 'Docs', 'sage', 1, '2026-01-07T08:15:00.000Z', '2026-01-07T08:15:00.000Z')",
        [],
    )
    .expect("project 2");

    tx.execute(
        "INSERT INTO notes (id, project_id, title, color, pinned, sort_order, trusted_for_commands, created_at, updated_at)
         VALUES (1, 1, 'Auth middleware refactor', 'cobalt', 1, 0, 1,
                 '2026-01-05T09:05:00.000Z', '2026-01-08T11:45:00.000Z')",
        [],
    )
    .expect("note 1");
    tx.execute(
        "INSERT INTO notes (id, project_id, title, color, pinned, sort_order, trusted_for_commands, created_at, updated_at)
         VALUES (2, 1, 'Rate limiter notes', 'rose', 0, 1, 0,
                 '2026-01-06T14:20:00.000Z', '2026-01-06T14:20:00.000Z')",
        [],
    )
    .expect("note 2");
    tx.execute(
        "INSERT INTO notes (id, project_id, title, color, pinned, sort_order, trusted_for_commands, created_at, updated_at)
         VALUES (3, 2, 'Deploy checklist', 'amber', 0, 0, 0,
                 '2026-01-07T08:30:00.000Z', '2026-01-07T08:30:00.000Z')",
        [],
    )
    .expect("note 3");

    let todos = [
        (
            1,
            1,
            "Verify token refresh",
            "Check refresh rotates the token.",
            "open",
            0,
            "2026-01-05T09:10:00.000Z",
            "2026-01-05T09:10:00.000Z",
        ),
        (
            2,
            1,
            "Add rotation tests",
            "Cover expiry and replay.",
            "done",
            1,
            "2026-01-05T09:12:00.000Z",
            "2026-01-06T10:00:00.000Z",
        ),
        (
            3,
            2,
            "Tune burst limit",
            "",
            "open",
            0,
            "2026-01-06T14:25:00.000Z",
            "2026-01-06T14:25:00.000Z",
        ),
        (
            4,
            3,
            "Tag release",
            "Push v1.4.0 after smoke tests.",
            "open",
            0,
            "2026-01-07T08:35:00.000Z",
            "2026-01-07T08:35:00.000Z",
        ),
    ];
    for (id, note_id, title, body, status, sort, created, updated) in todos {
        tx.execute(
            "INSERT INTO todos (id, note_id, title, body_markdown, status, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![id, note_id, title, body, status, sort, created, updated],
        )
        .expect("todo");
    }

    if version >= 2 {
        tx.execute(
            "INSERT INTO code_blocks (id, note_id, title, language, code, sort_order, created_at, updated_at)
             VALUES (1, 1, 'Fetch helper', 'rust', 'pub fn fetch() -> Result<(), Error> { Ok(()) }', 0,
                     '2026-01-05T09:20:00.000Z', '2026-01-05T09:20:00.000Z')",
            [],
        )
        .expect("code block 1");
        tx.execute(
            "INSERT INTO code_blocks (id, note_id, title, language, code, sort_order, created_at, updated_at)
             VALUES (2, 2, '', 'typescript', 'const limit = 100;', 0,
                     '2026-01-06T14:30:00.000Z', '2026-01-06T14:30:00.000Z')",
            [],
        )
        .expect("code block 2");
        tx.execute(
            "INSERT INTO commands (id, note_id, title, shell, wsl_distro, cwd, command_text, sort_order, created_at, updated_at)
             VALUES (1, 1, 'Run Integration Server', 'powershell', '', 'C:\\dev\\core-api', 'npm run dev:integration', 0,
                     '2026-01-05T09:30:00.000Z', '2026-01-05T09:30:00.000Z')",
            [],
        )
        .expect("command 1");
        tx.execute(
            "INSERT INTO commands (id, note_id, title, shell, wsl_distro, cwd, command_text, sort_order, created_at, updated_at)
             VALUES (2, 2, 'Tail API logs', 'wsl', 'Ubuntu', '/home/dev/core-api', 'journalctl -fu api', 0,
                     '2026-01-06T14:35:00.000Z', '2026-01-06T14:35:00.000Z')",
            [],
        )
        .expect("command 2");
        tx.execute(
            "INSERT INTO commands (id, note_id, title, shell, wsl_distro, cwd, command_text, sort_order, created_at, updated_at)
             VALUES (3, 3, '', 'cmd', '', 'C:\\dev\\docs', 'mkdocs serve', 0,
                     '2026-01-07T08:40:00.000Z', '2026-01-07T08:40:00.000Z')",
            [],
        )
        .expect("command 3");
    } else {
        tx.execute(
            "INSERT INTO code_blocks (id, note_id, language, code, sort_order, created_at, updated_at)
             VALUES (1, 1, 'rust', 'pub fn fetch() -> Result<(), Error> { Ok(()) }', 0,
                     '2026-01-05T09:20:00.000Z', '2026-01-05T09:20:00.000Z')",
            [],
        )
        .expect("code block 1");
        tx.execute(
            "INSERT INTO commands (id, note_id, shell, wsl_distro, cwd, command_text, sort_order, created_at, updated_at)
             VALUES (1, 1, 'powershell', '', 'C:\\dev\\core-api', 'npm run dev:integration', 0,
                     '2026-01-05T09:30:00.000Z', '2026-01-05T09:30:00.000Z')",
            [],
        )
        .expect("command 1");
    }

    tx.execute(
        "INSERT INTO attachments (id, note_id, mode, source_path, stored_path, original_name, mime_type, kind, size_bytes, sort_order, created_at)
         VALUES (1, 1, 'copy', 'C:\\dev\\specs\\auth-spec.md', NULL, 'auth-spec.md', 'text/markdown', 'markdown', 2048, 0,
                 '2026-01-05T09:40:00.000Z')",
        [],
    )
    .expect("attachment 1");
    tx.execute(
        "INSERT INTO attachments (id, note_id, mode, source_path, stored_path, original_name, mime_type, kind, size_bytes, sort_order, created_at)
         VALUES (2, 3, 'link', 'C:\\dev\\docs\\deploy.pdf', NULL, 'deploy.pdf', 'application/pdf', 'pdf', 81920, 0,
                 '2026-01-07T08:45:00.000Z')",
        [],
    )
    .expect("attachment 2");

    if version >= 3 {
        tx.execute(
            "INSERT INTO projects (id, name, color, sort_order, created_at, updated_at, deleted_at)
             VALUES (3, 'Old scratchpad', 'slate', 2, '2026-01-02T07:00:00.000Z', '2026-02-01T10:00:00.000Z',
                     '2026-02-01T10:00:00.000Z')",
            [],
        )
        .expect("project 3");
        tx.execute(
            "INSERT INTO notes (id, project_id, title, color, pinned, sort_order, trusted_for_commands, created_at, updated_at, deleted_at)
             VALUES (4, 3, 'Spike: queue worker', 'violet', 0, 0, 0,
                     '2026-01-03T12:00:00.000Z', '2026-02-01T10:00:00.000Z', '2026-02-01T10:00:00.000Z')",
            [],
        )
        .expect("note 4");
        tx.execute(
            "INSERT INTO notes (id, project_id, title, color, pinned, sort_order, trusted_for_commands, created_at, updated_at, deleted_at)
             VALUES (5, 2, 'Scratch ideas', 'amber', 0, 1, 0,
                     '2026-01-07T09:00:00.000Z', '2026-02-02T09:00:00.000Z', '2026-02-02T09:00:00.000Z')",
            [],
        )
        .expect("note 5");
    }

    if version >= 4 {
        tx.execute(
            "UPDATE commands SET env_vars = ?1 WHERE id = 1",
            params![r#"[{"key":"API_TOKEN","value":"dev-token"}]"#],
        )
        .expect("command 1 env");
        tx.execute(
            "INSERT INTO command_runs
               (id, note_id, command_id, title, shell, wsl_distro, cwd, command_text, env_vars,
                run_mode, status, started_at, ended_at, exit_code)
             VALUES (1, 1, 1, 'Run Integration Server', 'powershell', '', 'C:\\dev\\core-api',
                     'npm run dev:integration',
                     '[{\"key\":\"API_TOKEN\",\"value\":\"dev-token\"}]',
                     'tab', 'completed', '2026-01-08T11:50:00.000Z', '2026-01-08T11:51:00.000Z', 0)",
            [],
        )
        .expect("command run 1");
    }

    if version >= 5 {
        tx.execute(
            "UPDATE notes SET archived_at = '2026-02-03T09:00:00.000Z' WHERE id = 2",
            [],
        )
        .expect("archive note 2");
        tx.execute(
            "INSERT INTO sticky_windows (note_id, slot, x, y, width, height, pinned)
             VALUES (1, 1, 140, 90, 360, 440, 1)",
            [],
        )
        .expect("sticky window 1");
        tx.execute(
            "INSERT INTO sticky_windows (note_id, slot, x, y, width, height, pinned)
             VALUES (1, 2, NULL, NULL, 344, 424, 0)",
            [],
        )
        .expect("sticky window 2");
        tx.execute(
            "INSERT INTO note_templates (id, name, title, todos, code_blocks, builtin, created_at, updated_at)
             VALUES (4, 'My standup', 'Standup',
                     '[{\"title\":\"What I did\",\"bodyMarkdown\":\"\"}]',
                     '[{\"title\":\"Snippet\",\"language\":\"rust\",\"code\":\"fn main() {}\"}]',
                     0, '2026-02-04T09:00:00.000Z', '2026-02-04T09:00:00.000Z')",
            [],
        )
        .expect("user template");
    }

    if version >= 6 {
        tx.execute(
            "INSERT INTO commands (id, note_id, title, shell, wsl_distro, cwd, command_text, sort_order, created_at, updated_at)
             VALUES (4, 1, 'Run crate tests', 'bash', '', '/home/dev/core-api', 'cargo test', 1,
                     '2026-02-05T09:00:00.000Z', '2026-02-05T09:00:00.000Z')",
            [],
        )
        .expect("bash command");
        tx.execute(
            "INSERT INTO command_runs
               (id, note_id, command_id, title, shell, wsl_distro, cwd, command_text, env_vars,
                run_mode, status, started_at, ended_at, exit_code)
             VALUES (2, 1, 4, 'Run crate tests', 'bash', '', '/home/dev/core-api', 'cargo test', '[]',
                     'new-window', 'launched', '2026-02-05T09:05:00.000Z', NULL, NULL)",
            [],
        )
        .expect("bash command run");
    }

    if version >= 8 {
        tx.execute(
            "UPDATE notes SET body_html = ?1 WHERE id = 1",
            params!["<h2>Auth notes</h2><ul><li><p>Check refresh rotation</p></li><li><p>See <a href=\"https://example.com/auth\">https://example.com/auth</a></p></li></ul>"],
        )
        .expect("note 1 body");
        tx.execute(
            "UPDATE note_templates SET body_html = ?1 WHERE id = 4",
            params!["<h2>Standup</h2><p>What I shipped yesterday.</p>"],
        )
        .expect("template 4 body");
    } else if version >= 7 {
        tx.execute(
            "UPDATE notes SET body_markdown = ?1 WHERE id = 1",
            params!["## Auth notes\n\n- Check refresh rotation\n- See https://example.com/auth"],
        )
        .expect("note 1 body");
        tx.execute(
            "UPDATE note_templates SET body_markdown = ?1 WHERE id = 4",
            params!["## Standup\n\nWhat I shipped yesterday."],
        )
        .expect("template 4 body");
    }
}
