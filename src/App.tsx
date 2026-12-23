import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";

import { AppBar } from "./components/AppBar";
import { NoticeRegion } from "./components/NoticeRegion";
import { NoteCardList } from "./components/NoteCardList";
import { NoteDetail } from "./components/NoteDetail";
import { ProjectSidebar } from "./components/ProjectSidebar";
import { QuickSearch } from "./components/QuickSearch";
import { SettingsDialog } from "./components/SettingsDialog";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { TerminalDock } from "./components/TerminalDock";
import { UpdateDialog } from "./components/UpdateDialog";
import * as api from "./lib/api";
import { errorMessage } from "./lib/errors";
import { showNotice } from "./lib/notice";
import { isModKey } from "./lib/shortcuts";
import { useTerminal } from "./state/terminal";
import { useUpdater } from "./state/updater";
import { sortNotesForDisplay, useWorkspace } from "./state/workspace";
import type { Note } from "./types";

const PROJECT_STORAGE_KEY = "stickydev.selectedProjectId";
const NOTE_STORAGE_KEY = "stickydev.selectedNoteId";

function readStoredId(key: string): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      return null;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function storeId(key: string, value: number | null) {
  try {
    if (value === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, String(value));
    }
  } catch {
    // Selection persistence is optional.
  }
}

function BrandHeader() {
  return (
    <header className="flex h-10 shrink-0 items-center gap-sm border-b border-outline-variant bg-surface-container-low px-md">
      <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">
        sticky_note_2
      </span>
      <h1 className="text-title-sm font-headline text-on-surface">StickyDev</h1>
    </header>
  );
}

