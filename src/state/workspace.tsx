import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

import * as api from "../lib/api";
import { errorMessage } from "../lib/errors";
import type {
  Attachment,
  CodeBlock,
  ColorName,
  Command,
  CommandGroup,
  CommandKind,
  EnvVar,
  Note,
  NoteTemplate,
  Project,
  Settings,
  ShellKind,
  TemplateCodeBlock,
  TemplateTodo,
  Todo,
  TodoStatus,
  WorkspaceChangedEvent,
} from "../types";
import { DEFAULT_SETTINGS, WINDOWS_SHELLS } from "../types";

export type ProjectPatch = { name?: string; color?: ColorName };
export type NotePatch = {
  title?: string;
  color?: ColorName;
  pinned?: boolean;
  trustedForCommands?: boolean;
  archived?: boolean;
  bodyHtml?: string;
};
export type TodoPatch = {
  title?: string;
  bodyMarkdown?: string;
  status?: TodoStatus;
  showOnSticky?: boolean;
};
export type CodeBlockPatch = {
  title?: string;
  language?: string;
  code?: string;
  showOnSticky?: boolean;
};
export type CommandInput = {
  title: string;
  kind: CommandKind;
  shell: ShellKind | "";
  wslDistro: string;
  cwd: string;
  commandText: string;
  appPath: string;
  appIcon: string;
  envVars: EnvVar[];
};
export type CommandPatch = Partial<CommandInput> & { showOnSticky?: boolean };

export function applyNotePatch(note: Note, patch: NotePatch): Note {
  const { archived, ...rest } = patch;
  const next = { ...note, ...rest };
  if (archived !== undefined) {
    next.archivedAt = archived ? new Date().toISOString() : null;
  }
  return next;
}

export function sortNotesForDisplay(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) {
      return a.pinned ? -1 : 1;
    }
    if (a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    return a.id - b.id;
  });
}

function mergePatch<P extends object>(base: P | undefined, next: P): P {
  if (!base) {
    return next;
  }
  return { ...base, ...next };
}

interface PatchQueue<T extends { id: number }, P extends Partial<T>> {
  items: T[];
  setItems: Dispatch<SetStateAction<T[]>>;
  queue: (id: number, patch: P) => void;
  flush: (id: number) => void;
  flushAll: () => void;
  flushAllAndWait: () => Promise<boolean>;
  cancelAll: () => void;
  cancel: (id: number) => void;
  remove: (id: number) => void;
}

