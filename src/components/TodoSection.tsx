import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { errorMessage } from "../lib/errors";
import { continueListOnEnter } from "../lib/markdownList";
import { showNotice } from "../lib/notice";
import { isModKey } from "../lib/shortcuts";
import { titleOrFallback } from "../lib/text";
import { useTheme } from "../state/theme";
import { useWorkspace, type TodoPatch } from "../state/workspace";
import type { Note, Theme, Todo } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { MarkdownListToolbar } from "./MarkdownListToolbar";
import { MarkdownView } from "./MarkdownView";
import { StickyVisibilityToggle } from "./StickyVisibilityToggle";

function handleListEnter(
  event: KeyboardEvent<HTMLTextAreaElement>,
  value: string,
  onChange: (next: string) => void,
) {
  if (
    event.key !== "Enter" ||
    event.shiftKey ||
    event.altKey ||
    event.nativeEvent.isComposing ||
    isModKey(event)
  ) {
    return;
  }
  const textarea = event.currentTarget;
  if (textarea.selectionStart !== textarea.selectionEnd) {
    return;
  }
  const edit = continueListOnEnter(value, textarea.selectionStart);
  if (!edit) {
    return;
  }
  event.preventDefault();
  onChange(edit.value);
  window.requestAnimationFrame(() => {
    if (textarea.isConnected) {
      textarea.focus();
      textarea.setSelectionRange(edit.caret, edit.caret);
    }
  });
}

interface TodoSectionProps {
  note: Note;
}

interface TodoItemProps {
  todo: Todo;
  title: string;
  expanded: boolean;
  theme: Theme;
  dragging: boolean;
  dropTarget: boolean;
  onToggleExpand: () => void;
  onToggleStatus: (todo: Todo, done: boolean) => void;
  onUpdate: (id: number, patch: TodoPatch, immediate?: boolean) => void;
  onSavedBody: (id: number, hasBody: boolean) => void;
  onRequestDelete: (todo: Todo) => void;
  onMoveByKeyboard: (todo: Todo, direction: -1 | 1) => void;
  onDragStart: (event: DragEvent<HTMLButtonElement>, todo: Todo) => void;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLElement>, todo: Todo) => void;
  onDrop: (event: DragEvent<HTMLElement>, todo: Todo) => void;
}

