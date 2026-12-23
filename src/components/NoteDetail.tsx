import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import * as api from "../lib/api";
import { errorMessage } from "../lib/errors";
import { showNotice } from "../lib/notice";
import { titleOrFallback } from "../lib/text";
import { useWorkspace } from "../state/workspace";
import type { Note, TemplateCodeBlock, TemplateTodo } from "../types";
import { AttachmentsSection } from "./AttachmentsSection";
import { CodeSection } from "./CodeSection";
import { ColorPicker } from "./ColorPicker";
import { CommandsSection } from "./CommandsSection";
import { ConfirmDialog } from "./ConfirmDialog";
import { MoveNoteDialog } from "./MoveNoteDialog";
import { NoteContentSection } from "./NoteContentSection";
import { SaveTemplateDialog } from "./TemplateDialogs";
import { TodoSection } from "./TodoSection";

interface NoteDetailProps {
  note: Note | null;
  onNoteMoved?: (projectId: number, noteId: number) => void;
}

const ITEM_TABS = [
  { key: "todos", label: "Todos", icon: "checklist" },
  { key: "code", label: "Code", icon: "code" },
  { key: "attachments", label: "Files", icon: "attach_file" },
  { key: "commands", label: "Commands", icon: "terminal" },
] as const;

type ItemTab = (typeof ITEM_TABS)[number]["key"];

