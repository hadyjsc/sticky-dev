import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  checkForUpdate,
  dismissUpdate,
  downloadUpdate,
  getUpdateStatus,
  installUpdate,
} from "../lib/api";
import type { UpdateDownloadEvent, UpdateDownloadResult, UpdateInfo, UpdateStatus } from "../types";
import { useUpdater } from "./updater";

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: ((message: unknown) => void) | null = null;
  },
}));

vi.mock("../lib/api", () => ({
  getUpdateStatus: vi.fn(),
  checkForUpdate: vi.fn(),
  downloadUpdate: vi.fn(),
  installUpdate: vi.fn(),
  dismissUpdate: vi.fn(),
}));

const mockStatus = vi.mocked(getUpdateStatus);
const mockCheck = vi.mocked(checkForUpdate);
const mockDownload = vi.mocked(downloadUpdate);
const mockInstall = vi.mocked(installUpdate);
const mockDismiss = vi.mocked(dismissUpdate);

const status: UpdateStatus = { currentVersion: "0.2.0", configured: true };
const info: UpdateInfo = {
  currentVersion: "0.2.0",
  version: "0.2.1",
  notes: "Bug fixes.",
};

beforeEach(() => {
  vi.clearAllMocks();
  mockStatus.mockResolvedValue(status);
  mockDismiss.mockResolvedValue();
  mockInstall.mockResolvedValue();
});

