use rusqlite::types::Type;
use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::{Note, NoteTemplate, TemplateCodeBlock, TemplateTodo};

use super::{check_len, clean_optional, clean_required, validate_language};

const COLUMNS: &str =
    "id, name, title, body_html, todos, code_blocks, builtin, created_at, updated_at";

pub const MAX_TEMPLATE_TODOS: usize = 50;
pub const MAX_TEMPLATE_CODE_BLOCKS: usize = 50;

fn decode_json<T: serde::de::DeserializeOwned>(
    raw: &str,
    column: usize,
) -> rusqlite::Result<Vec<T>> {
    serde_json::from_str(raw).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(column, Type::Text, Box::new(error))
    })
}

fn encode_list<T: serde::Serialize>(label: &str, values: &[T]) -> AppResult<String> {
    serde_json::to_string(values)
        .map_err(|error| AppError::Data(format!("Could not encode template {label}: {error}")))
}

fn map_template(row: &Row<'_>) -> rusqlite::Result<NoteTemplate> {
    Ok(NoteTemplate {
        id: row.get(0)?,
        name: row.get(1)?,
        title: row.get(2)?,
        body_html: row.get(3)?,
        todos: decode_json(&row.get::<_, String>(4)?, 4)?,
        code_blocks: decode_json(&row.get::<_, String>(5)?, 5)?,
        builtin: row.get::<_, i64>(6)? != 0,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

pub fn list(conn: &Connection) -> AppResult<Vec<NoteTemplate>> {
    let sql = format!("SELECT {COLUMNS} FROM note_templates ORDER BY builtin DESC, id");
    collect(conn, &sql)
}

pub fn list_user(conn: &Connection) -> AppResult<Vec<NoteTemplate>> {
    let sql = format!("SELECT {COLUMNS} FROM note_templates WHERE builtin = 0 ORDER BY id");
    collect(conn, &sql)
}

fn collect(conn: &Connection, sql: &str) -> AppResult<Vec<NoteTemplate>> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], map_template)?;
    let mut templates = Vec::new();
    for row in rows {
        templates.push(row?);
    }
    Ok(templates)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<NoteTemplate> {
    let sql = format!("SELECT {COLUMNS} FROM note_templates WHERE id = ?1");
    conn.query_row(&sql, [id], map_template)
        .optional()?
        .ok_or_else(|| AppError::NotFound("Template not found.".to_owned()))
}

fn clean_todos(todos: &[TemplateTodo]) -> AppResult<Vec<TemplateTodo>> {
    if todos.len() > MAX_TEMPLATE_TODOS {
        return Err(AppError::Validation(format!(
            "A template can hold at most {MAX_TEMPLATE_TODOS} todos."
        )));
    }
    todos
        .iter()
        .map(|todo| {
            Ok(TemplateTodo {
                title: clean_required("Template todo", &todo.title, 300)?,
                body_markdown: {
                    check_len("Todo description", &todo.body_markdown, 100_000)?;
                    todo.body_markdown.clone()
                },
            })
        })
        .collect()
}

fn clean_code_blocks(blocks: &[TemplateCodeBlock]) -> AppResult<Vec<TemplateCodeBlock>> {
    if blocks.len() > MAX_TEMPLATE_CODE_BLOCKS {
        return Err(AppError::Validation(format!(
            "A template can hold at most {MAX_TEMPLATE_CODE_BLOCKS} code snippets."
        )));
    }
    blocks
        .iter()
        .map(|block| {
            validate_language(&block.language)?;
            check_len("Code snippet", &block.code, 200_000)?;
            Ok(TemplateCodeBlock {
                title: clean_optional("Code title", &block.title, 120)?,
                language: block.language.clone(),
                code: block.code.clone(),
            })
        })
        .collect()
}

pub fn create(
    conn: &Connection,
    name: &str,
    title: &str,
    body_html: &str,
    todos: &[TemplateTodo],
    code_blocks: &[TemplateCodeBlock],
) -> AppResult<NoteTemplate> {
    let name = clean_required("Template name", name, 80)?;
    let title = clean_optional("Template title", title, 200)?;
    check_len("Note content", body_html, 100_000)?;
    let todos = clean_todos(todos)?;
    let code_blocks = clean_code_blocks(code_blocks)?;
    conn.execute(
        "INSERT INTO note_templates (name, title, body_html, todos, code_blocks) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            name,
            title,
            body_html,
            encode_list("todos", &todos)?,
            encode_list("code blocks", &code_blocks)?
        ],
    )?;
    get(conn, conn.last_insert_rowid())
}

