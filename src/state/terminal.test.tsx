import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "../lib/api";
import type { Command } from "../types";
import { TerminalProvider, useTerminal } from "./terminal";
import { useWorkspace } from "./workspace";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => undefined),
}));

vi.mock("../lib/api", () => ({
  startTerminal: vi.fn(),
  stopTerminal: vi.fn(),
  stopAllTerminals: vi.fn(),
}));

vi.mock("./workspace", () => ({
  useWorkspace: vi.fn(),
}));

const workspaceMock = vi.mocked(useWorkspace);

function makeCommand(overrides: Partial<Command> = {}): Command {
  return {
    id: 1,
    noteId: 1,
    title: "Server",
    kind: "shell",
    shell: "powershell",
    wslDistro: "",
    cwd: "C:\\work",
    commandText: "npm run dev",
    appPath: "",
    appIcon: "",
    envVars: [],
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    showOnSticky: true,
    groupId: null,
    groupOrder: 0,
    ...overrides,
  };
}

function deferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = () => res();
    reject = rej;
  });
  return { promise, resolve, reject };
}

function Probe() {
  const { tabs, runCommandInTab, closeTab } = useTerminal();
  const [error, setError] = useState("");
  const command = makeCommand();
  return (
    <div>
      <button type="button" onClick={() => void runCommandInTab(command)}>
        Run
      </button>
      <button
        type="button"
        onClick={() => {
          const first = tabs[0];
          if (!first) {
            return;
          }
          void closeTab(first.id).catch((reason: unknown) => {
            setError(reason instanceof Error ? reason.message : String(reason));
          });
        }}
      >
        Close
      </button>
      <span data-testid="tabs">{tabs.map((tab) => tab.label).join(",")}</span>
      <span role="alert">{error}</span>
    </div>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  workspaceMock.mockReturnValue({
    commands: [makeCommand()],
  } as unknown as ReturnType<typeof useWorkspace>);
  vi.mocked(api.startTerminal).mockResolvedValue();
  vi.mocked(api.stopTerminal).mockResolvedValue();
  vi.mocked(api.stopAllTerminals).mockResolvedValue();
});

describe("TerminalProvider closeTab", () => {
  it("stops the terminal before removing the tab", async () => {
    const user = userEvent.setup();
    const stopping = deferred();
    vi.mocked(api.stopTerminal).mockReturnValue(stopping.promise);

    render(
      <TerminalProvider>
        <Probe />
      </TerminalProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(screen.getByTestId("tabs")).toHaveTextContent("Server"));

    const sessionId = (vi.mocked(api.startTerminal).mock.calls[0] ?? [])[0];
    expect(typeof sessionId).toBe("string");

    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(api.stopTerminal).toHaveBeenCalledWith(sessionId));
    expect(screen.getByTestId("tabs")).toHaveTextContent("Server");

    await act(async () => {
      stopping.resolve();
    });

    await waitFor(() => expect(screen.getByTestId("tabs")).toHaveTextContent(""));
  });

  it("keeps the tab open when stopping the process fails", async () => {
    const user = userEvent.setup();
    vi.mocked(api.stopTerminal).mockRejectedValue(new Error("Could not stop process."));

    render(
      <TerminalProvider>
        <Probe />
      </TerminalProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(screen.getByTestId("tabs")).toHaveTextContent("Server"));
    await user.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Could not stop process."),
    );
    expect(screen.getByTestId("tabs")).toHaveTextContent("Server");
  });

  it("stops a session that finishes starting after its tab was closed", async () => {
    const user = userEvent.setup();
    const starting = deferred();
    vi.mocked(api.startTerminal).mockReturnValue(starting.promise);

    render(
      <TerminalProvider>
        <Probe />
      </TerminalProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(screen.getByTestId("tabs")).toHaveTextContent("Server"));
    const sessionId = (vi.mocked(api.startTerminal).mock.calls[0] ?? [])[0];

    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.getByTestId("tabs")).toHaveTextContent(""));
    expect(api.stopTerminal).toHaveBeenCalledTimes(1);

    await act(async () => {
      starting.resolve();
    });

    await waitFor(() => expect(api.stopTerminal).toHaveBeenCalledTimes(2));
    expect(api.stopTerminal).toHaveBeenLastCalledWith(sessionId);
  });
});