export function NoteDetail({ note, onNoteMoved }: NoteDetailProps) {
  const {
    projects,
    todos,
    codeBlocks,
    attachments,
    commands,
    updateNote,
    flushNote,
    deleteNote,
    moveNote,
  } = useWorkspace();
  const [activeTab, setActiveTab] = useState<ItemTab>("todos");
  const tabRefs = useRef<Record<ItemTab, HTMLButtonElement | null>>({
    todos: null,
    code: null,
    attachments: null,
    commands: null,
  });
  const noteId = note?.id ?? null;

  useEffect(() => {
    setActiveTab("todos");
  }, [noteId]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [popOutBusy, setPopOutBusy] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [templateOpen, setTemplateOpen] = useState(false);

  if (!note) {
    return (
      <section
        aria-label="Note details"
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      >
        <div className="flex flex-1 flex-col items-center justify-center gap-sm px-xl text-center">
          <span className="material-symbols-outlined text-[40px] text-outline" aria-hidden="true">
            sticky_note_2
          </span>
          <h2 className="text-title-lg font-headline text-on-surface">No note selected</h2>
          <p className="max-w-[320px] text-body-sm text-on-surface-variant">
            Choose a note from the list or create a new one to write note content and add todos,
            snippets, attachments, and commands.
          </p>
        </div>
      </section>
    );
  }

  const activeNote = note;

  const noteTodos = todos
    .filter((todo) => todo.noteId === activeNote.id)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const noteCodeBlocks = codeBlocks
    .filter((block) => block.noteId === activeNote.id)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const templateTodos: TemplateTodo[] = noteTodos.map((todo) => ({
    title: todo.title,
    bodyMarkdown: todo.bodyMarkdown,
  }));
  const templateCodeBlocks: TemplateCodeBlock[] = noteCodeBlocks.map((block) => ({
    title: block.title,
    language: block.language,
    code: block.code,
  }));
  const itemCounts: Record<ItemTab, number> = {
    todos: noteTodos.length,
    code: noteCodeBlocks.length,
    attachments: attachments.filter((attachment) => attachment.noteId === activeNote.id).length,
    commands: commands.filter((command) => command.noteId === activeNote.id).length,
  };
  const isArchived = activeNote.archivedAt !== null;

  function handleTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % ITEM_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + ITEM_TABS.length) % ITEM_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = ITEM_TABS.length - 1;
    }
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    const nextKey = ITEM_TABS[nextIndex].key;
    setActiveTab(nextKey);
    tabRefs.current[nextKey]?.focus();
  }

  function toggleArchive() {
    updateNote(activeNote.id, { archived: !isArchived }, true);
    flushNote(activeNote.id);
    showNotice(
      isArchived
        ? `Restored "${titleOrFallback(activeNote.title)}".`
        : `Archived "${titleOrFallback(activeNote.title)}". Find it under Data, Archived notes.`,
    );
  }

  async function confirmDelete() {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteNote(activeNote.id);
      setDeleteOpen(false);
      showNotice("Note moved to Recently deleted.");
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  async function popOutNote() {
    if (popOutBusy) {
      return;
    }
    setPopOutBusy(true);
    try {
      await api.openStickyNote(activeNote.id);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      setPopOutBusy(false);
    }
  }

  async function confirmMove(targetProjectId: number) {
    setMoving(true);
    setMoveError(null);
    try {
      const moved = await moveNote(activeNote.id, targetProjectId);
      const destination = projects.find((project) => project.id === moved.projectId);
      setMoveOpen(false);
      showNotice(
        destination
          ? `Moved "${titleOrFallback(moved.title)}" to ${destination.name}.`
          : `Moved "${titleOrFallback(moved.title)}".`,
      );
      onNoteMoved?.(moved.projectId, moved.id);
    } catch (error) {
      setMoveError(errorMessage(error));
    } finally {
      setMoving(false);
    }
  }

  return (
    <section
      aria-label="Note details"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      <div className="flex shrink-0 items-start justify-between gap-md border-b border-outline-variant px-lg py-md">
        <div className="flex min-w-0 flex-1 items-center gap-sm">
          <div className="min-w-0 flex-1">
            <h2 className="sr-only">
              {activeNote.title.trim().length > 0 ? activeNote.title : "Untitled note"}
            </h2>
            <label htmlFor={`note-title-${activeNote.id}`} className="sr-only">
              Note title
            </label>
            <input
              id={`note-title-${activeNote.id}`}
              value={activeNote.title}
              onChange={(event) => updateNote(activeNote.id, { title: event.target.value }, false)}
              onBlur={(event) => {
                const value = event.currentTarget.value;
                const trimmed = value.trim();
                if (!trimmed) {
                  updateNote(activeNote.id, { title: "Untitled note" }, true);
                } else if (trimmed !== value) {
                  updateNote(activeNote.id, { title: trimmed }, true);
                } else {
                  flushNote(activeNote.id);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
              maxLength={200}
              autoComplete="off"
              placeholder="Untitled note"
              className="-mx-1 w-[calc(100%+8px)] rounded-sm border border-transparent bg-transparent px-1 py-0.5 text-headline-md font-headline text-on-surface transition-colors duration-100 ease-out placeholder:text-on-surface-variant hover:border-outline-variant focus:border-primary"
            />
          </div>
          <button
            type="button"
            className="icon-btn shrink-0"
            onClick={() => {
              setMoveError(null);
              setMoveOpen(true);
            }}
            aria-label="Move note to another project"
            title="Move note to another project"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              drive_file_move
            </span>
          </button>
          <button
            type="button"
            className="icon-btn shrink-0"
            onClick={() => void popOutNote()}
            disabled={popOutBusy}
            aria-label="Pop out floating note"
            title="Open as floating sticky note"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              open_in_new
            </span>
          </button>
          <button
            type="button"
            className="icon-btn shrink-0"
            onClick={() => setTemplateOpen(true)}
            aria-label="Save note as template"
            title="Save as template"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              bookmark_add
            </span>
          </button>
          <button
            type="button"
            className="icon-btn shrink-0"
            onClick={toggleArchive}
            aria-label={isArchived ? "Unarchive note" : "Archive note"}
            title={
              isArchived
                ? "Restore note to its project"
                : "Archive note to hide it from projects and search"
            }
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              {isArchived ? "unarchive" : "archive"}
            </span>
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-sm">
          <ColorPicker
            value={activeNote.color}
            onChange={(color) => updateNote(activeNote.id, { color }, true)}
            groupLabel="Note color"
            size="md"
            offsetClass="ring-offset-background"
          />
          <button
            type="button"
            className="icon-btn hover:text-error"
            onClick={() => {
              setDeleteError(null);
              setDeleteOpen(true);
            }}
            aria-label="Delete note"
            title="Delete note"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              delete
            </span>
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-xl overflow-y-auto px-lg py-lg">
        <NoteContentSection key={`content-${activeNote.id}`} note={activeNote} />
        <div className="flex min-w-0 flex-col gap-md">
          <div
            role="tablist"
            aria-label="Note items"
            className="flex max-w-full flex-wrap items-center gap-xs self-start rounded-md border border-outline-variant bg-surface-container p-xs"
          >
            {ITEM_TABS.map((tab, index) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  ref={(element) => {
                    tabRefs.current[tab.key] = element;
                  }}
                  id={`note-tab-${tab.key}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`note-panel-${tab.key}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setActiveTab(tab.key)}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                  className={`inline-flex items-center gap-xs rounded-sm px-sm py-1.5 text-label-md transition-colors duration-100 ease-out ${
                    active
                      ? "bg-primary text-on-primary"
                      : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    {tab.icon}
                  </span>
                  {tab.label}
                  <span className="font-mono text-mono-sm tabular-nums opacity-80">
                    {itemCounts[tab.key]}
                  </span>
                </button>
              );
            })}
          </div>

          <div
            id="note-panel-todos"
            role="tabpanel"
            aria-labelledby="note-tab-todos"
            hidden={activeTab !== "todos"}
            className="min-w-0"
          >
            <TodoSection key={`todos-${activeNote.id}`} note={activeNote} />
          </div>
          <div
            id="note-panel-code"
            role="tabpanel"
            aria-labelledby="note-tab-code"
            hidden={activeTab !== "code"}
            className="min-w-0"
          >
            <CodeSection key={`code-${activeNote.id}`} note={activeNote} />
          </div>
          <div
            id="note-panel-attachments"
            role="tabpanel"
            aria-labelledby="note-tab-attachments"
            hidden={activeTab !== "attachments"}
            className="min-w-0"
          >
            <AttachmentsSection key={`attachments-${activeNote.id}`} note={activeNote} />
          </div>
          <div
            id="note-panel-commands"
            role="tabpanel"
            aria-labelledby="note-tab-commands"
            hidden={activeTab !== "commands"}
            className="min-w-0"
          >
            <CommandsSection key={`commands-${activeNote.id}`} note={activeNote} />
          </div>
        </div>
      </div>

      <MoveNoteDialog
        open={moveOpen}
        note={activeNote}
        projects={projects}
        busy={moving}
        error={moveError}
        onCancel={() => {
          setMoveOpen(false);
          setMoveError(null);
        }}
        onConfirm={(targetProjectId) => {
          void confirmMove(targetProjectId);
        }}
      />

      <SaveTemplateDialog
        open={templateOpen}
        onClose={() => setTemplateOpen(false)}
        defaultName={titleOrFallback(activeNote.title)}
        title={activeNote.title}
        bodyHtml={activeNote.bodyHtml}
        todos={templateTodos}
        codeBlocks={templateCodeBlocks}
      />

      <ConfirmDialog
        open={deleteOpen}
        title="Delete this note?"
        description={`"${activeNote.title.trim() || "Untitled note"}" moves to Recently deleted along with its note content, todos, code snippets, attachments, and commands. You can restore it from there or delete it permanently later. Any running command tabs are stopped.`}
        confirmLabel="Delete note"
        tone="danger"
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          setDeleteOpen(false);
          setDeleteError(null);
        }}
        onConfirm={() => {
          void confirmDelete();
        }}
      />
    </section>
  );
}