pub fn delete(conn: &Connection, id: i64) -> AppResult<()> {
    let existing = get(conn, id)?;
    if existing.builtin {
        return Err(AppError::Validation(
            "Built-in templates cannot be deleted.".to_owned(),
        ));
    }
    conn.execute("DELETE FROM note_templates WHERE id = ?1", [id])?;
    Ok(())
}

pub fn instantiate(conn: &mut Connection, project_id: i64, template_id: i64) -> AppResult<Note> {
    let template = get(conn, template_id)?;
    let tx = conn.transaction()?;
    let project_exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1 AND deleted_at IS NULL)",
        [project_id],
        |row| row.get(0),
    )?;
    if !project_exists {
        return Err(AppError::Validation("Project no longer exists.".to_owned()));
    }
    let sort_order: i64 = tx.query_row(
        "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM notes
         WHERE project_id = ?1 AND deleted_at IS NULL",
        [project_id],
        |row| row.get(0),
    )?;
    let title = if template.title.is_empty() {
        "Untitled note".to_owned()
    } else {
        template.title.clone()
    };
    tx.execute(
        "INSERT INTO notes (project_id, title, body_html, sort_order) VALUES (?1, ?2, ?3, ?4)",
        params![project_id, title, template.body_html, sort_order],
    )?;
    let note_id = tx.last_insert_rowid();
    {
        let mut todo_stmt = tx.prepare(
            "INSERT INTO todos (note_id, title, body_markdown, sort_order)
             VALUES (?1, ?2, ?3, ?4)",
        )?;
        for (index, todo) in template.todos.iter().enumerate() {
            todo_stmt.execute(params![
                note_id,
                todo.title,
                todo.body_markdown,
                index as i64
            ])?;
        }
        let mut code_stmt = tx.prepare(
            "INSERT INTO code_blocks (note_id, title, language, code, sort_order)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )?;
        for (index, block) in template.code_blocks.iter().enumerate() {
            code_stmt.execute(params![
                note_id,
                block.title,
                block.language,
                block.code,
                index as i64
            ])?;
        }
    }
    tx.commit()?;
    super::notes::get(conn, note_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{code_blocks, notes, open_in_memory, projects, todos};

    #[test]
    fn built_in_templates_are_seeded_and_protected() {
        let conn = open_in_memory().expect("in-memory database");
        let templates = list(&conn).expect("templates");
        let names: Vec<&str> = templates.iter().map(|item| item.name.as_str()).collect();
        assert_eq!(
            names,
            vec!["Bug investigation", "Meeting notes", "Release checklist"]
        );
        assert!(templates.iter().all(|item| item.builtin));
        assert_eq!(templates[0].title, "Bug investigation");
        assert_eq!(templates[0].todos.len(), 5);

        let builtin_error = delete(&conn, templates[1].id).expect_err("built-in delete");
        assert!(builtin_error.to_string().contains("Built-in templates"));
        assert!(get(&conn, templates[1].id).is_ok());
        assert!(delete(&conn, 9999).is_err());

        let custom = create(&conn, "My template", "", "", &[], &[]).expect("custom template");
        assert!(!custom.builtin);
        assert_eq!(list_user(&conn).expect("user templates").len(), 1);
        delete(&conn, custom.id).expect("delete custom");
        assert!(get(&conn, custom.id).is_err());
        assert!(delete(&conn, custom.id).is_err());
    }

    #[test]
    fn create_trims_and_validates_template_content() {
        let conn = open_in_memory().expect("in-memory database");
        let created = create(
            &conn,
            "  API endpoint  ",
            "  API endpoint  ",
            "<h2>Notes</h2><p>Keep leading spacing.</p>",
            &[TemplateTodo {
                title: "  Add validation  ".to_owned(),
                body_markdown: "Reject bad input.".to_owned(),
            }],
            &[TemplateCodeBlock {
                title: "  handler  ".to_owned(),
                language: "typescript".to_owned(),
                code: "export {}".to_owned(),
            }],
        )
        .expect("template");
        assert_eq!(created.name, "API endpoint");
        assert_eq!(created.title, "API endpoint");
        assert_eq!(
            created.body_html,
            "<h2>Notes</h2><p>Keep leading spacing.</p>"
        );
        assert_eq!(created.todos[0].title, "Add validation");
        assert_eq!(created.code_blocks[0].title, "handler");

        assert!(create(&conn, "   ", "", "", &[], &[]).is_err());
        assert!(create(&conn, &"x".repeat(81), "", "", &[], &[]).is_err());
        assert!(create(&conn, "Too long", "", &"x".repeat(100_001), &[], &[]).is_err());
        assert!(create(
            &conn,
            "Bad todo",
            "",
            "",
            &[TemplateTodo {
                title: "  ".to_owned(),
                body_markdown: String::new(),
            }],
            &[]
        )
        .is_err());
        assert!(create(
            &conn,
            "Bad language",
            "",
            "",
            &[],
            &[TemplateCodeBlock {
                title: String::new(),
                language: "cobol".to_owned(),
                code: String::new(),
            }]
        )
        .is_err());
        let too_many = vec![
            TemplateTodo {
                title: "Item".to_owned(),
                body_markdown: String::new(),
            };
            MAX_TEMPLATE_TODOS + 1
        ];
        assert!(create(&conn, "Too many", "", "", &too_many, &[]).is_err());
    }

    #[test]
    fn instantiate_creates_a_note_with_ordered_todos_and_snippets() {
        let conn = &mut open_in_memory().expect("in-memory database");
        let project = projects::create(conn, "Core API", "amber").expect("project");
        let template = create(
            conn,
            "Endpoint",
            "New endpoint",
            "<h2>Endpoint</h2><p>Write the handler notes here.</p>",
            &[
                TemplateTodo {
                    title: "First step".to_owned(),
                    body_markdown: "Start here.".to_owned(),
                },
                TemplateTodo {
                    title: "Second step".to_owned(),
                    body_markdown: String::new(),
                },
            ],
            &[TemplateCodeBlock {
                title: "Stub".to_owned(),
                language: "rust".to_owned(),
                code: "fn handler() {}".to_owned(),
            }],
        )
        .expect("template");

        let note = instantiate(conn, project.id, template.id).expect("note");
        assert_eq!(note.title, "New endpoint");
        assert_eq!(note.project_id, project.id);
        assert_eq!(
            note.body_html,
            "<h2>Endpoint</h2><p>Write the handler notes here.</p>"
        );

        let note_todos: Vec<String> = todos::list(conn)
            .expect("todos")
            .into_iter()
            .filter(|todo| todo.note_id == note.id)
            .map(|todo| todo.title)
            .collect();
        assert_eq!(note_todos, vec!["First step", "Second step"]);
        let blocks: Vec<(String, String)> = code_blocks::list(conn)
            .expect("blocks")
            .into_iter()
            .filter(|block| block.note_id == note.id)
            .map(|block| (block.title, block.code))
            .collect();
        assert_eq!(
            blocks,
            vec![("Stub".to_owned(), "fn handler() {}".to_owned())]
        );

        let untitled = create(conn, "Blank", "  ", "", &[], &[]).expect("blank template");
        let blank_note = instantiate(conn, project.id, untitled.id).expect("blank note");
        assert_eq!(blank_note.title, "Untitled note");
        assert_eq!(blank_note.body_html, "");
        assert!(todos::list(conn)
            .expect("todos")
            .into_iter()
            .all(|todo| todo.note_id != blank_note.id));

        assert!(instantiate(conn, 9999, template.id).is_err());
        assert!(instantiate(conn, project.id, 9999).is_err());
        projects::soft_delete(conn, project.id).expect("delete project");
        assert!(instantiate(conn, project.id, template.id).is_err());
        assert!(notes::get(conn, note.id).is_err());
    }
}