function usePatchQueue<T extends { id: number }, P extends Partial<T>>(
  saveFn: (id: number, patch: P) => Promise<unknown>,
  onError: (message: string) => void,
  applyOptimistic: (item: T, patch: P) => T = (item, patch) => ({ ...item, ...patch }),
): PatchQueue<T, P> {
  const [items, setItems] = useState<T[]>([]);
  const pendingRef = useRef(new Map<number, P>());
  const timersRef = useRef(new Map<number, number>());
  const inFlightRef = useRef(new Map<number, Promise<void>>());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const timer of timersRef.current.values()) {
        window.clearTimeout(timer);
      }
      timersRef.current.clear();
    };
  }, []);

  const drain = useCallback(
    (id: number) => {
      if (inFlightRef.current.has(id)) {
        return;
      }
      const task = (async () => {
        while (pendingRef.current.has(id)) {
          const patch = pendingRef.current.get(id) as P;
          pendingRef.current.delete(id);
          try {
            await saveFn(id, patch);
          } catch (error) {
            const newer = pendingRef.current.get(id);
            pendingRef.current.set(id, mergePatch(patch, newer as P));
            if (mountedRef.current) {
              onError(errorMessage(error));
            }
            break;
          }
        }
      })().finally(() => {
        inFlightRef.current.delete(id);
      });
      inFlightRef.current.set(id, task);
    },
    [saveFn, onError],
  );

  const queue = useCallback(
    (id: number, patch: P) => {
      setItems((previous) =>
        previous.map((item) => (item.id === id ? applyOptimistic(item, patch) : item)),
      );
      pendingRef.current.set(id, mergePatch(pendingRef.current.get(id), patch));
      const existing = timersRef.current.get(id);
      if (existing !== undefined) {
        window.clearTimeout(existing);
      }
      timersRef.current.set(
        id,
        window.setTimeout(() => {
          timersRef.current.delete(id);
          drain(id);
        }, 350),
      );
    },
    [drain, applyOptimistic],
  );

  const cancel = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    pendingRef.current.delete(id);
  }, []);

  const flush = useCallback(
    (id: number) => {
      const timer = timersRef.current.get(id);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timersRef.current.delete(id);
      }
      if (pendingRef.current.has(id)) {
        drain(id);
      }
    },
    [drain],
  );

  const flushAll = useCallback(() => {
    const ids = new Set<number>([...pendingRef.current.keys(), ...timersRef.current.keys()]);
    for (const timer of timersRef.current.values()) {
      window.clearTimeout(timer);
    }
    timersRef.current.clear();
    for (const id of ids) {
      drain(id);
    }
  }, [drain]);

  const flushAllAndWait = useCallback(async (): Promise<boolean> => {
    const waitForIdle = async () => {
      while (inFlightRef.current.size > 0) {
        await Promise.allSettled([...inFlightRef.current.values()]);
      }
    };
    flushAll();
    await waitForIdle();
    if (pendingRef.current.size > 0) {
      // A failed save keeps its patch queued; try once more, then report the failure.
      flushAll();
      await waitForIdle();
    }
    return pendingRef.current.size === 0;
  }, [flushAll]);

  const cancelAll = useCallback(() => {
    for (const timer of timersRef.current.values()) {
      window.clearTimeout(timer);
    }
    timersRef.current.clear();
    pendingRef.current.clear();
  }, []);

  const remove = useCallback(
    (id: number) => {
      cancel(id);
      setItems((previous) => previous.filter((item) => item.id !== id));
    },
    [cancel],
  );

  return { items, setItems, queue, flush, flushAll, flushAllAndWait, cancelAll, cancel, remove };
}

export type LoadStatus = "loading" | "ready" | "error";

type RefreshKind = "note" | "todos" | "code" | "attachments" | "commands";

const MAX_STICKY_SLOT = 20;

function currentWindowLabel(): string {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
}

export function stickyNoteIdFromLabel(label: string): number | null {
  const match = /^sticky-(\d+)(?:-(\d+))?$/.exec(label);
  if (!match) {
    return null;
  }
  const noteId = Number.parseInt(match[1], 10);
  if (noteId <= 0) {
    return null;
  }
  if (match[2] !== undefined) {
    const slot = Number.parseInt(match[2], 10);
    if (slot < 2 || slot > MAX_STICKY_SLOT) {
      return null;
    }
  }
  return noteId;
}

export function shouldRefreshWorkspace(
  windowLabel: string,
  ownStickyNoteId: number | null,
  payload: WorkspaceChangedEvent | null | undefined,
): boolean {
  if (!payload || payload.origin === windowLabel || !payload.kind) {
    return false;
  }
  if (ownStickyNoteId !== null) {
    return payload.noteId === ownStickyNoteId;
  }
  return payload.origin.startsWith("sticky-") || payload.origin === "quick-capture";
}

function reorderNoteScoped<T extends { id: number; noteId: number; sortOrder: number }>(
  items: T[],
  noteId: number,
  orderedIds: number[],
): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const ordered: T[] = [];
  orderedIds.forEach((id, index) => {
    const item = byId.get(id);
    if (item && item.noteId === noteId) {
      ordered.push({ ...item, sortOrder: index });
    }
  });
  const others = items.filter((item) => item.noteId !== noteId);
  return [...others, ...ordered];
}

