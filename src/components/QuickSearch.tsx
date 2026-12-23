import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { DOT_BG } from "../lib/colors";
import { noteContentText } from "../lib/noteContent";
import { firstLine, formatCount, stripMarkdown, titleOrFallback } from "../lib/text";
import { useWorkspace } from "../state/workspace";
import type { Note, Todo } from "../types";
import { Kbd } from "./Kbd";
import { Modal } from "./Modal";

interface QuickSearchProps {
  open: boolean;
  onClose: () => void;
  onOpenProject: (projectId: number) => void;
  onOpenNote: (note: Note) => void;
}

interface SearchResult {
  key: string;
  icon?: string;
  color?: Note["color"];
  label: string;
  sublabel: string;
  typeLabel: string;
  onSelect: () => void;
}

export function QuickSearch({ open, onClose, onOpenProject, onOpenNote }: QuickSearchProps) {
  const { projects, notes, todos } = useWorkspace();
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) {
      return;
    }
    setQuery("");
    setActiveIndex(0);
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const todosByNote = new Map<number, Todo[]>();
  for (const todo of todos) {
    const list = todosByNote.get(todo.noteId);
    if (list) {
      list.push(todo);
    } else {
      todosByNote.set(todo.noteId, [todo]);
    }
  }

  const activeNotes = notes.filter((note) => note.archivedAt === null);
  const normalized = query.trim().toLowerCase();
  const allMatchingProjects = normalized
    ? projects.filter((project) => project.name.toLowerCase().includes(normalized))
    : [];
  const allMatchingNotes = normalized
    ? activeNotes.filter((note) => {
        if (note.title.toLowerCase().includes(normalized)) {
          return true;
        }
        if (noteContentText(note.bodyHtml).toLowerCase().includes(normalized)) {
          return true;
        }
        return (todosByNote.get(note.id) ?? []).some(
          (todo) =>
            todo.title.toLowerCase().includes(normalized) ||
            todo.bodyMarkdown.toLowerCase().includes(normalized),
        );
      })
    : [];

  const projectResults: SearchResult[] = allMatchingProjects.slice(0, 5).map((project) => ({
    key: `project-${project.id}`,
    color: project.color,
    label: project.name,
    sublabel: `${formatCount(
      activeNotes.filter((note) => note.projectId === project.id).length,
      "note",
    )} · Open project`,
    typeLabel: "Project",
    onSelect: () => onOpenProject(project.id),
  }));

  function noteSublabel(note: Note): string {
    const projectName = projectNames.get(note.projectId) ?? "Unknown project";
    if (note.title.toLowerCase().includes(normalized)) {
      return projectName;
    }
    const bodyText = noteContentText(note.bodyHtml);
    if (bodyText.toLowerCase().includes(normalized)) {
      const index = bodyText.toLowerCase().indexOf(normalized);
      const start = Math.max(0, index - 24);
      const excerpt = bodyText.slice(start, start + 64).trim();
      const detail = `${start > 0 ? "…" : ""}${excerpt}${start + 64 < bodyText.length ? "…" : ""}`;
      return `${projectName} · Matched note content: ${detail}`;
    }
    const matchedTodo = (todosByNote.get(note.id) ?? []).find(
      (todo) =>
        todo.title.toLowerCase().includes(normalized) ||
        todo.bodyMarkdown.toLowerCase().includes(normalized),
    );
    if (!matchedTodo) {
      return projectName;
    }
    const bodyTextForTodo = stripMarkdown(matchedTodo.bodyMarkdown);
    const detail =
      bodyTextForTodo.length > 0 && !matchedTodo.title.toLowerCase().includes(normalized)
        ? firstLine(bodyTextForTodo, 64)
        : matchedTodo.title;
    return `${projectName} · Matched todo: ${detail}`;
  }

  const noteResults: SearchResult[] = allMatchingNotes.slice(0, 8).map((note) => ({
    key: `note-${note.id}`,
    color: note.color,
    label: titleOrFallback(note.title),
    sublabel: noteSublabel(note),
    typeLabel: "Note",
    onSelect: () => onOpenNote(note),
  }));

  const results = [...projectResults, ...noteResults];
  const totalMatches = allMatchingProjects.length + allMatchingNotes.length;
  const activeResult = results[activeIndex];
  const activeKey = activeResult?.key;

  useEffect(() => {
    if (!open || !activeKey) {
      return;
    }
    document
      .getElementById(`quick-search-result-${activeKey}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, activeKey]);

  function selectResult(result: SearchResult) {
    onClose();
    result.onSelect();
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (results.length === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => (current + 1) % results.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => (current - 1 + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (activeResult) {
        selectResult(activeResult);
      }
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      closeOnBackdrop
      className="w-[560px] max-w-[calc(100vw-32px)]"
    >
      <div className="flex flex-col">
        <div className="flex items-center justify-between gap-sm border-b border-outline-variant px-md py-sm">
          <h2 id={titleId} className="text-title-sm font-headline text-on-surface">
            Quick search
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close quick search"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        <div className="px-md pb-md pt-sm">
          <div className="flex items-center gap-sm rounded-md border border-outline-variant bg-surface-container-low px-md py-sm transition-colors duration-100 ease-out focus-within:border-primary focus-within:ring-2 focus-within:ring-primary">
            <span
              className="material-symbols-outlined text-[20px] text-on-surface-variant"
              aria-hidden="true"
            >
              search
            </span>
            <label htmlFor="quick-search-input" className="sr-only">
              Search notes, note content, todos, and projects
            </label>
            <input
              id="quick-search-input"
              ref={inputRef}
              role="combobox"
              aria-expanded={results.length > 0}
              aria-controls={results.length > 0 ? "quick-search-results" : undefined}
              aria-autocomplete="list"
              aria-activedescendant={
                activeResult ? `quick-search-result-${activeResult.key}` : undefined
              }
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleInputKeyDown}
              placeholder="Search notes, note content, todos, and projects..."
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent py-xs text-body-md text-on-surface placeholder:text-on-surface-variant"
            />
          </div>
        </div>

        <div className="max-h-[340px] overflow-y-auto p-sm">
          {normalized.length === 0 ? (
            <div className="flex flex-col items-center gap-xs px-md py-xl text-center">
              <span
                className="material-symbols-outlined text-[28px] text-outline"
                aria-hidden="true"
              >
                manage_search
              </span>
              <p className="text-body-sm text-on-surface-variant">
                Search note titles, note content, todo text, and project names.
              </p>
            </div>
          ) : results.length === 0 ? (
            <div className="flex flex-col items-center gap-sm px-md py-xl text-center">
              <span
                className="material-symbols-outlined text-[28px] text-outline"
                aria-hidden="true"
              >
                search_off
              </span>
              <p className="text-body-sm text-on-surface-variant">
                No matches for &ldquo;{query.trim()}&rdquo;. Try a different word or clear the
                search.
              </p>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setQuery("");
                  setActiveIndex(0);
                  inputRef.current?.focus();
                }}
              >
                Clear search
              </button>
            </div>
          ) : (
            <div
              id="quick-search-results"
              role="listbox"
              aria-label="Search results"
              className="flex flex-col gap-0.5"
            >
              {results.map((result, index) => {
                const active = index === activeIndex;
                return (
                  <button
                    key={result.key}
                    id={`quick-search-result-${result.key}`}
                    type="button"
                    role="option"
                    aria-selected={active}
                    tabIndex={-1}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => selectResult(result)}
                    className={`flex w-full items-start gap-sm rounded-[6px] px-sm py-sm text-left transition-colors duration-100 ease-out ${
                      active ? "bg-surface-container-high" : "hover:bg-surface-container-high"
                    }`}
                  >
                    {result.color ? (
                      <span
                        aria-hidden="true"
                        className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT_BG[result.color]}`}
                      />
                    ) : (
                      <span
                        className="material-symbols-outlined text-[18px] text-on-surface-variant"
                        aria-hidden="true"
                      >
                        {result.icon ?? "search"}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-title-sm text-on-surface">
                        {result.label}
                      </span>
                      <span className="mt-0.5 block truncate text-body-sm text-on-surface-variant">
                        {result.sublabel}
                      </span>
                    </span>
                    <span className="mt-0.5 shrink-0 text-label-sm text-on-surface-variant">
                      {result.typeLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-sm border-t border-outline-variant px-md py-sm text-body-sm text-on-surface-variant">
          <span className="tabular-nums">
            {normalized.length === 0
              ? "Type to search"
              : results.length < totalMatches
                ? `${results.length} of ${totalMatches} results`
                : formatCount(results.length, "result")}
          </span>
          <span className="flex items-center gap-xs">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            <span className="mr-xs">Navigate</span>
            <Kbd>Enter</Kbd>
            <span className="mr-xs">Open</span>
            <Kbd>Esc</Kbd>
            <span>Close</span>
          </span>
        </div>
      </div>
    </Modal>
  );
}
