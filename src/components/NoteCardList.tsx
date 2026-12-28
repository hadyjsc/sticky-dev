import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";

import { NOTE_BG } from "../lib/colors";
import { errorMessage } from "../lib/errors";
import { showNotice } from "../lib/notice";
import { noteContentText } from "../lib/noteContent";
import { SHORTCUTS } from "../lib/shortcuts";
import { firstLine, formatCount, stripMarkdown, titleOrFallback } from "../lib/text";
import { sortNotesForDisplay, useWorkspace } from "../state/workspace";
import type { Note, Project, Todo } from "../types";
import { Kbd } from "./Kbd";
import { TemplatePickerDialog } from "./TemplateDialogs";

interface NoteCardListProps {
  project: Project | null;
  selectedNoteId: number | null;
  creatingNote: boolean;
  onSelectNote: (noteId: number) => void;
  onCreateNote: () => void;
  onNoteCreated: (projectId: number, noteId: number) => void;
}

function buildPreview(noteBodyHtml: string, todos: Todo[]): string {
  const body = noteContentText(noteBodyHtml);
  if (body.length > 0) {
    return firstLine(body);
  }
  if (todos.length === 0) {
    return "No content yet. Write a note or add a todo.";
  }
  for (const todo of todos) {
    const text = stripMarkdown(todo.bodyMarkdown);
    if (text.length > 0) {
      return firstLine(text);
    }
  }
  const titles = todos.map((todo) => todo.title.trim()).filter((title) => title.length > 0);
  return titles.length > 0 ? firstLine(titles.join(" · ")) : "No description yet.";
}