function TodoItem({
  todo,
  title,
  expanded,
  theme,
  dragging,
  dropTarget,
  onToggleExpand,
  onToggleStatus,
  onUpdate,
  onSavedBody,
  onRequestDelete,
  onMoveByKeyboard,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: TodoItemProps) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(todo.title);
  const [draftBody, setDraftBody] = useState(todo.bodyMarkdown);
  const [editError, setEditError] = useState<string | null>(null);
  const editTitleRef = useRef<HTMLInputElement>(null);
  const editBodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (editing) {
      editTitleRef.current?.focus();
      editTitleRef.current?.select();
    }
  }, [editing]);

  const hasBody = todo.bodyMarkdown.trim().length > 0;
  const done = todo.status === "done";

  function startEditing() {
    setDraftTitle(todo.title);
    setDraftBody(todo.bodyMarkdown);
    setEditError(null);
    setEditing(true);
  }

  function cancelEditing() {
    setEditing(false);
    setEditError(null);
  }

  function handleEditSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedTitle = draftTitle.trim();
    if (!trimmedTitle) {
      setEditError("Enter a todo title.");
      editTitleRef.current?.focus();
      return;
    }
    const trimmedBody = draftBody.trim();
    onUpdate(todo.id, { title: trimmedTitle, bodyMarkdown: trimmedBody }, true);
    onSavedBody(todo.id, trimmedBody.length > 0);
    setEditing(false);
    setEditError(null);
  }

  return (
    <li>
      <article
        onDragOver={(event) => onDragOver(event, todo)}
        onDrop={(event) => onDrop(event, todo)}
        className={`rounded-md border bg-surface-container-low p-md transition-colors duration-100 ease-out ${
          dropTarget
            ? "border-primary ring-2 ring-primary ring-offset-2 ring-offset-background"
            : "border-outline-variant"
        } ${dragging ? "opacity-60" : ""}`}
      >
        <div className="flex items-start gap-sm">
          <button
            type="button"
            draggable
            onDragStart={(event) => onDragStart(event, todo)}
            onDragEnd={onDragEnd}
            onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
              if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
                event.preventDefault();
                onMoveByKeyboard(todo, event.key === "ArrowUp" ? -1 : 1);
              }
            }}
            aria-label={`Reorder ${title}. Drag, or press Alt plus Arrow Up or Arrow Down.`}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
            title="Drag to reorder. Alt+Arrow keys also move this todo."
            className="-mt-0.5 -ml-1 inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded-sm text-on-surface-variant transition-colors duration-100 ease-out hover:bg-surface-container-high hover:text-on-surface active:cursor-grabbing"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              drag_indicator
            </span>
          </button>

          <input
            type="checkbox"
            checked={done}
            onChange={(event) => onToggleStatus(todo, event.target.checked)}
            aria-label={done ? `Mark "${title}" as open` : `Mark "${title}" as done`}
            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary"
          />

          <div className="min-w-0 flex-1">
            {editing ? (
              <form
                onSubmit={handleEditSubmit}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.stopPropagation();
                    cancelEditing();
                  }
                }}
                aria-label={`Edit todo: ${title}`}
                className="flex flex-col gap-sm"
              >
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`edit-todo-title-${todo.id}`}
                    className="text-label-sm text-on-surface-variant"
                  >
                    Title
                  </label>
                  <input
                    id={`edit-todo-title-${todo.id}`}
                    ref={editTitleRef}
                    value={draftTitle}
                    onChange={(event) => setDraftTitle(event.target.value)}
                    maxLength={300}
                    className="field"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`edit-todo-body-${todo.id}`}
                    className="text-label-sm text-on-surface-variant"
                  >
                    Description
                  </label>
                  <MarkdownListToolbar
                    textareaRef={editBodyRef}
                    controlsId={`edit-todo-body-${todo.id}`}
                    label="Edit description formatting"
                    onChange={setDraftBody}
                  />
                  <textarea
                    id={`edit-todo-body-${todo.id}`}
                    ref={editBodyRef}
                    value={draftBody}
                    onChange={(event) => setDraftBody(event.target.value)}
                    onKeyDown={(event) => handleListEnter(event, draftBody, setDraftBody)}
                    maxLength={100000}
                    rows={4}
                    placeholder="Description (links like https://... auto-convert to clickable hyperlinks)"
                    className="field"
                  />
                  <p className="text-body-sm text-on-surface-variant">
                    Markdown supported. Use the list buttons for bullet, numbered, and nested lists.
                    URLs auto-link when saved.
                  </p>
                </div>
                {editError ? (
                  <p role="alert" className="text-body-sm text-error">
                    {editError}
                  </p>
                ) : null}
                <div className="flex justify-end gap-xs">
                  <button type="button" className="btn btn-ghost" onClick={cancelEditing}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary">
                    Save changes
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="flex items-start justify-between gap-sm">
                  <p
                    className={`min-w-0 flex-1 [overflow-wrap:anywhere] text-title-sm ${
                      done ? "text-on-surface-variant line-through" : "text-on-surface"
                    }`}
                  >
                    {title}
                  </p>
                  <div className="-mt-1 -mr-1 flex shrink-0 items-center gap-0.5">
                    {hasBody ? (
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={onToggleExpand}
                        aria-expanded={expanded}
                        aria-label={
                          expanded
                            ? `Collapse description for ${title}`
                            : `Expand description for ${title}`
                        }
                        title={expanded ? "Collapse description" : "Expand description"}
                      >
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                          {expanded ? "expand_less" : "expand_more"}
                        </span>
                      </button>
                    ) : null}
                    <StickyVisibilityToggle
                      visible={todo.showOnSticky}
                      itemName={`todo "${title}"`}
                      onToggle={() => onUpdate(todo.id, { showOnSticky: !todo.showOnSticky }, true)}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={startEditing}
                      aria-label={`Edit todo: ${title}`}
                      title="Edit todo"
                    >
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        edit
                      </span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn hover:text-error"
                      onClick={() => onRequestDelete(todo)}
                      aria-label={`Delete todo: ${title}`}
                      title="Delete todo"
                    >
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        delete
                      </span>
                    </button>
                  </div>
                </div>
                {expanded && hasBody ? (
                  <div className="mt-sm border-l-2 border-primary pl-md">
                    <MarkdownView source={todo.bodyMarkdown} theme={theme} />
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </article>
    </li>
  );
}

