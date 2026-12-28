import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import * as api from "../lib/api";
import {
  ATTACHMENT_KIND_ICONS,
  attachmentIconClass,
  attachmentModeLabel,
} from "../lib/attachments";
import { copyText } from "../lib/clipboard";
import { DOT_BG, NOTE_BG } from "../lib/colors";
import { errorMessage } from "../lib/errors";
import { formatBytes } from "../lib/format";
import { openAllowedLink } from "../lib/links";
import { showNotice } from "../lib/notice";
import { noteContentDisplayHtml } from "../lib/noteContent";
import { isModKey, SHORTCUTS } from "../lib/shortcuts";
import { stripMarkdown, titleOrFallback } from "../lib/text";
import { useWorkspace } from "../state/workspace";
import { commandDisplayTitle, shellChipText } from "../lib/commands";
import { CODE_LANGUAGES, type CodeBlock } from "../types";
import { NoticeRegion } from "./NoticeRegion";

function snippetLanguageLabel(language: string): string {
  return CODE_LANGUAGES.find((item) => item.value === language)?.label ?? language;
}

function StickySnippet({ block }: { block: CodeBlock }) {
  const [expanded, setExpanded] = useState(true);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | null>(null);
  const languageLabel = snippetLanguageLabel(block.language);
  const displayTitle = block.title.trim();
  const snippetName = displayTitle.length > 0 ? displayTitle : `${languageLabel} code snippet`;
  const previewId = `sticky-code-${block.id}`;

  useEffect(() => {
    return () => {
      if (copiedTimer.current !== null) {
        window.clearTimeout(copiedTimer.current);
      }
    };
  }, []);

  async function handleCopy() {
    const error = await copyText(block.code);
    if (error) {
      showNotice(error, 4200);
      return;
    }
    setCopied(true);
    showNotice("Code copied to clipboard.");
    if (copiedTimer.current !== null) {
      window.clearTimeout(copiedTimer.current);
    }
    copiedTimer.current = window.setTimeout(() => {
      setCopied(false);
      copiedTimer.current = null;
    }, 1600);
  }

  return (
    <div className="overflow-hidden rounded-sm border border-outline-variant bg-surface-container-low">
      <div className="flex items-center justify-between gap-xs px-sm py-xs">
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          aria-controls={previewId}
          className="flex min-w-0 flex-1 items-center gap-xs rounded-sm px-1 py-0.5 text-left text-label-md text-on-surface transition-colors duration-100 ease-out hover:bg-surface-container-high"
        >
          <span
            className="material-symbols-outlined text-[16px] text-on-surface-variant"
            aria-hidden="true"
          >
            {expanded ? "expand_less" : "expand_more"}
          </span>
          <span className="truncate">{displayTitle.length > 0 ? displayTitle : languageLabel}</span>
        </button>
        <span className="shrink-0 rounded-sm bg-surface-container-high px-xs py-0.5 font-mono text-mono-sm text-on-surface-variant">
          {languageLabel}
        </span>
        <button
          type="button"
          className="icon-btn shrink-0"
          onClick={() => void handleCopy()}
          disabled={block.code.length === 0}
          aria-label={copied ? "Code copied" : `Copy code from ${snippetName}`}
          title="Copy code"
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            {copied ? "check" : "content_copy"}
          </span>
        </button>
      </div>
      {expanded ? (
        block.code.length > 0 ? (
          <pre
            id={previewId}
            className="max-h-48 overflow-auto border-t border-outline-variant bg-surface-container-lowest p-sm font-mono text-mono-sm text-on-surface"
          >
            <code className="block w-max min-w-full whitespace-pre">{block.code}</code>
          </pre>
        ) : (
          <p
            id={previewId}
            className="border-t border-outline-variant px-sm py-xs text-body-sm text-on-surface-variant"
          >
            No code in this snippet yet.
          </p>
        )
      ) : null}
    </div>
  );
}

