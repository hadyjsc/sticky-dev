import { describe, expect, it } from "vitest";

import type { Note, WorkspaceChangedEvent } from "../types";
import { applyNotePatch, shouldRefreshWorkspace, stickyNoteIdFromLabel } from "./workspace";

function change(
  origin: string,
  kind: WorkspaceChangedEvent["kind"],
  noteId: number | null,
): WorkspaceChangedEvent {
  return { origin, kind, noteId };
}

describe("stickyNoteIdFromLabel", () => {
  it("parses the first sticky window and extra floating slots", () => {
    expect(stickyNoteIdFromLabel("sticky-42")).toBe(42);
    expect(stickyNoteIdFromLabel("sticky-42-2")).toBe(42);
    expect(stickyNoteIdFromLabel("sticky-42-20")).toBe(42);
  });

  it("rejects non-sticky labels and out-of-range slot suffixes", () => {
    expect(stickyNoteIdFromLabel("main")).toBeNull();
    expect(stickyNoteIdFromLabel("quick-capture")).toBeNull();
    expect(stickyNoteIdFromLabel("sticky-0")).toBeNull();
    expect(stickyNoteIdFromLabel("sticky-0-2")).toBeNull();
    expect(stickyNoteIdFromLabel("sticky-42-1")).toBeNull();
    expect(stickyNoteIdFromLabel("sticky-42-21")).toBeNull();
    expect(stickyNoteIdFromLabel("sticky-42-0")).toBeNull();
    expect(stickyNoteIdFromLabel("sticky-abc")).toBeNull();
    expect(stickyNoteIdFromLabel("sticky-42-extra")).toBeNull();
  });
});

describe("shouldRefreshWorkspace", () => {
  it("refreshes an existing sticky window for live changes to its own note", () => {
    expect(shouldRefreshWorkspace("sticky-1", 1, change("main", "note", 1))).toBe(true);
    expect(shouldRefreshWorkspace("sticky-1", 1, change("main", "todos", 1))).toBe(true);
    expect(shouldRefreshWorkspace("sticky-1", 1, change("main", "note", 2))).toBe(false);
    expect(shouldRefreshWorkspace("sticky-1", 1, change("sticky-1", "note", 1))).toBe(false);
  });

  it("refreshes the main window only for changes coming from other windows", () => {
    expect(shouldRefreshWorkspace("main", null, change("sticky-1", "todos", 1))).toBe(true);
    expect(shouldRefreshWorkspace("main", null, change("quick-capture", "note", 1))).toBe(true);
    expect(shouldRefreshWorkspace("main", null, change("main", "note", 1))).toBe(false);
  });
});

describe("applyNotePatch", () => {
  const note: Note = {
    id: 1,
    projectId: 2,
    title: "Auth",
    color: "amber",
    pinned: false,
    sortOrder: 0,
    trustedForCommands: false,
    archivedAt: null,
    bodyHtml: "",
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    deletedAt: null,
  };

  it("maps archive patches to archivedAt so archived notes leave the active lists", () => {
    const archived = applyNotePatch(note, { archived: true });
    expect(archived.archivedAt).toEqual(expect.any(String));
    expect(archived).not.toHaveProperty("archived");
    expect(applyNotePatch(archived, { archived: false }).archivedAt).toBeNull();
    expect(applyNotePatch(note, { pinned: true })).toEqual({ ...note, pinned: true });
  });
});