describe("useUpdater", () => {
  it("checks automatically when configured but waits for confirmation to download or install", async () => {
    mockCheck.mockResolvedValue(info);
    const { result } = renderHook(() => useUpdater(true));

    await waitFor(() => expect(result.current.flow).toEqual({ kind: "available", info }));
    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(result.current.status).toEqual(status);
    expect(mockDownload).not.toHaveBeenCalled();
    expect(mockInstall).not.toHaveBeenCalled();

    await act(async () => {
      result.current.dismiss();
    });
    await waitFor(() => expect(result.current.flow).toEqual({ kind: "closed" }));
    expect(mockDismiss).toHaveBeenCalledTimes(1);
    expect(mockDownload).not.toHaveBeenCalled();
    expect(mockInstall).not.toHaveBeenCalled();
  });

  it("does not auto-check when updates are unconfigured", async () => {
    mockStatus.mockResolvedValue({ currentVersion: "0.2.0", configured: false });
    const { result } = renderHook(() => useUpdater(true));

    await waitFor(() => expect(result.current.status?.configured).toBe(false));
    expect(mockCheck).not.toHaveBeenCalled();
    expect(result.current.flow).toEqual({ kind: "closed" });
  });

  it("reports up to date on a manual check", async () => {
    mockCheck.mockResolvedValue(null);
    const { result } = renderHook(() => useUpdater(false));
    await waitFor(() => expect(result.current.status).toEqual(status));
    expect(mockCheck).not.toHaveBeenCalled();

    await act(async () => {
      result.current.checkForUpdates();
    });
    await waitFor(() =>
      expect(result.current.flow).toEqual({ kind: "up-to-date", currentVersion: "0.2.0" }),
    );
    expect(mockCheck).toHaveBeenCalledTimes(1);
  });

  it("keeps automatic checks silent when no update is available", async () => {
    mockCheck.mockResolvedValue(null);
    const { result } = renderHook(() => useUpdater(true));

    await waitFor(() => expect(mockCheck).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(result.current.flow).toEqual({ kind: "closed" });
  });

  it("keeps automatic checks silent when they fail", async () => {
    mockCheck.mockRejectedValue("Could not check for updates. Check your internet connection.");
    const { result } = renderHook(() => useUpdater(true));

    await waitFor(() => expect(mockCheck).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(result.current.flow).toEqual({ kind: "closed" });
  });

  it("downloads after confirmation, reports progress, and requires a second confirmation to install", async () => {
    mockCheck.mockResolvedValue(info);
    let resolveDownload!: (value: UpdateDownloadResult) => void;
    mockDownload.mockImplementation(
      () =>
        new Promise<UpdateDownloadResult>((resolve) => {
          resolveDownload = resolve;
        }),
    );
    let resolveInstall!: () => void;
    mockInstall.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveInstall = resolve;
        }),
    );
    const { result } = renderHook(() => useUpdater(true));
    await waitFor(() => expect(result.current.flow.kind).toBe("available"));

    act(() => {
      result.current.download();
    });
    await waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
    expect(result.current.flow).toMatchObject({
      kind: "downloading",
      downloaded: 0,
      total: null,
      verifying: false,
    });
    expect(mockInstall).not.toHaveBeenCalled();

    const channel = mockDownload.mock.calls[0][0];
    act(() => {
      channel.onmessage?.({ event: "started" } as UpdateDownloadEvent);
      channel.onmessage?.({
        event: "progress",
        data: { downloaded: 512, total: 2048 },
      } as UpdateDownloadEvent);
    });
    expect(result.current.flow).toMatchObject({
      kind: "downloading",
      downloaded: 512,
      total: 2048,
      verifying: false,
    });

    act(() => {
      channel.onmessage?.({ event: "verifying" } as UpdateDownloadEvent);
    });
    expect(result.current.flow).toMatchObject({ kind: "downloading", verifying: true });

    await act(async () => {
      resolveDownload({ version: "0.2.1", sizeBytes: 2048 });
    });
    await waitFor(() =>
      expect(result.current.flow).toEqual({ kind: "ready", info, sizeBytes: 2048 }),
    );
    expect(mockInstall).not.toHaveBeenCalled();

    act(() => {
      result.current.install();
    });
    await waitFor(() => expect(mockInstall).toHaveBeenCalledTimes(1));
    expect(result.current.flow).toEqual({ kind: "installing", info, sizeBytes: 2048 });

    await act(async () => {
      resolveInstall();
    });
    expect(result.current.flow).toEqual({ kind: "installing", info, sizeBytes: 2048 });
  });

  it("reports download failures and retries without checking again", async () => {
    mockCheck.mockResolvedValue(info);
    mockDownload.mockRejectedValueOnce("Could not download the update.");
    let resolveRetry!: (value: UpdateDownloadResult) => void;
    mockDownload.mockImplementationOnce(
      () =>
        new Promise<UpdateDownloadResult>((resolve) => {
          resolveRetry = resolve;
        }),
    );
    const { result } = renderHook(() => useUpdater(true));
    await waitFor(() => expect(result.current.flow.kind).toBe("available"));

    await act(async () => {
      result.current.download();
    });
    await waitFor(() =>
      expect(result.current.flow).toEqual({
        kind: "error",
        phase: "download",
        message: "Could not download the update.",
        info,
        sizeBytes: null,
      }),
    );
    expect(mockCheck).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.retry();
    });
    await waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(2));
    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(result.current.flow.kind).toBe("downloading");

    await act(async () => {
      resolveRetry({ version: "0.2.1", sizeBytes: 1024 });
    });
    await waitFor(() =>
      expect(result.current.flow).toEqual({ kind: "ready", info, sizeBytes: 1024 }),
    );
  });

  it("reports install failures and retries the install", async () => {
    mockCheck.mockResolvedValue(info);
    mockDownload.mockResolvedValue({ version: "0.2.1", sizeBytes: 1024 });
    mockInstall.mockRejectedValueOnce(new Error("Could not save the backup."));
    const { result } = renderHook(() => useUpdater(true));
    await waitFor(() => expect(result.current.flow.kind).toBe("available"));

    act(() => {
      result.current.download();
    });
    await waitFor(() => expect(result.current.flow.kind).toBe("ready"));

    await act(async () => {
      result.current.install();
    });
    await waitFor(() =>
      expect(result.current.flow).toEqual({
        kind: "error",
        phase: "install",
        message: "Could not save the backup.",
        info,
        sizeBytes: 1024,
      }),
    );

    act(() => {
      result.current.retry();
    });
    await waitFor(() => expect(mockInstall).toHaveBeenCalledTimes(2));
    expect(result.current.flow).toEqual({ kind: "installing", info, sizeBytes: 1024 });
  });

  it("ignores dismissal while a download is in progress", async () => {
    mockCheck.mockResolvedValue(info);
    mockDownload.mockImplementation(() => new Promise<UpdateDownloadResult>(() => undefined));
    const { result } = renderHook(() => useUpdater(true));
    await waitFor(() => expect(result.current.flow.kind).toBe("available"));

    act(() => {
      result.current.download();
    });
    await waitFor(() => expect(result.current.flow.kind).toBe("downloading"));

    await act(async () => {
      result.current.dismiss();
    });
    expect(mockDismiss).not.toHaveBeenCalled();
    expect(result.current.flow.kind).toBe("downloading");
  });
});