interface WorkspaceContextValue {
  status: LoadStatus;
  loadError: string | null;
  reload: () => void;
  persistError: string | null;
  retryPending: () => void;
  dismissPersistError: () => void;
  flushAllPending: () => Promise<boolean>;
  cancelPendingWrites: () => void;
  refresh: () => Promise<void>;
  projects: Project[];
  notes: Note[];
  todos: Todo[];
  codeBlocks: CodeBlock[];
  attachments: Attachment[];
  commands: Command[];
  commandGroups: CommandGroup[];
  templates: NoteTemplate[];
  settings: Settings;
  availableShells: ShellKind[];
  updateSettings: (settings: Settings) => Promise<Settings>;
  createProject: (name: string, color: ColorName) => Promise<Project>;
  updateProject: (id: number, patch: ProjectPatch, immediate?: boolean) => void;
  flushProject: (id: number) => void;
  deleteProject: (id: number) => Promise<void>;
  reorderProjects: (orderedIds: number[]) => Promise<void>;
  createNote: (projectId: number) => Promise<Note>;
  updateNote: (id: number, patch: NotePatch, immediate?: boolean) => void;
  flushNote: (id: number) => void;
  deleteNote: (id: number) => Promise<void>;
  moveNote: (id: number, projectId: number) => Promise<Note>;
  reorderNotes: (projectId: number, orderedIds: number[]) => Promise<void>;
  createTodo: (noteId: number, title: string, bodyMarkdown: string) => Promise<Todo>;
  updateTodo: (id: number, patch: TodoPatch, immediate?: boolean) => void;
  flushTodo: (id: number) => void;
  deleteTodo: (id: number) => Promise<void>;
  reorderTodos: (noteId: number, orderedIds: number[]) => Promise<void>;
  createCodeBlock: (noteId: number, language: string, code: string) => Promise<CodeBlock>;
  updateCodeBlock: (id: number, patch: CodeBlockPatch, immediate?: boolean) => void;
  flushCodeBlock: (id: number) => void;
  deleteCodeBlock: (id: number) => Promise<void>;
  reorderCodeBlocks: (noteId: number, orderedIds: number[]) => Promise<void>;
  addAttachmentCopy: (noteId: number, sourcePath: string) => Promise<Attachment>;
  addAttachmentLink: (noteId: number, sourcePath: string) => Promise<Attachment>;
  deleteAttachment: (id: number) => Promise<void>;
  renameAttachment: (id: number, name: string) => Promise<Attachment>;
  updateAttachmentVisibility: (id: number, showOnSticky: boolean) => Promise<Attachment>;
  relinkAttachment: (id: number, sourcePath: string) => Promise<Attachment>;
  reorderAttachments: (noteId: number, orderedIds: number[]) => Promise<void>;
  createCommand: (noteId: number, input: CommandInput) => Promise<Command>;
  updateCommand: (id: number, patch: CommandPatch) => Promise<Command>;
  deleteCommand: (id: number) => Promise<void>;
  reorderCommands: (noteId: number, orderedIds: number[]) => Promise<void>;
  createCommandGroup: (noteId: number, title: string) => Promise<CommandGroup>;
  updateCommandGroup: (id: number, title: string) => Promise<CommandGroup>;
  deleteCommandGroup: (id: number) => Promise<void>;
  setCommandGroup: (commandId: number, groupId: number | null) => Promise<Command>;
  reorderGroupCommands: (groupId: number, orderedIds: number[]) => Promise<void>;
  createTemplate: (
    name: string,
    title: string,
    bodyHtml: string,
    todos: TemplateTodo[],
    codeBlocks: TemplateCodeBlock[],
  ) => Promise<NoteTemplate>;
  deleteTemplate: (id: number) => Promise<void>;
  createNoteFromTemplate: (projectId: number, templateId: number) => Promise<Note>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [persistError, setPersistError] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [commands, setCommands] = useState<Command[]>([]);
  const [commandGroups, setCommandGroups] = useState<CommandGroup[]>([]);
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [availableShells, setAvailableShells] = useState<ShellKind[]>(WINDOWS_SHELLS);

  const handleSaveError = useCallback((message: string) => {
    setPersistError(message);
  }, []);