function handleNoteLinkActivation(event: ReactMouseEvent<HTMLDivElement>) {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  const anchor = target.closest("a");
  if (!anchor) {
    return;
  }
  event.preventDefault();
  const href = anchor.getAttribute("href") ?? "";
  void openAllowedLink(href).then((error) => {
    if (error) {
      showNotice(error, 4200);
    }
  });
}

export default function StickyApp() {
  const {
    status,
    loadError,
    reload,
    persistError,
    settings,
    notes,
    todos,
    codeBlocks,
    attachments,
    commands,
    createTodo,
    updateTodo,
  } = useWorkspace();

  const [noteId, setNoteId] = useState<number | null>(null);
  const [slot, setSlot] = useState<number>(1);
  const [idLoading, setIdLoading] = useState(true);
  const [idError, setIdError] = useState<string | null>(null);
  const [idAttempt, setIdAttempt] = useState(0);

  const [pinnedOverride, setPinnedOverride] = useState<boolean | null>(null);
  const pinned = pinnedOverride ?? settings.stickyAlwaysOnTop;
  const [pinBusy, setPinBusy] = useState(false);
  const [mainBusy, setMainBusy] = useState(false);
  const [runBusyId, setRunBusyId] = useState<number | null>(null);

  const [adding, setAdding] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const addButtonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const wasAddingRef = useRef(false);
  const hadNoteRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setIdLoading(true);
    setIdError(null);
    api
      .stickyWindowInfo()
      .then((info) => {
        if (!cancelled) {
          setNoteId(info.noteId);
          setSlot(info.slot);
          setIdLoading(false);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setIdError(errorMessage(error));
          setIdLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [idAttempt]);

  useEffect(() => {
    if (!idLoading) {
      void api.stickyReady().catch(() => {});
    }
  }, [idLoading]);

  const note = noteId !== null ? (notes.find((item) => item.id === noteId) ?? null) : null;
  const noteExists = note !== null;
  const noteTitle = note ? titleOrFallback(note.title) : "Untitled note";

  useEffect(() => {
    if (noteExists) {
      void api.setStickyWindowTitle(noteTitle).catch(() => {});
    }
  }, [noteExists, noteTitle]);

  useEffect(() => {
    if (noteId === null || status !== "ready") {
      return;
    }
    if (note) {
      hadNoteRef.current = true;
      return;
    }
    if (!hadNoteRef.current) {
      return;
    }
    hadNoteRef.current = false;
    void api.closeStickyWindow().catch(() => {});
  }, [note, noteId, status]);

  useEffect(() => {
    if (persistError) {
      showNotice(persistError, 4500);
    }
  }, [persistError]);

  useEffect(() => {
    if (adding) {
      wasAddingRef.current = true;
      inputRef.current?.focus();
    } else if (wasAddingRef.current) {
      wasAddingRef.current = false;
      addButtonRef.current?.focus();
    }
  }, [adding]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isModKey(event) || event.key !== "Enter" || event.repeat) {
        return;
      }
      if (status !== "ready" || !noteExists) {
        return;
      }
      event.preventDefault();
      if (adding) {
        formRef.current?.requestSubmit();
      } else {
        setAddError(null);
        setDraftTitle("");
        setAdding(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [adding, status, noteExists]);

  const noteBodyHtml = note ? noteContentDisplayHtml(note.bodyHtml) : "";
  const noteTodos = note ? todos.filter((todo) => todo.noteId === note.id) : [];
  const doneCount = noteTodos.filter((todo) => todo.status === "done").length;
  const visibleTodos = noteTodos.filter((todo) => todo.showOnSticky);
  const noteCodeBlocks = note
    ? codeBlocks
        .filter((block) => block.noteId === note.id)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    : [];
  const visibleCodeBlocks = noteCodeBlocks.filter((block) => block.showOnSticky);
  const noteAttachments = note
    ? attachments
        .filter((attachment) => attachment.noteId === note.id)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    : [];
  const visibleAttachments = noteAttachments.filter((attachment) => attachment.showOnSticky);
  const noteCommands = note
    ? commands
        .filter((command) => command.noteId === note.id)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    : [];
  const visibleCommands = noteCommands.filter((command) => command.showOnSticky);

  const errorText =
    idError ?? (status === "error" ? (loadError ?? "Could not load this note.") : null);
  const loading = !errorText && (idLoading || status === "loading");

  async function togglePin() {
    if (pinBusy) {
      return;
    }
    const next = !pinned;
    setPinBusy(true);
    try {
      await api.setStickyAlwaysOnTop(next);
      setPinnedOverride(next);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      setPinBusy(false);
    }
  }

  async function openMain() {
    if (mainBusy) {
      return;
    }
    setMainBusy(true);
    try {
      await api.openMainWindow();
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      setMainBusy(false);
    }
  }

  async function dockToMain() {
    try {
      await api.dockStickyWindow();
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    }
  }

  async function runInMain(commandId: number) {
    if (runBusyId !== null) {
      return;
    }
    setRunBusyId(commandId);
    try {
      await api.runCommandInMain(commandId);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      setRunBusyId(null);
    }
  }

  function retryLoad() {
    if (idError) {
      reload();
      setIdAttempt((value) => value + 1);
      return;
    }
    reload();
  }

  function openAdd() {
    setAddError(null);
    setDraftTitle("");
    setAdding(true);
  }

  function closeAdd() {
    if (addBusy) {
      return;
    }
    setAdding(false);
    setDraftTitle("");
    setAddError(null);
  }

  async function handleAddSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (addBusy || noteId === null) {
      return;
    }
    const trimmed = draftTitle.trim();
    if (!trimmed) {
      setAddError("Enter a todo title.");
      inputRef.current?.focus();
      return;
    }
    setAddBusy(true);
    setAddError(null);
    try {
      await createTodo(noteId, trimmed, "");
      setDraftTitle("");
      setAdding(false);
    } catch (error) {
      setAddError(errorMessage(error));
    } finally {
      setAddBusy(false);
    }
  }

  const cardColor = NOTE_BG[note?.color ?? "amber"] ?? NOTE_BG.amber;
  const dotColor = DOT_BG[note?.color ?? "amber"] ?? DOT_BG.amber;
  const headerTitle = note ? noteTitle : loading ? "Loading note…" : "Sticky note";
  const hasVisibleItems =
    visibleTodos.length > 0 ||
    visibleCodeBlocks.length > 0 ||
    visibleAttachments.length > 0 ||
    visibleCommands.length > 0;
  const hasAnyItems =
    noteTodos.length > 0 ||
    noteCodeBlocks.length > 0 ||
    noteAttachments.length > 0 ||
    noteCommands.length > 0;
  const hasContent = noteBodyHtml.length > 0 || hasVisibleItems;
  const allItemsHidden = !hasContent && hasAnyItems;

  return (
    <div className="relative flex h-full w-full bg-transparent p-sm">
      <div
        className={`flex h-full min-h-0 w-full flex-col overflow-hidden rounded-lg border border-outline-variant ${cardColor} text-on-surface shadow-xl`}
      >
        <header
          onMouseDown={(event) => {
            if (event.button !== 0) {
              return;
            }
            if ((event.target as HTMLElement).closest("button")) {
              return;
            }
            void api.startStickyDrag().catch(() => {});
          }}
          className="flex shrink-0 select-none items-center justify-between gap-sm border-b border-outline-variant px-md py-sm"
        >
          <div className="flex min-w-0 items-center gap-sm">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotColor}`} aria-hidden="true" />
            <h1 className="truncate text-title-sm font-headline text-on-surface">{headerTitle}</h1>
            {slot > 1 ? (
              <span
                className="shrink-0 rounded-sm bg-surface-container-high px-xs font-mono text-mono-sm text-on-surface-variant"
                title={`Floating window ${slot} for this note`}
              >
                #{slot}
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-xs">
            <button
              type="button"
              onClick={() => void openMain()}
              disabled={mainBusy}
              aria-label="Open main app"
              title="Open main app (reopens it if closed)"
              className="rounded-sm p-xs text-on-surface-variant transition-colors duration-100 ease-out hover:bg-surface-container-high hover:text-on-surface disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                open_in_new
              </span>
            </button>
            {note ? (
              <button
                type="button"
                onClick={() => void togglePin()}
                disabled={pinBusy}
                aria-label={pinned ? "Pinned on top" : "Pin on top"}
                aria-pressed={pinned}
                title={pinned ? "Pinned on top. Click to unpin." : "Pin on top"}
                className={`rounded-sm p-xs transition-colors duration-100 ease-out hover:bg-surface-container-high ${
                  pinned ? "text-primary" : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <span
                  className="material-symbols-outlined text-[18px]"
                  style={{ fontVariationSettings: `'FILL' ${pinned ? 1 : 0}` }}
                  aria-hidden="true"
                >
                  push_pin
                </span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void dockToMain()}
              aria-label="Dock to main window"
              title="Dock to main window"
              className="rounded-sm p-xs text-on-surface-variant transition-colors duration-100 ease-out hover:bg-surface-container-high hover:text-on-surface"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                close
              </span>
            </button>
          </div>
        </header>

        <main className="flex min-h-0 flex-1 flex-col gap-sm overflow-y-auto p-md">
          {errorText ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-sm px-md text-center">
              <span
                className="material-symbols-outlined text-[28px] text-outline"
                aria-hidden="true"
              >
                error
              </span>
              <p role="alert" className="text-body-sm text-on-surface-variant">
                {errorText}
              </p>
              <button type="button" className="btn btn-secondary" onClick={retryLoad}>
                Retry
              </button>
            </div>
          ) : loading ? (
            <div
              role="status"
              className="flex flex-1 items-center justify-center text-body-sm text-on-surface-variant"
            >
              Loading note…
            </div>
          ) : !note ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-sm px-md text-center">
              <span
                className="material-symbols-outlined text-[28px] text-outline"
                aria-hidden="true"
              >
                sticky_note_2
              </span>
              <p className="text-title-sm text-on-surface">Note not available</p>
              <p className="text-body-sm text-on-surface-variant">
                This note was deleted or no longer exists.
              </p>
              <button type="button" className="btn btn-secondary" onClick={() => void dockToMain()}>
                Close window
              </button>
            </div>
          ) : !hasContent ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-xs px-md text-center">
              <span
                className="material-symbols-outlined text-[28px] text-outline"
                aria-hidden="true"
              >
                {allItemsHidden ? "visibility_off" : "checklist"}
              </span>
              <p className="text-title-sm text-on-surface">
                {allItemsHidden ? "Nothing shown on floating sticky" : "No content yet"}
              </p>
              <p className="text-body-sm text-on-surface-variant">
                {allItemsHidden
                  ? "Everything in this note is hidden from the floating sticky. Use the eye icons in the main window to show items again."
                  : "Write note content in the main window or use Add todo to add the first one."}
              </p>
            </div>
          ) : (
            <>
              {noteBodyHtml.length > 0 ? (
                <section aria-label="Note content" className="flex min-w-0 flex-col gap-xs">
                  <div
                    className="markdown-body sticky-note-content min-w-0"
                    onClick={handleNoteLinkActivation}
                    onAuxClick={handleNoteLinkActivation}
                    dangerouslySetInnerHTML={{ __html: noteBodyHtml }}
                  />
                </section>
              ) : null}
              {visibleTodos.length > 0 ? (
                <div className="flex flex-col gap-sm">
                  {visibleTodos.map((todo, index) => {
                    const done = todo.status === "done";
                    const isFirst = index === 0;
                    const preview = isFirst ? stripMarkdown(todo.bodyMarkdown) : "";
                    return (
                      <label
                        key={todo.id}
                        className={`flex cursor-pointer items-start gap-sm ${done ? "opacity-70" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={done}
                          onChange={(event) =>
                            updateTodo(
                              todo.id,
                              { status: event.target.checked ? "done" : "open" },
                              true,
                            )
                          }
                          aria-label={
                            done ? `Mark "${todo.title}" as open` : `Mark "${todo.title}" as done`
                          }
                          className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary"
                        />
                        <span className="flex min-w-0 flex-col gap-xs">
                          <span
                            className={`break-words ${
                              isFirst ? "text-title-sm" : "text-body-md"
                            } ${done ? "text-on-surface-variant line-through" : "text-on-surface"}`}
                          >
                            {todo.title}
                          </span>
                          {preview ? (
                            <span
                              className={`line-clamp-2 break-words text-body-sm text-on-surface-variant ${
                                done ? "line-through" : ""
                              }`}
                            >
                              {preview}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : null}
              {visibleCodeBlocks.length > 0 ? (
                <section aria-label="Code snippets" className="flex flex-col gap-xs">
                  {visibleCodeBlocks.map((block) => (
                    <StickySnippet key={block.id} block={block} />
                  ))}
                </section>
              ) : null}
              {visibleAttachments.length > 0 ? (
                <section aria-label="Attachments" className="flex flex-col gap-xs">
                  {visibleAttachments.map((attachment) => (
                    <div
                      key={attachment.id}
                      className="flex min-w-0 items-center gap-sm rounded-sm border border-outline-variant bg-surface-container-low px-sm py-xs"
                      title={`${attachment.originalName} - ${attachmentModeLabel(attachment.mode)}`}
                    >
                      <span
                        className={`material-symbols-outlined shrink-0 text-[18px] ${attachmentIconClass(attachment.kind)}`}
                        aria-hidden="true"
                      >
                        {ATTACHMENT_KIND_ICONS[attachment.kind]}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-body-sm text-on-surface">
                        {attachment.originalName}
                      </span>
                      <span className="shrink-0 font-mono text-mono-sm tabular-nums text-on-surface-variant">
                        {formatBytes(attachment.sizeBytes)}
                      </span>
                    </div>
                  ))}
                </section>
              ) : null}
              {visibleCommands.length > 0 ? (
                <section aria-label="Commands" className="flex flex-col gap-xs">
                  {visibleCommands.map((command) => {
                    const app = command.kind === "app";
                    const commandName = commandDisplayTitle(command);
                    const detail = app ? command.appPath : command.commandText;
                    const detailLine = app
                      ? command.appPath
                      : (command.commandText
                          .split(/\r?\n/)
                          .find((line) => line.trim().length > 0)
                          ?.trim() ?? "");
                    const showDetail =
                      detailLine.length > 0 &&
                      (app || (command.title.trim().length > 0 && detailLine.length > 0));
                    const running = runBusyId === command.id;
                    return (
                      <div
                        key={command.id}
                        className="flex min-w-0 flex-col gap-0.5 rounded-sm border border-outline-variant bg-surface-container-low px-sm py-xs"
                        title={detail}
                      >
                        <div className="flex min-w-0 items-center gap-xs">
                          {app && command.appIcon ? (
                            <img
                              src={command.appIcon}
                              alt=""
                              width={16}
                              height={16}
                              className="h-4 w-4 shrink-0 rounded-sm object-contain"
                            />
                          ) : (
                            <span
                              className="material-symbols-outlined shrink-0 text-[16px] text-on-surface-variant"
                              aria-hidden="true"
                            >
                              {app ? "apps" : "terminal"}
                            </span>
                          )}
                          <span className="min-w-0 flex-1 truncate text-label-md text-on-surface">
                            {commandName}
                          </span>
                          <span className="shrink-0 rounded-sm bg-surface-container-high px-xs py-0.5 font-mono text-mono-sm text-on-surface-variant">
                            {app ? "app" : shellChipText(command.shell, command.wslDistro)}
                          </span>
                          <button
                            type="button"
                            className="btn btn-run h-[26px] w-[26px] shrink-0 px-0 py-0"
                            onClick={() => void runInMain(command.id)}
                            disabled={runBusyId !== null}
                            aria-label={
                              running
                                ? app
                                  ? `Opening ${commandName} in main app`
                                  : `Opening ${commandName} in main app`
                                : app
                                  ? `Launch application ${commandName} in main app`
                                  : `Run command ${commandName} in terminal dock`
                            }
                            aria-busy={running}
                            title={app ? "Launch in main app" : "Run in main app terminal"}
                          >
                            <span
                              className={`material-symbols-outlined text-[16px] ${
                                running ? "animate-spin" : ""
                              }`}
                              aria-hidden="true"
                            >
                              {running ? "progress_activity" : app ? "launch" : "play_arrow"}
                            </span>
                          </button>
                        </div>
                        {showDetail ? (
                          <code className="truncate font-mono text-mono-sm text-on-surface-variant">
                            {detailLine}
                          </code>
                        ) : null}
                      </div>
                    );
                  })}
                </section>
              ) : null}
            </>
          )}
        </main>

        {note ? (
          <footer className="flex shrink-0 items-center justify-between gap-sm border-t border-outline-variant px-md py-sm">
            {adding ? (
              <form
                ref={formRef}
                onSubmit={(event) => void handleAddSubmit(event)}
                className="flex min-w-0 flex-1 flex-col gap-xs"
              >
                <div className="flex min-w-0 items-center gap-xs">
                  <label htmlFor="sticky-todo-title" className="sr-only">
                    Todo title
                  </label>
                  <input
                    id="sticky-todo-title"
                    ref={inputRef}
                    type="text"
                    value={draftTitle}
                    onChange={(event) => setDraftTitle(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.stopPropagation();
                        closeAdd();
                      }
                    }}
                    disabled={addBusy}
                    maxLength={300}
                    autoComplete="off"
                    placeholder="Add a todo"
                    className="field min-w-0 flex-1"
                  />
                  <button type="submit" className="btn btn-primary shrink-0" disabled={addBusy}>
                    {addBusy ? "Adding…" : "Add"}
                  </button>
                  <button
                    type="button"
                    className="icon-btn shrink-0"
                    onClick={closeAdd}
                    disabled={addBusy}
                    aria-label="Cancel adding todo"
                    title="Cancel"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      close
                    </span>
                  </button>
                </div>
                {addError ? (
                  <p role="alert" className="text-label-sm text-error">
                    {addError}
                  </p>
                ) : null}
              </form>
            ) : (
              <>
                <button
                  ref={addButtonRef}
                  type="button"
                  className="inline-flex items-center gap-xs text-primary transition-opacity duration-100 ease-out hover:opacity-80"
                  onClick={openAdd}
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    add
                  </span>
                  <span className="text-label-md">Add todo</span>
                </button>
                <span
                  className="shrink-0 font-mono text-mono-sm tabular-nums text-on-surface-variant"
                  title={`${doneCount} of ${noteTodos.length} todos done. Press ${SHORTCUTS.run} to add a todo.`}
                >
                  {doneCount}/{noteTodos.length} · {SHORTCUTS.run}
                </span>
              </>
            )}
          </footer>
        ) : null}
      </div>
      <div
        aria-hidden="true"
        title="Drag to resize"
        onMouseDown={(event) => {
          if (event.button !== 0) {
            return;
          }
          event.preventDefault();
          void api.startStickyResize().catch(() => {});
        }}
        className="absolute right-0 bottom-0 z-10 flex h-5 w-5 cursor-se-resize items-center justify-center text-on-surface-variant hover:text-on-surface"
      >
        <span className="material-symbols-outlined text-[16px]">south_east</span>
      </div>
      <NoticeRegion />
    </div>
  );
}