export default function App() {
  const {
    status,
    loadError,
    reload,
    persistError,
    retryPending,
    dismissPersistError,
    projects,
    notes,
    createNote,
  } = useWorkspace();

  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(() =>
    readStoredId(PROJECT_STORAGE_KEY),
  );
  const [selectedNoteId, setSelectedNoteId] = useState<number | null>(() =>
    readStoredId(NOTE_STORAGE_KEY),
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [newProjectSignal, setNewProjectSignal] = useState(0);
  const [creatingNote, setCreatingNote] = useState(false);
  const creatingNoteRef = useRef(false);
  const searchOpenRef = useRef(searchOpen);
  searchOpenRef.current = searchOpen;

  const { tabs: terminalTabs, toggleCollapsed: toggleTerminalDock } = useTerminal();
  const updater = useUpdater(status === "ready");
  const terminalReadyRef = useRef(false);
  terminalReadyRef.current = terminalTabs.length > 0;
  const toggleTerminalRef = useRef(toggleTerminalDock);
  toggleTerminalRef.current = toggleTerminalDock;

  useEffect(() => {
    if (status !== "ready") {
      return;
    }
    if (projects.length === 0) {
      if (selectedProjectId !== null) {
        setSelectedProjectId(null);
      }
      if (selectedNoteId !== null) {
        setSelectedNoteId(null);
      }
      return;
    }
    const project = projects.find((item) => item.id === selectedProjectId) ?? projects[0];
    if (project.id !== selectedProjectId) {
      setSelectedProjectId(project.id);
    }
    const projectNotes = sortNotesForDisplay(
      notes.filter((note) => note.projectId === project.id && note.archivedAt === null),
    );
    if (selectedNoteId === null || !projectNotes.some((note) => note.id === selectedNoteId)) {
      const nextNoteId = projectNotes[0]?.id ?? null;
      if (nextNoteId !== selectedNoteId) {
        setSelectedNoteId(nextNoteId);
      }
    }
  }, [status, projects, notes, selectedProjectId, selectedNoteId]);

  useEffect(() => {
    storeId(PROJECT_STORAGE_KEY, selectedProjectId);
  }, [selectedProjectId]);

  useEffect(() => {
    storeId(NOTE_STORAGE_KEY, selectedNoteId);
  }, [selectedNoteId]);

  const handleCreateNote = useCallback(async () => {
    const targetProjectId = selectedProjectId ?? projects[0]?.id ?? null;
    if (targetProjectId === null) {
      showNotice("Create a project before adding a note.");
      return;
    }
    if (creatingNoteRef.current) {
      return;
    }
    creatingNoteRef.current = true;
    setCreatingNote(true);
    try {
      const created = await createNote(targetProjectId);
      setSelectedProjectId(targetProjectId);
      setSelectedNoteId(created.id);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      creatingNoteRef.current = false;
      setCreatingNote(false);
    }
  }, [selectedProjectId, projects, createNote]);

  const createNoteRef = useRef<() => void>(() => undefined);
  createNoteRef.current = () => {
    void handleCreateNote();
  };

  useEffect(() => {
    if (status !== "ready") {
      return;
    }
    let disposed = false;
    let unlisten: (() => void) | null = null;

    async function runPendingAction() {
      try {
        const action = await api.takePendingAction();
        if (!disposed && action === "new-note") {
          createNoteRef.current();
        }
      } catch {
        // A pending tray action only triggers a convenience shortcut.
      }
    }

    void runPendingAction();
    void listen("tray-action", () => {
      if (!disposed) {
        void runPendingAction();
      }
    })
      .then((stop) => {
        if (disposed) {
          stop();
        } else {
          unlisten = stop;
        }
      })
      .catch(() => {
        // The tray is unavailable outside the desktop shell.
      });

    return () => {
      disposed = true;
      if (unlisten) {
        unlisten();
      }
    };
  }, [status]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "?" && !isModKey(event) && !event.altKey && !event.repeat) {
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
        ) {
          return;
        }
        if (document.querySelector("dialog[open]")) {
          return;
        }
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (!isModKey(event) || event.altKey) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "k" && !event.shiftKey) {
        if (searchOpenRef.current) {
          event.preventDefault();
          setSearchOpen(false);
          return;
        }
        if (document.querySelector("dialog[open]")) {
          return;
        }
        event.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (document.querySelector("dialog[open]")) {
        return;
      }
      if (key === "j" && !event.shiftKey) {
        event.preventDefault();
        if (terminalReadyRef.current) {
          toggleTerminalRef.current();
        } else {
          showNotice("No terminal tabs yet. Run a command from a note to open one.");
        }
        return;
      }
      if (key === "n" && !event.shiftKey) {
        event.preventDefault();
        createNoteRef.current();
        return;
      }
      if (key === "p" && event.shiftKey) {
        event.preventDefault();
        setNewProjectSignal((value) => value + 1);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  function selectProject(projectId: number) {
    setSelectedProjectId(projectId);
    const firstNote = sortNotesForDisplay(
      notes.filter((note) => note.projectId === projectId && note.archivedAt === null),
    )[0];
    setSelectedNoteId(firstNote?.id ?? null);
  }

  function selectNote(noteId: number) {
    const note = notes.find((item) => item.id === noteId && item.archivedAt === null);
    if (!note) {
      return;
    }
    setSelectedProjectId(note.projectId);
    setSelectedNoteId(note.id);
  }

  function openProjectFromSearch(projectId: number) {
    selectProject(projectId);
  }

  function openNoteFromSearch(note: Note) {
    selectNote(note.id);
  }

  function handleNoteMoved(projectId: number, noteId: number) {
    setSelectedProjectId(projectId);
    setSelectedNoteId(noteId);
  }

  function handleCheckForUpdates() {
    setSettingsOpen(false);
    updater.checkForUpdates();
  }

  if (status === "loading") {
    return (
      <div className="flex h-full flex-col bg-background text-on-surface">
        <BrandHeader />
        <main
          role="status"
          aria-live="polite"
          className="flex flex-1 flex-col items-center justify-center gap-sm text-on-surface-variant"
        >
          <span className="material-symbols-outlined animate-spin text-[28px]" aria-hidden="true">
            progress_activity
          </span>
          <p className="text-body-md">Loading your workspace…</p>
        </main>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="flex h-full flex-col bg-background text-on-surface">
        <BrandHeader />
        <main
          role="alert"
          className="flex flex-1 flex-col items-center justify-center gap-sm px-xl text-center"
        >
          <span className="material-symbols-outlined text-[32px] text-error" aria-hidden="true">
            error
          </span>
          <h2 className="text-title-lg font-headline text-on-surface">
            Could not load your workspace
          </h2>
          <p className="max-w-[420px] text-body-md text-on-surface-variant">
            {loadError ?? "Something went wrong while reading local data."}
          </p>
          <button type="button" className="btn btn-primary mt-xs" onClick={reload}>
            Try again
          </button>
        </main>
      </div>
    );
  }

  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;
  const selectedNote =
    notes.find(
      (note) =>
        note.id === selectedNoteId &&
        note.projectId === selectedProjectId &&
        note.archivedAt === null,
    ) ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-on-surface">
      <AppBar
        project={selectedProject}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      {persistError ? (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-md border-b border-error bg-error-container px-md py-xs text-on-error-container"
        >
          <div className="flex min-w-0 items-center gap-sm">
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              sync_problem
            </span>
            <p className="truncate text-body-sm">Could not save changes: {persistError}</p>
          </div>
          <div className="flex shrink-0 items-center gap-xs">
            <button
              type="button"
              className="rounded-[6px] border border-on-error-container/40 px-sm py-0.5 text-label-md font-medium transition-colors duration-100 ease-out hover:bg-error/15"
              onClick={retryPending}
            >
              Retry
            </button>
            <button
              type="button"
              className="rounded-[6px] px-sm py-0.5 text-label-md font-medium transition-colors duration-100 ease-out hover:bg-error/15"
              onClick={dismissPersistError}
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      <main className="grid min-h-0 flex-1 grid-cols-[220px_300px_minmax(0,1fr)]">
        <ProjectSidebar
          selectedProjectId={selectedProjectId}
          onSelectProject={selectProject}
          newProjectSignal={newProjectSignal}
        />
        <NoteCardList
          project={selectedProject}
          selectedNoteId={selectedNoteId}
          creatingNote={creatingNote}
          onSelectNote={selectNote}
          onCreateNote={() => {
            void handleCreateNote();
          }}
          onNoteCreated={handleNoteMoved}
        />
        <NoteDetail note={selectedNote} onNoteMoved={handleNoteMoved} />
      </main>

      <TerminalDock />

      <QuickSearch
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onOpenProject={openProjectFromSearch}
        onOpenNote={openNoteFromSearch}
      />
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        updateStatus={updater.status}
        checkingForUpdates={updater.checking}
        onCheckForUpdates={handleCheckForUpdates}
      />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <UpdateDialog
        state={updater.flow}
        onDownload={updater.download}
        onInstall={updater.install}
        onRetry={updater.retry}
        onDismiss={updater.dismiss}
      />
      <NoticeRegion />
    </div>
  );
}