export function NoteCardList({
  project,
  selectedNoteId,
  creatingNote,
  onSelectNote,
  onCreateNote,
  onNoteCreated,
}: NoteCardListProps) {
  const { notes, todos, codeBlocks, attachments, commands, updateNote, reorderNotes } =
    useWorkspace();
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [templateOpen, setTemplateOpen] = useState(false);
  const selectedRef = useRef<HTMLLIElement>(null);
  const projectIdValue = project?.id ?? null;

  useEffect(() => {
    setQuery("");
    setDraggingId(null);
    setDragOverId(null);
  }, [projectIdValue]);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedNoteId]);

  useEffect(() => {
    if (!creatingNote) {
      return;
    }
    setQuery("");
  }, [creatingNote]);

  if (!project) {
    return (
      <section
        aria-label="Notes"
        className="flex min-h-0 min-w-0 flex-col border-r border-outline-variant bg-background"
      >
        <div className="flex flex-1 flex-col items-center justify-center gap-sm px-lg py-xl text-center">
          <span className="material-symbols-outlined text-[32px] text-outline" aria-hidden="true">
            folder_open
          </span>
          <h2 className="text-title-md font-headline text-on-surface">No project selected</h2>
          <p className="max-w-[220px] text-body-sm text-on-surface-variant">
            Create a project in the sidebar to start adding notes.
          </p>
        </div>
      </section>
    );
  }

  const projectId = project.id;
  const projectNotes = sortNotesForDisplay(
    notes.filter((note) => note.projectId === projectId && note.archivedAt === null),
  );

  const todosByNote = new Map<number, Todo[]>();
  for (const todo of todos) {
    const list = todosByNote.get(todo.noteId);
    if (list) {
      list.push(todo);
    } else {
      todosByNote.set(todo.noteId, [todo]);
    }
  }

  const attachmentCounts = new Map<number, number>();
  for (const attachment of attachments) {
    attachmentCounts.set(attachment.noteId, (attachmentCounts.get(attachment.noteId) ?? 0) + 1);
  }

  const commandCounts = new Map<number, number>();
  for (const command of commands) {
    commandCounts.set(command.noteId, (commandCounts.get(command.noteId) ?? 0) + 1);
  }

  const normalizedQuery = query.trim().toLowerCase();
  const searchTokens = normalizedQuery.length > 0 ? normalizedQuery.split(/\s+/) : [];
  const searching = searchTokens.length > 0;
  const searchHaystacks = new Map<number, string>();
  if (searching) {
    for (const note of projectNotes) {
      const parts: string[] = [note.title, noteContentText(note.bodyHtml)];
      for (const todo of todosByNote.get(note.id) ?? []) {
        parts.push(todo.title, todo.bodyMarkdown);
      }
      for (const block of codeBlocks) {
        if (block.noteId === note.id) {
          parts.push(block.title, block.language, block.code);
        }
      }
      for (const command of commands) {
        if (command.noteId === note.id) {
          parts.push(command.title, command.cwd, command.commandText, command.appPath);
        }
      }
      for (const attachment of attachments) {
        if (attachment.noteId === note.id) {
          parts.push(attachment.originalName);
        }
      }
      searchHaystacks.set(note.id, parts.join("\n").toLowerCase());
    }
  }
  const visibleNotes = searching
    ? projectNotes.filter((note) => {
        const haystack = searchHaystacks.get(note.id) ?? "";
        return searchTokens.every((token) => haystack.includes(token));
      })
    : projectNotes;

  async function moveByKeyboard(note: Note, direction: -1 | 1) {
    if (searching) {
      showNotice("Clear search to reorder notes.");
      return;
    }
    const index = projectNotes.findIndex((item) => item.id === note.id);
    const neighbourIndex = index + direction;
    if (index < 0 || neighbourIndex < 0 || neighbourIndex >= projectNotes.length) {
      return;
    }
    if (projectNotes[neighbourIndex].pinned !== note.pinned) {
      showNotice("Pinned notes stay at the top.");
      return;
    }
    const reordered = [...projectNotes];
    const current = reordered[index];
    reordered[index] = reordered[neighbourIndex];
    reordered[neighbourIndex] = current;
    try {
      await reorderNotes(
        projectId,
        reordered.map((item) => item.id),
      );
      showNotice(`Moved ${titleOrFallback(note.title)} ${direction < 0 ? "up" : "down"}.`);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    }
  }

  function handleDrop(targetId: number, event: DragEvent<HTMLElement>) {
    event.preventDefault();
    const sourceId = draggingId;
    setDraggingId(null);
    setDragOverId(null);
    if (searching || sourceId === null || sourceId === targetId) {
      return;
    }
    const sourceIndex = projectNotes.findIndex((note) => note.id === sourceId);
    const targetIndex = projectNotes.findIndex((note) => note.id === targetId);
    if (sourceIndex < 0 || targetIndex < 0) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const dropAfter = event.clientY > rect.top + rect.height / 2;
    const sourceNote = projectNotes[sourceIndex];
    const targetNote = projectNotes[targetIndex];
    if (sourceNote.pinned !== targetNote.pinned) {
      showNotice("Pinned notes stay at the top.");
      return;
    }
    const reduced = projectNotes.filter((note) => note.id !== sourceId);
    const targetReducedIndex = reduced.findIndex((note) => note.id === targetId);
    const insertIndex = targetReducedIndex + (dropAfter ? 1 : 0);
    const reordered = [...reduced];
    reordered.splice(insertIndex, 0, sourceNote);
    const ids = reordered.map((note) => note.id);
    if (ids.every((id, index) => id === projectNotes[index].id)) {
      return;
    }
    void reorderNotes(projectId, ids).catch((error: unknown) => {
      showNotice(errorMessage(error), 4200);
    });
  }

  return (
    <section
      aria-label="Notes"
      className="flex min-h-0 min-w-0 flex-col border-r border-outline-variant bg-background"
    >
      <div className="flex shrink-0 flex-col gap-sm border-b border-outline-variant px-md py-sm">
        <div className="flex items-center justify-between gap-sm">
          <div className="min-w-0">
            <h2 className="truncate text-title-lg font-headline text-on-surface">{project.name}</h2>
            <p className="text-body-sm text-on-surface-variant" aria-live="polite">
              {searching
                ? `${visibleNotes.length} of ${formatCount(projectNotes.length, "note")}`
                : formatCount(projectNotes.length, "note")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-xs">
            <button
              type="button"
              onClick={() => setTemplateOpen(true)}
              aria-label="New note from template"
              title="New note from template"
              className="icon-btn shrink-0"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                library_add
              </span>
            </button>
            <button
              type="button"
              onClick={onCreateNote}
              disabled={creatingNote}
              aria-label="New note"
              aria-keyshortcuts="Control+N Meta+N"
              className="btn btn-primary shrink-0"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                add
              </span>
              <span>{creatingNote ? "Adding…" : "Note"}</span>
              <Kbd>{SHORTCUTS.newNote}</Kbd>
            </button>
          </div>
        </div>
        {projectNotes.length > 0 ? (
          <div className="relative">
            <label htmlFor={`note-search-${projectId}`} className="sr-only">
              Search notes in {project.name}
            </label>
            <span
              className="material-symbols-outlined pointer-events-none absolute top-1/2 left-sm -translate-y-1/2 text-[18px] text-on-surface-variant"
              aria-hidden="true"
            >
              search
            </span>
            <input
              id={`note-search-${projectId}`}
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setDraggingId(null);
                setDragOverId(null);
              }}
              placeholder="Search this project's notes..."
              autoComplete="off"
              className="field pl-8"
            />
          </div>
        ) : null}
      </div>

      {projectNotes.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-sm px-lg py-xl text-center">
          <span className="material-symbols-outlined text-[32px] text-outline" aria-hidden="true">
            sticky_note_2
          </span>
          <h3 className="text-title-md font-headline text-on-surface">No notes yet</h3>
          <p className="max-w-[220px] text-body-sm text-on-surface-variant">
            Create the first note for {project.name}.
          </p>
          <div className="mt-xs flex flex-wrap items-center justify-center gap-sm">
            <button
              type="button"
              className="btn btn-primary"
              onClick={onCreateNote}
              disabled={creatingNote}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                add
              </span>
              {creatingNote ? "Adding…" : "New note"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setTemplateOpen(true)}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                library_add
              </span>
              From template
            </button>
          </div>
        </div>
      ) : visibleNotes.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-sm px-lg py-xl text-center">
          <span className="material-symbols-outlined text-[32px] text-outline" aria-hidden="true">
            search_off
          </span>
          <h3 className="text-title-md font-headline text-on-surface">No matching notes</h3>
          <p className="max-w-[220px] text-body-sm text-on-surface-variant">
            Nothing in {project.name} matches &ldquo;{query.trim()}&rdquo;. Try different words or
            clear the search.
          </p>
          <button type="button" className="btn btn-secondary mt-xs" onClick={() => setQuery("")}>
            Clear search
          </button>
        </div>
      ) : (
        <ul className="flex min-h-0 flex-1 flex-col gap-sm overflow-y-auto p-md">
          {visibleNotes.map((note) => {
            const noteTodos = todosByNote.get(note.id) ?? [];
            const doneCount = noteTodos.filter((todo) => todo.status === "done").length;
            const attachmentCount = attachmentCounts.get(note.id) ?? 0;
            const commandCount = commandCounts.get(note.id) ?? 0;
            const selected = note.id === selectedNoteId;
            const dragging = draggingId === note.id;
            const dropTarget = dragOverId === note.id && !dragging;
            const title = titleOrFallback(note.title);
            const hasNoteContent = noteContentText(note.bodyHtml).length > 0;
            return (
              <li key={note.id} ref={selected ? selectedRef : undefined}>
                <article
                  draggable={!searching}
                  onDragStart={(event) => {
                    if (searching) {
                      event.preventDefault();
                      return;
                    }
                    setDraggingId(note.id);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", String(note.id));
                  }}
                  onDragEnd={() => {
                    setDraggingId(null);
                    setDragOverId(null);
                  }}
                  onDragOver={(event) => {
                    if (searching || draggingId === null || draggingId === note.id) {
                      return;
                    }
                    const dragged = projectNotes.find((item) => item.id === draggingId);
                    if (!dragged || dragged.pinned !== note.pinned) {
                      setDragOverId(null);
                      return;
                    }
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setDragOverId(note.id);
                  }}
                  onDrop={(event) => handleDrop(note.id, event)}
                  className={`relative rounded-md border p-md transition-colors duration-100 ease-out ${NOTE_BG[note.color]} ${
                    selected
                      ? "border-primary ring-1 ring-primary shadow-md"
                      : "border-outline-variant shadow-sm hover:border-outline"
                  } ${dragging ? "opacity-60" : ""} ${
                    dropTarget ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectNote(note.id)}
                    onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
                        event.preventDefault();
                        void moveByKeyboard(note, event.key === "ArrowUp" ? -1 : 1);
                      }
                    }}
                    aria-current={selected ? "true" : undefined}
                    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                    className="block w-full rounded-sm pr-8 text-left"
                  >
                    <h3 className="truncate text-title-sm text-on-surface">{title}</h3>
                    <p className="mt-xs line-clamp-2 text-body-sm text-on-surface-variant">
                      {buildPreview(note.bodyHtml, noteTodos)}
                    </p>
                    {noteTodos.length > 0 ||
                    attachmentCount > 0 ||
                    commandCount > 0 ||
                    hasNoteContent ? (
                      <div className="mt-sm flex items-center gap-sm">
                        {hasNoteContent ? (
                          <span className="inline-flex items-center gap-xs rounded-sm bg-surface-container-high px-xs py-0.5 text-on-surface-variant">
                            <span
                              className="material-symbols-outlined text-label-md"
                              aria-hidden="true"
                            >
                              article
                            </span>
                            <span className="text-label-sm">Note</span>
                            <span className="sr-only"> content</span>
                          </span>
                        ) : null}
                        {noteTodos.length > 0 ? (
                          <span className="inline-flex items-center gap-xs rounded-sm bg-surface-container-high px-xs py-0.5 text-on-surface-variant tabular-nums">
                            <span
                              className="material-symbols-outlined text-label-md"
                              aria-hidden="true"
                            >
                              check_box
                            </span>
                            <span className="font-mono text-mono-sm">
                              {doneCount}/{noteTodos.length}
                            </span>
                            <span className="sr-only">todos done</span>
                          </span>
                        ) : null}
                        {attachmentCount > 0 ? (
                          <span className="inline-flex items-center gap-xs rounded-sm bg-surface-container-high px-xs py-0.5 text-on-surface-variant tabular-nums">
                            <span
                              className="material-symbols-outlined text-label-md"
                              aria-hidden="true"
                            >
                              attach_file
                            </span>
                            <span className="font-mono text-mono-sm">{attachmentCount}</span>
                            <span className="sr-only">attachments</span>
                          </span>
                        ) : null}
                        {commandCount > 0 ? (
                          <span className="inline-flex items-center gap-xs rounded-sm bg-surface-container-high px-xs py-0.5 text-on-surface-variant tabular-nums">
                            <span
                              className="material-symbols-outlined text-label-md"
                              aria-hidden="true"
                            >
                              terminal
                            </span>
                            <span className="font-mono text-mono-sm">{commandCount}</span>
                            <span className="sr-only">commands</span>
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    aria-label={note.pinned ? `Unpin ${title}` : `Pin ${title}`}
                    aria-pressed={note.pinned}
                    title={note.pinned ? "Unpin note" : "Pin note"}
                    onClick={(event) => {
                      event.stopPropagation();
                      updateNote(note.id, { pinned: !note.pinned }, true);
                    }}
                    className={`absolute top-sm right-sm inline-flex h-7 w-7 items-center justify-center rounded-sm transition-colors duration-100 ease-out hover:bg-surface-container-highest ${
                      note.pinned ? "text-primary" : "text-on-surface-variant hover:text-on-surface"
                    }`}
                  >
                    <span
                      className="material-symbols-outlined text-[18px]"
                      style={{ fontVariationSettings: `'FILL' ${note.pinned ? 1 : 0}` }}
                      aria-hidden="true"
                    >
                      push_pin
                    </span>
                  </button>
                </article>
              </li>
            );
          })}
        </ul>
      )}

      <TemplatePickerDialog
        open={templateOpen}
        onClose={() => setTemplateOpen(false)}
        project={{ id: projectId, name: project.name }}
        onCreated={(note) => onNoteCreated(note.projectId, note.id)}
      />
    </section>
  );
}
