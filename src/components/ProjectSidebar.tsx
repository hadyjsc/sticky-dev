import { useEffect, useRef, useState, type FormEvent } from "react";

import { useReorder } from "../hooks/useReorder";
import { DOT_BG } from "../lib/colors";
import { errorMessage } from "../lib/errors";
import { handleMenuKeyDown } from "../lib/menuKeyboard";
import { showNotice } from "../lib/notice";
import { SHORTCUTS } from "../lib/shortcuts";
import { useWorkspace } from "../state/workspace";
import type { ColorName, Project } from "../types";
import { ColorPicker } from "./ColorPicker";
import { ConfirmDialog } from "./ConfirmDialog";
import { Kbd } from "./Kbd";

interface ProjectSidebarProps {
  selectedProjectId: number | null;
  onSelectProject: (id: number) => void;
  newProjectSignal: number;
}

export function ProjectSidebar({
  selectedProjectId,
  onSelectProject,
  newProjectSignal,
}: ProjectSidebarProps) {
  const {
    projects,
    notes,
    createProject,
    updateProject,
    flushProject,
    deleteProject,
    reorderProjects,
  } = useWorkspace();

  const [query, setQuery] = useState("");
  const [menuId, setMenuId] = useState<number | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [newFormOpen, setNewFormOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<ColorName>("amber");
  const [newError, setNewError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const newNameRef = useRef<HTMLInputElement>(null);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState<ColorName>("amber");
  const [editError, setEditError] = useState<string | null>(null);
  const editNameRef = useRef<HTMLInputElement>(null);

  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (newProjectSignal > 0) {
      setEditingId(null);
      setMenuId(null);
      setNewFormOpen(true);
    }
  }, [newProjectSignal]);

  useEffect(() => {
    if (newFormOpen) {
      newNameRef.current?.focus();
    }
  }, [newFormOpen]);

  useEffect(() => {
    if (editingId !== null) {
      editNameRef.current?.focus();
      editNameRef.current?.select();
    }
  }, [editingId]);

  useEffect(() => {
    if (menuId === null) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const menu = document.querySelector<HTMLElement>('[data-project-menu] [role="menu"]');
      menu?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    });
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest("[data-project-menu]")) {
        return;
      }
      setMenuId(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuId(null);
        menuTriggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuId]);

  const noteCounts = new Map<number, number>();
  for (const note of notes) {
    if (note.archivedAt !== null) {
      continue;
    }
    noteCounts.set(note.projectId, (noteCounts.get(note.projectId) ?? 0) + 1);
  }

  const normalizedQuery = query.trim().toLowerCase();
  const filteredProjects = normalizedQuery
    ? projects.filter((project) => project.name.toLowerCase().includes(normalizedQuery))
    : projects;
  const canReorder = normalizedQuery.length === 0;
  const reorder = useReorder({
    items: filteredProjects,
    nameOf: (project) => project.name,
    noun: "project",
    apply: (ids) => reorderProjects(ids),
    handleClassName:
      "inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded-sm text-on-surface-variant transition-colors duration-100 ease-out hover:bg-surface-container-high hover:text-on-surface active:cursor-grabbing",
  });

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newName.trim();
    if (!name) {
      setNewError("Enter a project name.");
      newNameRef.current?.focus();
      return;
    }
    setCreating(true);
    setNewError(null);
    try {
      const created = await createProject(name, newColor);
      setNewName("");
      setNewColor("amber");
      setNewFormOpen(false);
      setQuery("");
      onSelectProject(created.id);
    } catch (error) {
      setNewError(errorMessage(error));
    } finally {
      setCreating(false);
    }
  }

  function startEdit(project: Project) {
    setMenuId(null);
    setNewFormOpen(false);
    setEditingId(project.id);
    setEditName(project.name);
    setEditColor(project.color);
    setEditError(null);
  }

  function handleEditSubmit(event: FormEvent<HTMLFormElement>, projectId: number) {
    event.preventDefault();
    const name = editName.trim();
    if (!name) {
      setEditError("Enter a project name.");
      editNameRef.current?.focus();
      return;
    }
    updateProject(projectId, { name, color: editColor }, true);
    flushProject(projectId);
    setEditingId(null);
    setEditError(null);
  }

  async function confirmDelete() {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteProject(deleteTarget.id);
      setDeleteTarget(null);
      showNotice("Project moved to Recently deleted.");
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <aside
      aria-label="Projects sidebar"
      className="flex w-[220px] shrink-0 flex-col border-r border-outline-variant bg-surface-container-low"
    >
      <div className="flex flex-col gap-sm p-md">
        <div>
          <label htmlFor="project-search" className="sr-only">
            Search projects
          </label>
          <div className="relative">
            <span
              className="material-symbols-outlined pointer-events-none absolute top-1/2 left-sm -translate-y-1/2 text-[18px] text-on-surface-variant"
              aria-hidden="true"
            >
              search
            </span>
            <input
              id="project-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search projects..."
              autoComplete="off"
              className="field pl-8"
            />
          </div>
        </div>
        <div className="flex items-center justify-between pt-xs">
          <h2 className="text-label-sm tracking-[0.08em] text-on-surface-variant uppercase">
            Projects
          </h2>
          <span
            className="font-mono text-mono-sm text-on-surface-variant tabular-nums"
            aria-label={`${filteredProjects.length} ${
              filteredProjects.length === 1 ? "project" : "projects"
            } shown`}
          >
            {filteredProjects.length}
          </span>
        </div>
      </div>

      <nav aria-label="Projects" className="min-h-0 flex-1 overflow-y-auto px-sm">
        {filteredProjects.length === 0 ? (
          <div className="flex flex-col items-start gap-sm px-sm py-md text-body-sm text-on-surface-variant">
            {projects.length === 0 ? (
              <p>No projects yet. Create one below to start organizing notes.</p>
            ) : (
              <>
                <p>No projects match &ldquo;{query.trim()}&rdquo;.</p>
                <button
                  type="button"
                  className="btn btn-ghost px-0 py-0 text-primary"
                  onClick={() => setQuery("")}
                >
                  Clear search
                </button>
              </>
            )}
          </div>
        ) : (
          <ul className="flex flex-col gap-0.5 pb-sm">
            {filteredProjects.map((project) => {
              if (editingId === project.id) {
                return (
                  <li key={project.id} className="my-xs">
                    <form
                      aria-label={`Edit ${project.name}`}
                      onSubmit={(event) => handleEditSubmit(event, project.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.stopPropagation();
                          setEditingId(null);
                          setEditError(null);
                        }
                      }}
                      className="flex flex-col gap-sm rounded-md border border-primary bg-surface-container p-sm"
                    >
                      <div className="flex flex-col gap-1">
                        <label
                          htmlFor={`edit-project-name-${project.id}`}
                          className="text-label-sm text-on-surface-variant"
                        >
                          Project name
                        </label>
                        <input
                          id={`edit-project-name-${project.id}`}
                          ref={editNameRef}
                          value={editName}
                          onChange={(event) => setEditName(event.target.value)}
                          maxLength={80}
                          autoComplete="off"
                          className="field"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-sm">
                        <span className="text-label-sm text-on-surface-variant">Color</span>
                        <ColorPicker
                          value={editColor}
                          onChange={setEditColor}
                          groupLabel={`Color for ${project.name}`}
                          offsetClass="ring-offset-surface-container"
                        />
                      </div>
                      {editError ? (
                        <p role="alert" className="text-body-sm text-error">
                          {editError}
                        </p>
                      ) : null}
                      <div className="flex justify-end gap-xs">
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => {
                            setEditingId(null);
                            setEditError(null);
                          }}
                        >
                          Cancel
                        </button>
                        <button type="submit" className="btn btn-primary">
                          Save
                        </button>
                      </div>
                    </form>
                  </li>
                );
              }

              const active = project.id === selectedProjectId;
              const menuOpen = menuId === project.id;
              const dragging = canReorder && reorder.isDragging(project);
              const dropTarget = canReorder && reorder.isDropTarget(project);
              return (
                <li
                  key={project.id}
                  className="group relative"
                  data-project-menu
                  {...(canReorder ? reorder.dropProps(project) : {})}
                >
                  <div
                    className={`flex items-center rounded-[6px] transition-colors duration-100 ease-out ${
                      active
                        ? "bg-primary-container text-on-primary-container"
                        : "text-on-surface hover:bg-surface-container-high"
                    } ${dragging ? "opacity-60" : ""} ${
                      dropTarget
                        ? "ring-2 ring-primary ring-offset-2 ring-offset-surface-container-low"
                        : ""
                    }`}
                  >
                    {canReorder ? (
                      <button {...reorder.dragHandleProps(project)}>
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                          drag_indicator
                        </span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-current={active ? "true" : undefined}
                      onClick={() => onSelectProject(project.id)}
                      className="flex min-w-0 flex-1 items-center justify-between gap-sm rounded-[6px] py-sm pr-xs pl-sm text-left"
                    >
                      <span className="flex min-w-0 items-center gap-sm">
                        <span
                          aria-hidden="true"
                          className={`h-2 w-2 shrink-0 rounded-full ${DOT_BG[project.color]}`}
                        />
                        <span className="truncate text-label-lg">{project.name}</span>
                      </span>
                      <span
                        className={`font-mono text-mono-sm tabular-nums ${
                          active ? "text-on-primary-container" : "text-on-surface-variant"
                        }`}
                      >
                        {noteCounts.get(project.id) ?? 0}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Project actions for ${project.name}`}
                      aria-haspopup="menu"
                      aria-expanded={menuOpen}
                      onClick={(event) => {
                        menuTriggerRef.current = event.currentTarget;
                        setMenuId(menuOpen ? null : project.id);
                      }}
                      className={`mr-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm transition-colors duration-100 ease-out ${
                        active
                          ? "text-on-primary-container hover:bg-on-primary-container/15"
                          : "text-on-surface-variant hover:bg-surface-container-highest hover:text-on-surface"
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        more_vert
                      </span>
                    </button>
                  </div>
                  {menuOpen ? (
                    <div
                      role="menu"
                      aria-label={`Actions for ${project.name}`}
                      onKeyDown={(event) =>
                        handleMenuKeyDown(event, (restoreFocus) => {
                          setMenuId(null);
                          if (restoreFocus) {
                            menuTriggerRef.current?.focus();
                          }
                        })
                      }
                      className="absolute top-full right-1 z-30 mt-1 flex w-36 flex-col rounded-md border border-outline-variant bg-surface-container-high p-xs shadow-md"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => startEdit(project)}
                        className="flex w-full items-center gap-sm rounded-sm px-sm py-xs text-left text-label-md text-on-surface transition-colors duration-100 ease-out hover:bg-surface-container-highest"
                      >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                          edit
                        </span>
                        Edit project
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuId(null);
                          setDeleteError(null);
                          setDeleteTarget(project);
                        }}
                        className="flex w-full items-center gap-sm rounded-sm px-sm py-xs text-left text-label-md text-error transition-colors duration-100 ease-out hover:bg-error-container hover:text-on-error-container"
                      >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                          delete
                        </span>
                        Delete project
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      <footer className="border-t border-outline-variant p-sm">
        {newFormOpen ? (
          <form
            aria-label="Create project"
            onSubmit={handleCreate}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setNewFormOpen(false);
                setNewError(null);
              }
            }}
            className="flex flex-col gap-sm rounded-md border border-outline-variant bg-surface-container p-sm"
          >
            <div className="flex flex-col gap-1">
              <label htmlFor="new-project-name" className="text-label-sm text-on-surface-variant">
                Project name
              </label>
              <input
                id="new-project-name"
                ref={newNameRef}
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                maxLength={80}
                autoComplete="off"
                placeholder="Enter a project name"
                className="field"
              />
            </div>
            <div className="flex items-center justify-between gap-sm">
              <span className="text-label-sm text-on-surface-variant">Color</span>
              <ColorPicker
                value={newColor}
                onChange={setNewColor}
                groupLabel="New project color"
                offsetClass="ring-offset-surface-container"
              />
            </div>
            {newError ? (
              <p role="alert" className="text-body-sm text-error">
                {newError}
              </p>
            ) : null}
            <div className="flex justify-end gap-xs">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setNewFormOpen(false);
                  setNewError(null);
                }}
                disabled={creating}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={creating}>
                {creating ? "Creating…" : "Create"}
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            className="btn btn-secondary w-full justify-between px-sm"
            onClick={() => {
              setEditingId(null);
              setMenuId(null);
              setNewFormOpen(true);
            }}
            aria-keyshortcuts="Control+Shift+P Meta+Shift+P"
          >
            <span className="flex items-center gap-xs">
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                add
              </span>
              New project
            </span>
            <Kbd>{SHORTCUTS.newProject}</Kbd>
          </button>
        )}
      </footer>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this project?"
        description={
          deleteTarget
            ? `"${deleteTarget.name}" and its notes, todos, code snippets, attachments, and commands move to Recently deleted. You can restore them from there or delete them permanently later. Running command tabs are stopped.`
            : ""
        }
        confirmLabel="Delete project"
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
    </aside>
  );
}