export function TodoSection({ note }: TodoSectionProps) {
  const { todos, createTodo, updateTodo, deleteTodo, reorderTodos } = useWorkspace();
  const { theme } = useTheme();

  const noteTodos = todos.filter((todo) => todo.noteId === note.id);

  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => {
    const firstWithBody = noteTodos.find((todo) => todo.bodyMarkdown.trim().length > 0);
    return firstWithBody ? new Set([firstWithBody.id]) : new Set();
  });

  const [showAddForm, setShowAddForm] = useState(false);
  const [addTitle, setAddTitle] = useState("");
  const [addBody, setAddBody] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const addTitleRef = useRef<HTMLInputElement>(null);
  const addBodyRef = useRef<HTMLTextAreaElement>(null);

  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<Todo | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (showAddForm) {
      addTitleRef.current?.focus();
    }
  }, [showAddForm]);

  const doneCount = noteTodos.filter((todo) => todo.status === "done").length;

  function openAddForm() {
    setShowAddForm(true);
    setAddError(null);
  }

  function closeAddForm() {
    setShowAddForm(false);
    setAddTitle("");
    setAddBody("");
    setAddError(null);
  }

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = addTitle.trim();
    if (!title) {
      setAddError("Enter a todo title.");
      addTitleRef.current?.focus();
      return;
    }
    const body = addBody.trim();
    setAdding(true);
    setAddError(null);
    try {
      const created = await createTodo(note.id, title, body);
      setShowAddForm(false);
      setAddTitle("");
      setAddBody("");
      if (body.length > 0) {
        setExpandedIds((previous) => new Set(previous).add(created.id));
      }
    } catch (error) {
      setAddError(errorMessage(error));
    } finally {
      setAdding(false);
    }
  }

  function toggleExpanded(id: number) {
    setExpandedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function handleSavedBody(id: number, hasBody: boolean) {
    setExpandedIds((previous) => {
      const next = new Set(previous);
      if (hasBody) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  async function moveByKeyboard(todo: Todo, direction: -1 | 1) {
    const index = noteTodos.findIndex((item) => item.id === todo.id);
    const neighbourIndex = index + direction;
    if (index < 0 || neighbourIndex < 0 || neighbourIndex >= noteTodos.length) {
      return;
    }
    const reordered = [...noteTodos];
    const current = reordered[index];
    reordered[index] = reordered[neighbourIndex];
    reordered[neighbourIndex] = current;
    try {
      await reorderTodos(
        note.id,
        reordered.map((item) => item.id),
      );
      showNotice(`Moved ${titleOrFallback(todo.title, "Todo")} ${direction < 0 ? "up" : "down"}.`);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    }
  }

  function handleDragStart(event: DragEvent<HTMLButtonElement>, todo: Todo) {
    setDraggingId(todo.id);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(todo.id));
  }

  function handleDragOver(event: DragEvent<HTMLElement>, todo: Todo) {
    if (draggingId === null || draggingId === todo.id) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDragOverId(todo.id);
  }

  function handleDrop(event: DragEvent<HTMLElement>, target: Todo) {
    event.preventDefault();
    const sourceId = draggingId;
    setDraggingId(null);
    setDragOverId(null);
    if (sourceId === null || sourceId === target.id) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const dropAfter = event.clientY > rect.top + rect.height / 2;
    const sourceIndex = noteTodos.findIndex((todo) => todo.id === sourceId);
    if (sourceIndex < 0) {
      return;
    }
    const sourceTodo = noteTodos[sourceIndex];
    const reduced = noteTodos.filter((todo) => todo.id !== sourceId);
    const targetReducedIndex = reduced.findIndex((todo) => todo.id === target.id);
    if (targetReducedIndex < 0) {
      return;
    }
    const insertIndex = targetReducedIndex + (dropAfter ? 1 : 0);
    const reordered = [...reduced];
    reordered.splice(insertIndex, 0, sourceTodo);
    const ids = reordered.map((todo) => todo.id);
    if (ids.every((id, index) => id === noteTodos[index].id)) {
      return;
    }
    void reorderTodos(note.id, ids).catch((error: unknown) => {
      showNotice(errorMessage(error), 4200);
    });
  }

  async function confirmDelete() {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteTodo(deleteTarget.id);
      setExpandedIds((previous) => {
        const next = new Set(previous);
        next.delete(deleteTarget.id);
        return next;
      });
      setDeleteTarget(null);
      showNotice("Todo deleted.");
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section aria-labelledby="todos-heading" className="flex flex-col gap-sm">
      <div className="flex items-center justify-between gap-sm">
        <h3
          id="todos-heading"
          className="flex items-center gap-xs text-title-md font-headline text-on-surface"
        >
          Todos
          <span
            className="font-mono text-mono-sm font-medium text-on-surface-variant tabular-nums"
            aria-label={`${doneCount} of ${noteTodos.length} done`}
          >
            {doneCount}/{noteTodos.length}
          </span>
        </h3>
        {!showAddForm ? (
          <button type="button" className="btn btn-secondary" onClick={openAddForm}>
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              add
            </span>
            Add todo
          </button>
        ) : null}
      </div>

      {showAddForm ? (
        <form
          aria-label="Add todo"
          onSubmit={handleAdd}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              closeAddForm();
            }
          }}
          className="flex flex-col gap-sm rounded-md border border-primary bg-surface-container p-md"
        >
          <div className="flex flex-col gap-1">
            <label htmlFor="new-todo-title" className="text-label-sm text-on-surface-variant">
              Title
            </label>
            <input
              id="new-todo-title"
              ref={addTitleRef}
              value={addTitle}
              onChange={(event) => setAddTitle(event.target.value)}
              maxLength={300}
              autoComplete="off"
              placeholder="What needs to be done?"
              className="field"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="new-todo-body" className="text-label-sm text-on-surface-variant">
              Description
            </label>
            <MarkdownListToolbar
              textareaRef={addBodyRef}
              controlsId="new-todo-body"
              label="New todo description formatting"
              disabled={adding}
              onChange={setAddBody}
            />
            <textarea
              id="new-todo-body"
              ref={addBodyRef}
              value={addBody}
              onChange={(event) => setAddBody(event.target.value)}
              onKeyDown={(event) => handleListEnter(event, addBody, setAddBody)}
              maxLength={100000}
              rows={3}
              placeholder="Description (links like https://... auto-convert to clickable hyperlinks)"
              className="field"
            />
            <p className="text-body-sm text-on-surface-variant">
              Markdown supported. Use the list buttons for bullet, numbered, and nested lists. URLs
              auto-link when saved.
            </p>
          </div>
          {addError ? (
            <p role="alert" className="text-body-sm text-error">
              {addError}
            </p>
          ) : null}
          <div className="flex justify-end gap-xs">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={closeAddForm}
              disabled={adding}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={adding}>
              {adding ? "Saving…" : "Save todo"}
            </button>
          </div>
        </form>
      ) : null}

      {noteTodos.length === 0 ? (
        <div className="flex flex-col items-center gap-sm rounded-md border border-dashed border-outline-variant bg-surface-container-low px-md py-lg text-center">
          <span className="material-symbols-outlined text-[28px] text-outline" aria-hidden="true">
            playlist_add_check
          </span>
          <h4 className="text-title-sm font-headline text-on-surface">No todos yet</h4>
          <p className="max-w-[360px] text-body-sm text-on-surface-variant">
            Add the first task for this note. Descriptions support Markdown, bullet and numbered
            lists with sub-items, and safe links.
          </p>
          {!showAddForm ? (
            <button type="button" className="btn btn-primary mt-xs" onClick={openAddForm}>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                add
              </span>
              Add first todo
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="flex flex-col gap-sm">
          {noteTodos.map((todo) => {
            const title = titleOrFallback(todo.title, "Todo");
            return (
              <TodoItem
                key={todo.id}
                todo={todo}
                title={title}
                expanded={expandedIds.has(todo.id)}
                theme={theme}
                dragging={draggingId === todo.id}
                dropTarget={dragOverId === todo.id && draggingId !== todo.id}
                onToggleExpand={() => toggleExpanded(todo.id)}
                onToggleStatus={(item, done) => {
                  updateTodo(item.id, { status: done ? "done" : "open" }, true);
                }}
                onUpdate={updateTodo}
                onSavedBody={handleSavedBody}
                onRequestDelete={(item) => {
                  setDeleteError(null);
                  setDeleteTarget(item);
                }}
                onMoveByKeyboard={(item, direction) => {
                  void moveByKeyboard(item, direction);
                }}
                onDragStart={handleDragStart}
                onDragEnd={() => {
                  setDraggingId(null);
                  setDragOverId(null);
                }}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
              />
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this todo?"
        description={
          deleteTarget
            ? `This permanently deletes "${titleOrFallback(deleteTarget.title, "this todo")}". This cannot be undone.`
            : ""
        }
        confirmLabel="Delete todo"
        tone="danger"
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={() => {
          void confirmDelete();
        }}
      />
    </section>
  );
}
