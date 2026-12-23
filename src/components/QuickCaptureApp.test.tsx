import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "../lib/api";
import { useWorkspace } from "../state/workspace";
import QuickCaptureApp from "./QuickCaptureApp";

vi.mock("../state/workspace", () => ({
  useWorkspace: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  quickCaptureReady: vi.fn(() => Promise.resolve()),
  hideQuickCapture: vi.fn(() => Promise.resolve()),
  openMainWindow: vi.fn(() => Promise.resolve()),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

const workspaceMock = vi.mocked(useWorkspace);
const readyMock = vi.mocked(api.quickCaptureReady);
const hideMock = vi.mocked(api.hideQuickCapture);
const openMainMock = vi.mocked(api.openMainWindow);

interface Capture {
  createNote: ReturnType<typeof vi.fn>;
  updateNote: ReturnType<typeof vi.fn>;
  flushNote: ReturnType<typeof vi.fn>;
  createTodo: ReturnType<typeof vi.fn>;
  flushAllPending: ReturnType<typeof vi.fn>;
}

function setupWorkspace(
  projects: { id: number; name: string }[] = [{ id: 3, name: "Deployment" }],
) {
  const capture: Capture = {
    createNote: vi.fn().mockResolvedValue({ id: 51 }),
    updateNote: vi.fn(),
    flushNote: vi.fn(),
    createTodo: vi.fn().mockResolvedValue({ id: 9 }),
    flushAllPending: vi.fn().mockResolvedValue(true),
  };
  workspaceMock.mockReturnValue({
    status: "ready",
    loadError: null,
    reload: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    projects,
    ...capture,
  } as unknown as ReturnType<typeof useWorkspace>);
  return capture;
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe("QuickCaptureApp", () => {
  it("saves a note with an optional first todo and hides the window", async () => {
    const user = userEvent.setup();
    const capture = setupWorkspace();
    render(<QuickCaptureApp />);

    const titleInput = await screen.findByLabelText("Note title");
    await waitFor(() => expect(titleInput).toHaveFocus());

    await user.type(titleInput, "Fix login redirect");
    await user.type(screen.getByLabelText("First todo (optional)"), "Add regression test");
    await user.click(screen.getByRole("button", { name: "Save note" }));

    await waitFor(() => expect(hideMock).toHaveBeenCalledTimes(1));
    expect(capture.createNote).toHaveBeenCalledWith(3);
    expect(capture.updateNote).toHaveBeenCalledWith(51, { title: "Fix login redirect" }, true);
    expect(capture.flushNote).toHaveBeenCalledWith(51);
    expect(capture.createTodo).toHaveBeenCalledWith(51, "Add regression test", "");
    expect(capture.flushAllPending).toHaveBeenCalled();
    expect(titleInput).toHaveValue("");
  });

  it("falls back to Untitled note and skips the todo when fields are blank", async () => {
    const user = userEvent.setup();
    const capture = setupWorkspace();
    render(<QuickCaptureApp />);

    await screen.findByLabelText("Note title");
    await user.click(screen.getByRole("button", { name: "Save note" }));

    await waitFor(() => expect(hideMock).toHaveBeenCalledTimes(1));
    expect(capture.updateNote).toHaveBeenCalledWith(51, { title: "Untitled note" }, true);
    expect(capture.createTodo).not.toHaveBeenCalled();
  });

  it("closes on Escape without saving", async () => {
    setupWorkspace();
    render(<QuickCaptureApp />);

    await screen.findByLabelText("Note title");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(hideMock).toHaveBeenCalledTimes(1));
  });

  it("opens the main window when no project exists yet", async () => {
    const user = userEvent.setup();
    setupWorkspace([]);
    render(<QuickCaptureApp />);

    expect(await screen.findByText("No projects yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open StickyDev" }));
    await waitFor(() => expect(hideMock).toHaveBeenCalledTimes(1));
    expect(openMainMock).toHaveBeenCalledTimes(1);
  });

  it("asks the backend when the window is ready to be shown", async () => {
    setupWorkspace();
    render(<QuickCaptureApp />);
    await screen.findByLabelText("Note title");
    expect(readyMock).toHaveBeenCalledTimes(1);
  });
});