  const projectsQueue = usePatchQueue<Project, ProjectPatch>(api.updateProject, handleSaveError);
  const notesQueue = usePatchQueue<Note, NotePatch>(
    api.updateNote,
    handleSaveError,
    applyNotePatch,
  );
  const todosQueue = usePatchQueue<Todo, TodoPatch>(api.updateTodo, handleSaveError);
  const codeBlocksQueue = usePatchQueue<CodeBlock, CodeBlockPatch>(
    api.updateCodeBlock,
    handleSaveError,
  );

  const { setItems: setProjects } = projectsQueue;
  const { setItems: setNotes } = notesQueue;
  const { setItems: setTodos } = todosQueue;
  const { setItems: setCodeBlocks } = codeBlocksQueue;

  const load = useCallback(async () => {
    setStatus("loading");
    setLoadError(null);
    try {
      const data = await api.bootstrap();
      setProjects(data.projects);
      setNotes(data.notes);
      setTodos(data.todos);
      setCodeBlocks(data.codeBlocks);
      setAttachments(data.attachments);
      setCommands(data.commands);
      setCommandGroups(data.commandGroups);
      setTemplates(data.templates);
      setSettings(data.settings);
      setAvailableShells(data.availableShells);
      setStatus("ready");
    } catch (error) {
      setLoadError(errorMessage(error));
      setStatus("error");
    }
  }, [setProjects, setNotes, setTodos, setCodeBlocks]);

  useEffect(() => {
    void load();
  }, [load]);

  const windowLabel = useMemo(currentWindowLabel, []);
  const ownStickyNoteId = useMemo(() => stickyNoteIdFromLabel(windowLabel), [windowLabel]);

  useEffect(() => {
    const pending = new Set<RefreshKind>();
    let timer: number | null = null;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    const applyRefresh = async () => {
      timer = null;
      if (pending.size === 0 || disposed) {
        return;
      }
      const kinds = new Set(pending);
      pending.clear();
      try {
        const data = await api.bootstrap();
        if (disposed) {
          return;
        }
        if (kinds.has("note")) {
          setNotes(data.notes);
        }
        if (kinds.has("todos")) {
          setTodos(data.todos);
        }
        if (kinds.has("code")) {
          setCodeBlocks(data.codeBlocks);
        }
        if (kinds.has("attachments")) {
          setAttachments(data.attachments);
        }
        if (kinds.has("commands")) {
          setCommands(data.commands);
          setCommandGroups(data.commandGroups);
        }
      } catch (error) {
        if (!disposed) {
          setPersistError(errorMessage(error));
        }
      }
    };

    const schedule = (kind: RefreshKind) => {
      pending.add(kind);
      if (timer === null) {
        timer = window.setTimeout(() => {
          void applyRefresh();
        }, 30);
      }
    };

    void listen<WorkspaceChangedEvent>("workspace-changed", (event) => {
      if (disposed) {
        return;
      }
      if (!shouldRefreshWorkspace(windowLabel, ownStickyNoteId, event.payload)) {
        return;
      }
      schedule(event.payload.kind);
    })
      .then((stop) => {
        if (disposed) {
          stop();
        } else {
          unlisten = stop;
        }
      })
      .catch(() => {
        // Live sync is a convenience; the window still works without it.
      });

    return () => {
      disposed = true;
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      if (unlisten) {
        unlisten();
      }
    };
  }, [windowLabel, ownStickyNoteId, setNotes, setTodos, setCodeBlocks]);

  const flushPending = useCallback(() => {
    projectsQueue.flushAll();
    notesQueue.flushAll();
    todosQueue.flushAll();
    codeBlocksQueue.flushAll();
  }, [projectsQueue.flushAll, notesQueue.flushAll, todosQueue.flushAll, codeBlocksQueue.flushAll]);

