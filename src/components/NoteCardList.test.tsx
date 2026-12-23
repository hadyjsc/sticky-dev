import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useWorkspace } from "../state/workspace";
import type { Note, Project } from "../types";
import { NoteCardList } from "./NoteCardList";

vi.mock("../state/workspace", () => ({
  useWorkspace: vi.fn(),
  sortNotesForDisplay: (notes: Note[]) => notes,
}));

vi.mock("./TemplateDialogs", () => ({
  TemplatePickerDialog: () => null,
}));

const workspaceMock = vi.mocked(useWorkspace);
const updateNote = vi.fn();

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 1,
    projectId: 1,
    title: "Alpha",
    color: "amber",
    pinned: false,
    sortOrder: 0,
    trustedForCommands: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    deletedAt: null,
    archivedAt: null,
    bodyHtml: "",
    ...overrides,
  };
}

const project: Project = {
  id: 1,
  name: "Deployment",
  color: "amber",
  sortOrder: 0,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  deletedAt: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  workspaceMock.mockReturnValue({
    notes: [
      makeNote({ id: 1, title: "Alpha", pinned: false }),
      makeNote({ id: 2, title: "Beta", pinned: true }),
    ],
    todos: [],
    codeBlocks: [],
    attachments: [],
    commands: [],
    updateNote,
    reorderNotes: vi.fn().mockResolvedValue(undefined),
  } as unknown as ReturnType<typeof useWorkspace>);
});

describe("NoteCardList pin icon", () => {
  it("shows unfilled and filled pin icons matching before and after pin state", async () => {
    const user = userEvent.setup();
    render(
      <NoteCardList
        project={project}
        selectedNoteId={null}
        creatingNote={false}
        onSelectNote={vi.fn()}
        onCreateNote={vi.fn()}
        onNoteCreated={vi.fn()}
      />,
    );

    const pinAlpha = screen.getByRole("button", { name: "Pin Alpha" });
    const unpinBeta = screen.getByRole("button", { name: "Unpin Beta" });
    expect(pinAlpha.querySelector("span")?.getAttribute("style")).toContain('"FILL" 0');
    expect(unpinBeta.querySelector("span")?.getAttribute("style")).toContain('"FILL" 1');

    await user.click(pinAlpha);
    expect(updateNote).toHaveBeenCalledWith(1, { pinned: true }, true);
  });
});
