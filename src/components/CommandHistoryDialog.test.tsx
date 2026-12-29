import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "../lib/api";
import { formatDateTime } from "../lib/format";
import type { CommandRun, Note } from "../types";
import { CommandHistoryDialog } from "./CommandHistoryDialog";

vi.mock("../lib/api", () => ({
  listCommandRuns: vi.fn(),
}));

const listMock = vi.mocked(api.listCommandRuns);

const note: Note = {
  id: 7,
  projectId: 1,
  title: "Deploy checklist",
  color: "amber",
  pinned: false,
  sortOrder: 0,
  trustedForCommands: false,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  deletedAt: null,
  archivedAt: null,
  bodyHtml: "",
};

function makeRun(overrides: Partial<CommandRun> = {}): CommandRun {
  return {
    id: 1,
    noteId: 7,
    commandId: 3,
    title: "Deploy API",
    kind: "shell",
    shell: "wsl",
    wslDistro: "Ubuntu",
    cwd: "/srv/app",
    commandText: "docker compose up",
    appPath: "",
    envVars: [{ key: "API_URL", value: "https://staging.local" }],
    runMode: "tab",
    status: "completed",
    startedAt: "2026-12-14T09:30:00.000Z",
    endedAt: "2026-12-14T09:31:00.000Z",
    exitCode: 0,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("CommandHistoryDialog", () => {
  it("loads per-note runs with shell, folder, mode, timestamps, env vars, and exit codes", async () => {
    let resolve!: (runs: CommandRun[]) => void;
    listMock.mockReturnValue(
      new Promise<CommandRun[]>((done) => {
        resolve = done;
      }),
    );
    const runs = [
      makeRun(),
      makeRun({
        id: 2,
        commandId: null,
        title: "",
        shell: "cmd",
        wslDistro: "",
        cwd: "C:\\dev\\app",
        commandText: "npm test",
        envVars: [],
        status: "failed",
        exitCode: 2,
      }),
      makeRun({
        id: 3,
        title: "Open logs",
        shell: "powershell",
        wslDistro: "",
        cwd: "C:\\logs",
        commandText: "Get-Content app.log -Wait",
        envVars: [],
        runMode: "new-window",
        status: "launched",
        endedAt: null,
        exitCode: null,
      }),
    ];

    render(<CommandHistoryDialog open note={note} onClose={vi.fn()} />);
    expect(screen.getByText("Loading command history…")).toBeInTheDocument();
    expect(listMock).toHaveBeenCalledWith(7);

    await act(async () => {
      resolve(runs);
    });

    expect(await screen.findByText("Deploy API")).toBeInTheDocument();
    expect(
      screen.getByText(
        "3 runs recorded, newest first. New window and application runs do not report an exit code.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("WSL · Ubuntu")).toBeInTheDocument();
    expect(screen.getByText("/srv/app")).toBeInTheDocument();
    expect(screen.getAllByText("Terminal tab")).toHaveLength(2);
    expect(screen.getByText("New window")).toBeInTheDocument();
    expect(screen.getAllByText(`Started ${formatDateTime(runs[0].startedAt)}`)).toHaveLength(3);
    expect(screen.getAllByText(`Ended ${formatDateTime(runs[0].endedAt as string)}`)).toHaveLength(
      2,
    );
    expect(screen.getByText("Exit code 0")).toBeInTheDocument();
    expect(screen.getByText("Exit code 2")).toBeInTheDocument();
    expect(screen.getByText("Exit code unavailable in new windows")).toBeInTheDocument();
    expect(screen.getAllByText("npm test")).toHaveLength(2);
    expect(screen.getByText("API_URL")).toBeInTheDocument();
    expect(screen.getByText("https://staging.local")).toBeInTheDocument();
    expect(screen.queryAllByText("Environment")).toHaveLength(1);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("shows an empty state and an error with retry", async () => {
    const user = userEvent.setup();
    listMock.mockRejectedValueOnce(new Error("Database is locked.")).mockResolvedValueOnce([]);

    render(<CommandHistoryDialog open note={note} onClose={vi.fn()} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Database is locked.");

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("No runs recorded yet")).toBeInTheDocument();
  });

  it("shows application runs with their path and unavailable exit code", async () => {
    listMock.mockResolvedValue([
      makeRun({
        id: 4,
        title: "",
        kind: "app",
        shell: "",
        wslDistro: "",
        cwd: "",
        commandText: "C:\\Apps\\Code.exe",
        appPath: "C:\\Apps\\Code.exe",
        envVars: [],
        runMode: "app",
        status: "launched",
        endedAt: null,
        exitCode: null,
      }),
    ]);

    render(<CommandHistoryDialog open note={note} onClose={vi.fn()} />);

    expect(await screen.findByText("Code")).toBeInTheDocument();
    expect(screen.getByText("app")).toBeInTheDocument();
    expect(screen.getAllByText("Application").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Launched")).toBeInTheDocument();
    expect(screen.getByText("C:\\Apps\\Code.exe")).toBeInTheDocument();
    expect(screen.getByText("Opened outside StickyDev")).toBeInTheDocument();
    expect(screen.getByText("Exit code unavailable for applications")).toBeInTheDocument();
    expect(
      screen.getByText(
        "1 run recorded, newest first. New window and application runs do not report an exit code.",
      ),
    ).toBeInTheDocument();
  });
});