  useEffect(() => {
    const onBlur = () => flushPending();
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [flushPending]);

  const projects = projectsQueue.items;
  const notes = notesQueue.items;
  const todos = todosQueue.items;
  const codeBlocks = codeBlocksQueue.items;

  async function refreshSilently(): Promise<void> {
    try {
      const data = await api.bootstrap();
      setProjects(data.projects);
      setNotes(data.notes);
      setTodos(data.todos);
      setCodeBlocks(data.codeBlocks);
      setAttachments(data.attachments);
      setCommands(data.commands);
      setCommandGroups(data.commandGroups);
      setTemplates(data.templates);
      setSettings(data.settings);
      setAvailableShells(data.availableShells);
    } catch (error) {
      setPersistError(errorMessage(error));
    }
  }

  async function updateSettings(next: Settings): Promise<Settings> {
    const saved = await api.updateSettings(next);
    setSettings(saved);
    return saved;
  }

  async function createProject(name: string, color: ColorName): Promise<Project> {
    const created = await api.createProject(name, color);
    setProjects((previous) => [...previous, created]);
    return created;
  }

  function updateProject(id: number, patch: ProjectPatch, immediate = false): void {
    projectsQueue.queue(id, patch);
    if (immediate) {
      projectsQueue.flush(id);
    }
  }

  async function deleteProject(id: number): Promise<void> {
    const noteIds = new Set(notes.filter((note) => note.projectId === id).map((note) => note.id));
    const todoIds = todos.filter((todo) => noteIds.has(todo.noteId)).map((todo) => todo.id);
    const blockIds = codeBlocks
      .filter((block) => noteIds.has(block.noteId))
      .map((block) => block.id);
    projectsQueue.cancel(id);
    noteIds.forEach((noteId) => notesQueue.cancel(noteId));
    todoIds.forEach((todoId) => todosQueue.cancel(todoId));
    blockIds.forEach((blockId) => codeBlocksQueue.cancel(blockId));
    await api.deleteProject(id);
    projectsQueue.remove(id);
    noteIds.forEach((noteId) => notesQueue.remove(noteId));
    todoIds.forEach((todoId) => todosQueue.remove(todoId));
    blockIds.forEach((blockId) => codeBlocksQueue.remove(blockId));
    setAttachments((previous) => previous.filter((item) => !noteIds.has(item.noteId)));
    setCommands((previous) => previous.filter((item) => !noteIds.has(item.noteId)));
    setCommandGroups((previous) => previous.filter((item) => !noteIds.has(item.noteId)));
  }

  async function reorderProjects(orderedIds: number[]): Promise<void> {
    setProjects((previous) => {
      const byId = new Map(previous.map((project) => [project.id, project]));
      const ordered: Project[] = [];
      orderedIds.forEach((id, index) => {
        const project = byId.get(id);
        if (project) {
          ordered.push({ ...project, sortOrder: index });
        }
      });
      return ordered;
    });
    try {
      await api.reorderProjects(orderedIds);
    } catch (error) {
      setPersistError(errorMessage(error));
      await refreshSilently();
      throw error;
    }
  }

  async function createNote(projectId: number): Promise<Note> {
    const created = await api.createNote(projectId);
    setNotes((previous) => [...previous, created]);
    return created;
  }

  function updateNote(id: number, patch: NotePatch, immediate = false): void {
    notesQueue.queue(id, patch);
    if (immediate) {
      notesQueue.flush(id);
    }
  }

  async function deleteNote(id: number): Promise<void> {
    const todoIds = todos.filter((todo) => todo.noteId === id).map((todo) => todo.id);
    const blockIds = codeBlocks.filter((block) => block.noteId === id).map((block) => block.id);
    notesQueue.cancel(id);
    todoIds.forEach((todoId) => todosQueue.cancel(todoId));
    blockIds.forEach((blockId) => codeBlocksQueue.cancel(blockId));
    await api.deleteNote(id);
    notesQueue.remove(id);
    todoIds.forEach((todoId) => todosQueue.remove(todoId));
    blockIds.forEach((blockId) => codeBlocksQueue.remove(blockId));
    setAttachments((previous) => previous.filter((item) => item.noteId !== id));
    setCommands((previous) => previous.filter((item) => item.noteId !== id));
    setCommandGroups((previous) => previous.filter((item) => item.noteId !== id));
  }

  async function moveNote(id: number, projectId: number): Promise<Note> {
    const flushed = await notesQueue.flushAllAndWait();
    if (!flushed) {
      throw new Error("Could not save pending note changes before moving the note.");
    }
    const moved = await api.moveNote(id, projectId);
    setNotes((previous) =>
      previous.map((note) =>
        note.id === id ? { ...note, projectId: moved.projectId, sortOrder: moved.sortOrder } : note,
      ),
    );
    return moved;
  }

  async function reorderNotes(projectId: number, orderedIds: number[]): Promise<void> {
    setNotes((previous) => {
      const byId = new Map(previous.map((note) => [note.id, note]));
      const ordered: Note[] = [];
      orderedIds.forEach((id, index) => {
        const note = byId.get(id);
        if (note) {
          ordered.push({ ...note, sortOrder: index });
        }
      });
      const others = previous.filter((note) => note.projectId !== projectId);
      return [...others, ...ordered];
    });
    try {
      await api.reorderNotes(projectId, orderedIds);
    } catch (error) {
      setPersistError(errorMessage(error));
      await refreshSilently();
      throw error;
    }
  }

  async function createTodo(noteId: number, title: string, bodyMarkdown: string): Promise<Todo> {
    const created = await api.createTodo(noteId, title, bodyMarkdown);
    setTodos((previous) => [created, ...previous]);
    return created;
  }

  function updateTodo(id: number, patch: TodoPatch, immediate = false): void {
    todosQueue.queue(id, patch);
    if (immediate) {
      todosQueue.flush(id);
    }
  }

  async function deleteTodo(id: number): Promise<void> {
    todosQueue.cancel(id);
    await api.deleteTodo(id);
    todosQueue.remove(id);
  }

  async function reorderTodos(noteId: number, orderedIds: number[]): Promise<void> {
    setTodos((previous) => {
      const byId = new Map(previous.map((todo) => [todo.id, todo]));
      const ordered: Todo[] = [];
      orderedIds.forEach((id, index) => {
        const todo = byId.get(id);
        if (todo) {
          ordered.push({ ...todo, sortOrder: index });
        }
      });
      const others = previous.filter((todo) => todo.noteId !== noteId);
      return [...others, ...ordered];
    });
    try {
      await api.reorderTodos(noteId, orderedIds);
    } catch (error) {
      setPersistError(errorMessage(error));
      await refreshSilently();
      throw error;
    }
  }

  async function createCodeBlock(
    noteId: number,
    language: string,
    code: string,
  ): Promise<CodeBlock> {
    const created = await api.createCodeBlock(noteId, language, code);
    setCodeBlocks((previous) => [...previous, created]);
    return created;
  }

  function updateCodeBlock(id: number, patch: CodeBlockPatch, immediate = false): void {
    codeBlocksQueue.queue(id, patch);
    if (immediate) {
      codeBlocksQueue.flush(id);
    }
  }

  async function deleteCodeBlock(id: number): Promise<void> {
    codeBlocksQueue.cancel(id);
    await api.deleteCodeBlock(id);
    codeBlocksQueue.remove(id);
  }

  async function reorderCodeBlocks(noteId: number, orderedIds: number[]): Promise<void> {
    setCodeBlocks((previous) => reorderNoteScoped(previous, noteId, orderedIds));
    try {
      await api.reorderCodeBlocks(noteId, orderedIds);
    } catch (error) {
      setPersistError(errorMessage(error));
      await refreshSilently();
      throw error;
    }
  }

  async function addAttachmentCopy(noteId: number, sourcePath: string): Promise<Attachment> {
    const created = await api.addAttachmentCopy(noteId, sourcePath);
    setAttachments((previous) => [...previous, created]);
    return created;
  }

  async function addAttachmentLink(noteId: number, sourcePath: string): Promise<Attachment> {
    const created = await api.addAttachmentLink(noteId, sourcePath);
    setAttachments((previous) => [...previous, created]);
    return created;
  }

  async function deleteAttachment(id: number): Promise<void> {
    await api.deleteAttachment(id);
    setAttachments((previous) => previous.filter((item) => item.id !== id));
  }

  async function renameAttachment(id: number, name: string): Promise<Attachment> {
    const updated = await api.renameAttachment(id, name);
    setAttachments((previous) => previous.map((item) => (item.id === id ? updated : item)));
    return updated;
  }

  async function updateAttachmentVisibility(
    id: number,
    showOnSticky: boolean,
  ): Promise<Attachment> {
    const updated = await api.updateAttachmentVisibility(id, showOnSticky);
    setAttachments((previous) => previous.map((item) => (item.id === id ? updated : item)));
    return updated;
  }

  async function relinkAttachment(id: number, sourcePath: string): Promise<Attachment> {
    const updated = await api.relinkAttachment(id, sourcePath);
    setAttachments((previous) => previous.map((item) => (item.id === id ? updated : item)));
    return updated;
  }

  async function reorderAttachments(noteId: number, orderedIds: number[]): Promise<void> {
    setAttachments((previous) => reorderNoteScoped(previous, noteId, orderedIds));
    try {
      await api.reorderAttachments(noteId, orderedIds);
    } catch (error) {
      setPersistError(errorMessage(error));
      await refreshSilently();
      throw error;
    }
  }

  async function createCommand(noteId: number, input: CommandInput): Promise<Command> {
    const created = await api.createCommand(noteId, input);
    setCommands((previous) => [...previous, created]);
    return created;
  }

  async function updateCommand(id: number, patch: CommandPatch): Promise<Command> {
    const updated = await api.updateCommand(id, patch);
    setCommands((previous) => previous.map((item) => (item.id === id ? updated : item)));
    return updated;
  }

  async function deleteCommand(id: number): Promise<void> {
    await api.deleteCommand(id);
    setCommands((previous) => previous.filter((item) => item.id !== id));
  }

  async function reorderCommands(noteId: number, orderedIds: number[]): Promise<void> {
    setCommands((previous) => reorderNoteScoped(previous, noteId, orderedIds));
    try {
      await api.reorderCommands(noteId, orderedIds);
    } catch (error) {
      setPersistError(errorMessage(error));
      await refreshSilently();
      throw error;
    }
  }

  async function createCommandGroup(noteId: number, title: string): Promise<CommandGroup> {
    const created = await api.createCommandGroup(noteId, title);
    setCommandGroups((previous) => [...previous, created]);
    return created;
  }

  async function updateCommandGroup(id: number, title: string): Promise<CommandGroup> {
    const updated = await api.updateCommandGroup(id, title);
    setCommandGroups((previous) => previous.map((group) => (group.id === id ? updated : group)));
    return updated;
  }

  async function deleteCommandGroup(id: number): Promise<void> {
    await api.deleteCommandGroup(id);
    setCommandGroups((previous) => previous.filter((group) => group.id !== id));
    setCommands((previous) =>
      previous.map((command) =>
        command.groupId === id ? { ...command, groupId: null, groupOrder: 0 } : command,
      ),
    );
  }

  async function setCommandGroup(commandId: number, groupId: number | null): Promise<Command> {
    const updated = await api.setCommandGroup(commandId, groupId);
    setCommands((previous) =>
      previous.map((command) => (command.id === commandId ? updated : command)),
    );
    return updated;
  }

  async function reorderGroupCommands(groupId: number, orderedIds: number[]): Promise<void> {
    setCommands((previous) => {
      const orderById = new Map<number, number>();
      orderedIds.forEach((id, index) => {
        const command = previous.find((item) => item.id === id);
        if (command && command.groupId === groupId) {
          orderById.set(id, index);
        }
      });
      return previous.map((command) => {
        const groupOrder = orderById.get(command.id);
        return groupOrder === undefined ? command : { ...command, groupOrder };
      });
    });
    try {
      await api.reorderGroupCommands(groupId, orderedIds);
    } catch (error) {
      setPersistError(errorMessage(error));
      await refreshSilently();
      throw error;
    }
  }

  async function createTemplate(
    name: string,
    title: string,
    bodyHtml: string,
    todos: TemplateTodo[],
    codeBlocks: TemplateCodeBlock[],
  ): Promise<NoteTemplate> {
    const created = await api.createTemplate(name, title, bodyHtml, todos, codeBlocks);
    setTemplates((previous) => [...previous, created]);
    return created;
  }

  async function deleteTemplate(id: number): Promise<void> {
    await api.deleteTemplate(id);
    setTemplates((previous) => previous.filter((item) => item.id !== id));
  }

  async function createNoteFromTemplate(projectId: number, templateId: number): Promise<Note> {
    await flushAllPending();
    const created = await api.createNoteFromTemplate(projectId, templateId);
    await refreshSilently();
    return created;
  }

  function retryPending(): void {
    setPersistError(null);
    flushPending();
  }

  async function flushAllPending(): Promise<boolean> {
    const results = await Promise.all([
      projectsQueue.flushAllAndWait(),
      notesQueue.flushAllAndWait(),
      todosQueue.flushAllAndWait(),
      codeBlocksQueue.flushAllAndWait(),
    ]);
    return results.every(Boolean);
  }

  function cancelPendingWrites(): void {
    projectsQueue.cancelAll();
    notesQueue.cancelAll();
    todosQueue.cancelAll();
    codeBlocksQueue.cancelAll();
  }

  async function refresh(): Promise<void> {
    setPersistError(null);
    try {
      const data = await api.bootstrap();
      setProjects(data.projects);
      setNotes(data.notes);
      setTodos(data.todos);
      setCodeBlocks(data.codeBlocks);
      setAttachments(data.attachments);
      setCommands(data.commands);
      setCommandGroups(data.commandGroups);
      setTemplates(data.templates);
      setSettings(data.settings);
      setAvailableShells(data.availableShells);
    } catch (error) {
      setPersistError(errorMessage(error));
      throw error;
    }
  }

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      status,
      loadError,
      reload: () => {
        void load();
      },
      persistError,
      retryPending,
      dismissPersistError: () => setPersistError(null),
      flushAllPending,
      cancelPendingWrites,
      refresh,
      projects,
      notes,
      todos,
      codeBlocks,
      attachments,
      commands,
      commandGroups,
      templates,
      settings,
      availableShells,
      updateSettings,
      createProject,
      updateProject,
      flushProject: projectsQueue.flush,
      deleteProject,
      reorderProjects,
      createNote,
      updateNote,
      flushNote: notesQueue.flush,
      deleteNote,
      moveNote,
      reorderNotes,
      createTodo,
      updateTodo,
      flushTodo: todosQueue.flush,
      deleteTodo,
      reorderTodos,
      createCodeBlock,
      updateCodeBlock,
      flushCodeBlock: codeBlocksQueue.flush,
      deleteCodeBlock,
      reorderCodeBlocks,
      addAttachmentCopy,
      addAttachmentLink,
      deleteAttachment,
      renameAttachment,
      updateAttachmentVisibility,
      relinkAttachment,
      reorderAttachments,
      createCommand,
      updateCommand,
      deleteCommand,
      reorderCommands,
      createCommandGroup,
      updateCommandGroup,
      deleteCommandGroup,
      setCommandGroup,
      reorderGroupCommands,
      createTemplate,
      deleteTemplate,
      createNoteFromTemplate,
    }),
    // Queue callbacks are stable; CRUD functions intentionally close over current state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      status,
      loadError,
      persistError,
      projects,
      notes,
      todos,
      codeBlocks,
      attachments,
      commands,
      commandGroups,
      templates,
      settings,
      availableShells,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error("useWorkspace must be used inside WorkspaceProvider.");
  }
  return context;
}
