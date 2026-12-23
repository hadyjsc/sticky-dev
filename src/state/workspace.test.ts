import { describe, expect, it } from "vitest";

import type { Note } from "../types";
import { applyNotePatch, stickyNoteIdFromLabel } from "./workspace";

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
