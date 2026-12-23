import { listen } from "@tauri-apps/api/event";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import * as api from "../lib/api";
import { errorMessage } from "../lib/errors";
import { isModKey } from "../lib/shortcuts";
import { useWorkspace } from "../state/workspace";

const PROJECT_STORAGE_KEY = "stickydev.quickCaptureProjectId";

function readStoredProjectId(): number | null {
  try {
    const raw = window.localStorage.getItem(PROJECT_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function storeProjectId(value: number | null) {
  try {
    if (value === null) {
      window.localStorage.removeItem(PROJECT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(PROJECT_STORAGE_KEY, String(value));
    }
  } catch {
    // Selection persistence is optional.
  }
}

export default function QuickCaptureApp() {
  const {
    status,
    loadError,
    reload,
    refresh,
    projects,
    createNote,
    updateNote,
    flushNote,
    createTodo,
    flushAllPending,
  } = useWorkspace();

  const [storedProjectId, setStoredProjectId] = useState<number | null>(() =>
    readStoredProjectId(),
  );
  const [title, setTitle] = useState("");
  const [todoTitle, setTodoTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const todoRef = useRef<HTMLInputElement>(null);

  const projectId = useMemo(() => {
    if (projects.length === 0) {
      return null;
    }
    const stored = projects.find((project) => project.id === storedProjectId);
    return (stored ?? projects[0]).id;
  }, [projects, storedProjectId]);

  useEffect(() => {
    let cancelled = false;
    api
      .quickCaptureReady()
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (ready) {
      titleRef.current?.focus();
    }
  }, [ready]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void listen("quick-capture-reset", () => {
      if (disposed) {
        return;
      }
      setTitle("");
      setTodoTitle("");
      setError(null);
      void refresh().catch(() => {});
      window.requestAnimationFrame(() => {
        if (!disposed) {
          titleRef.current?.focus();
        }
      });
    })
      .then((stop) => {
        if (disposed) {
          stop();
        } else {
          unlisten = stop;
        }
      })
      .catch(() => {
        // The reset event only refreshes an already open window.
      });
    return () => {
      disposed = true;
      if (unlisten) {
        unlisten();
      }
    };
  }, [refresh]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        event.preventDefault();
        void api.hideQuickCapture().catch(() => {});
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saving]);

  async function cancel() {
    if (saving) {
      return;
    }
    setTitle("");
    setTodoTitle("");
    setError(null);
    try {
      await api.hideQuickCapture();
    } catch (hideError) {
      setError(errorMessage(hideError));
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }
    if (projectId === null) {
      setError("Create a project in StickyDev before capturing a note.");
      return;
    }
    const trimmedTitle = title.trim();
    const trimmedTodo = todoTitle.trim();
    setSaving(true);
    setError(null);
    try {
      const created = await createNote(projectId);
      updateNote(created.id, { title: trimmedTitle || "Untitled note" }, true);
      flushNote(created.id);
      if (trimmedTodo.length > 0) {
        await createTodo(created.id, trimmedTodo, "");
      }
      await flushAllPending();
      setTitle("");
      setTodoTitle("");
      await api.hideQuickCapture();
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  function handleProjectChange(nextId: number) {
    setStoredProjectId(nextId);
    storeProjectId(nextId);
  }

  return (
    <div className="flex h-full w-full bg-transparent p-sm">
      <div className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-lg border border-outline-variant bg-surface-container text-on-surface shadow-xl">
        <header className="flex shrink-0 select-none items-center justify-between gap-sm border-b border-outline-variant bg-surface-container-low px-md py-sm">
          <div className="flex min-w-0 items-center gap-sm">
            <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">
              bolt
            </span>
            <h1 className="truncate text-title-sm font-headline text-on-surface">Quick capture</h1>
          </div>
          <button
            type="button"
            className="icon-btn shrink-0"
            onClick={() => void cancel()}
            disabled={saving}
            aria-label="Close quick capture"
            title="Close"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        {status === "error" ? (
          <main className="flex min-h-0 flex-1 flex-col items-center justify-center gap-sm px-md text-center">
            <p role="alert" className="text-body-sm text-on-surface-variant">
              {loadError ?? "Could not load your workspace."}
            </p>
            <button type="button" className="btn btn-secondary" onClick={reload}>
              Try again
            </button>
          </main>
        ) : status === "loading" ? (
          <main
            role="status"
            className="flex min-h-0 flex-1 items-center justify-center text-body-sm text-on-surface-variant"
          >
            Loading workspace…
          </main>
        ) : projectId === null ? (
          <main className="flex min-h-0 flex-1 flex-col items-center justify-center gap-sm px-md text-center">
            <p className="text-title-sm text-on-surface">No projects yet</p>
            <p className="text-body-sm text-on-surface-variant">
              Create a project in StickyDev to start capturing notes.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                void api
                  .openMainWindow()
                  .then(() => api.hideQuickCapture())
                  .catch((openError: unknown) => setError(errorMessage(openError)));
              }}
            >
              Open StickyDev
            </button>
          </main>
        ) : (
          <form
            onSubmit={(event) => void handleSubmit(event)}
            onKeyDown={(event) => {
              if (isModKey(event) && event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.requestSubmit();
              }
            }}
            className="flex min-h-0 flex-1 flex-col gap-sm p-md"
          >
            <main className="flex min-h-0 flex-1 flex-col gap-sm">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="quick-capture-project"
                  className="text-label-sm text-on-surface-variant"
                >
                  Project
                </label>
                <select
                  id="quick-capture-project"
                  value={projectId}
                  onChange={(event) => handleProjectChange(Number.parseInt(event.target.value, 10))}
                  disabled={saving}
                  className="field"
                >
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="quick-capture-title"
                  className="text-label-sm text-on-surface-variant"
                >
                  Note title
                </label>
                <input
                  id="quick-capture-title"
                  ref={titleRef}
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  disabled={saving}
                  maxLength={200}
                  autoComplete="off"
                  placeholder="What is this about?"
                  className="field"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="quick-capture-todo"
                  className="text-label-sm text-on-surface-variant"
                >
                  First todo (optional)
                </label>
                <input
                  id="quick-capture-todo"
                  ref={todoRef}
                  type="text"
                  value={todoTitle}
                  onChange={(event) => setTodoTitle(event.target.value)}
                  disabled={saving}
                  maxLength={300}
                  autoComplete="off"
                  placeholder="Next step"
                  className="field"
                />
              </div>
              {error ? (
                <p role="alert" className="text-body-sm text-error">
                  {error}
                </p>
              ) : null}
            </main>
            <footer className="flex shrink-0 items-center justify-end gap-xs">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void cancel()}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={saving}
                aria-keyshortcuts="Control+Enter Meta+Enter"
              >
                {saving ? "Saving…" : "Save note"}
              </button>
            </footer>
          </form>
        )}
        {status === "ready" && projectId === null && error ? (
          <p role="alert" className="px-md pb-sm text-body-sm text-error">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
