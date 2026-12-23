import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { UpdateFlowState } from "../state/updater";
import type { UpdateInfo } from "../types";
import { UpdateDialog } from "./UpdateDialog";

const info: UpdateInfo = {
  currentVersion: "0.2.0",
  version: "0.2.1",
  notes: "Fixed update checks.\nAdded pre-update backups.",
};

function renderDialog(
  state: UpdateFlowState,
  overrides: Partial<Parameters<typeof UpdateDialog>[0]> = {},
) {
  const props: Parameters<typeof UpdateDialog>[0] = {
    state,
    onDownload: vi.fn(),
    onInstall: vi.fn(),
    onRetry: vi.fn(),
    onDismiss: vi.fn(),
    ...overrides,
  };
  const view = render(<UpdateDialog {...props} />);
  return { props, ...view };
}

describe("UpdateDialog", () => {
  it("shows release details and waits for confirmation before downloading", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog({ kind: "available", info });

    const dialog = screen.getByRole("dialog", { name: "Update available" });
    expect(dialog).toBeInTheDocument();
    expect(
      screen.getByText("Version 0.2.1 is available. You have version 0.2.0."),
    ).toBeInTheDocument();
    expect(screen.getByText(/Fixed update checks\./)).toBeInTheDocument();
    expect(
      screen.getByText(
        "StickyDev downloads the signed update first, then asks before installing and restarting. A backup is saved before install.",
      ),
    ).toBeInTheDocument();
    expect(props.onDownload).not.toHaveBeenCalled();
    expect(props.onInstall).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Not now/ }));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
    expect(props.onDownload).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Download update/ }));
    expect(props.onDownload).toHaveBeenCalledTimes(1);
    expect(props.onInstall).not.toHaveBeenCalled();
  });

  it("shows download progress and verifying state without dismiss actions", () => {
    const { props, rerender } = renderDialog({
      kind: "downloading",
      info,
      downloaded: 512,
      total: 1024,
      verifying: false,
    });

    const progress = screen.getByRole("progressbar", { name: "Update download progress" });
    expect(progress).toHaveAttribute("max", "1024");
    expect(progress).toHaveAttribute("value", "512");
    expect(screen.getByText("512 B of 1 KB downloaded (50%).")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Not now/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Download update/ })).not.toBeInTheDocument();

    const dialog = screen.getByRole("dialog", { name: "Downloading update" });
    fireEvent(dialog, new Event("cancel", { bubbles: true, cancelable: true }));
    expect(props.onDismiss).not.toHaveBeenCalled();

    rerender(
      <UpdateDialog
        {...props}
        state={{
          kind: "downloading",
          info,
          downloaded: 1024,
          total: 1024,
          verifying: true,
        }}
      />,
    );
    expect(screen.getByText("Verifying the update signature…")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("requires a second confirmation before installing and restarting", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog({ kind: "ready", info, sizeBytes: 1024 * 1024 });

    expect(screen.getByRole("dialog", { name: "Ready to install" })).toBeInTheDocument();
    expect(screen.getByText("StickyDev 0.2.1 is downloaded and verified.")).toBeInTheDocument();
    expect(screen.getByText("Version 0.2.1 · 1 MB")).toBeInTheDocument();
    expect(
      screen.getByText(
        "StickyDev saves a pre-update backup, then closes and reopens to finish installing. The backup stays in your backups folder.",
      ),
    ).toBeInTheDocument();
    expect(props.onInstall).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Install and restart/ }));
    expect(props.onInstall).toHaveBeenCalledTimes(1);
    expect(props.onDownload).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Not now/ }));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
  });

  it("locks dismissal while installing", () => {
    const { props } = renderDialog({ kind: "installing", info, sizeBytes: 2048 });

    expect(screen.getByRole("dialog", { name: "Installing update" })).toBeInTheDocument();
    expect(screen.getByText("Saving a backup and installing StickyDev 0.2.1.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    fireEvent(
      screen.getByRole("dialog", { name: "Installing update" }),
      new Event("cancel", { bubbles: true, cancelable: true }),
    );
    expect(props.onDismiss).not.toHaveBeenCalled();
  });

  it("shows an up-to-date result with a close action", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog({ kind: "up-to-date", currentVersion: "0.2.0" });

    expect(screen.getByRole("dialog", { name: "StickyDev is up to date" })).toBeInTheDocument();
    expect(screen.getByText("Version 0.2.0 is the latest release.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Close/ }));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
  });

  it("shows checking and error states with retry actions", async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderDialog({ kind: "checking" });

    expect(screen.getByRole("dialog", { name: "Checking for updates" })).toBeInTheDocument();
    expect(screen.getByText("Looking for a newer StickyDev release.")).toBeInTheDocument();

    rerender(
      <UpdateDialog
        {...props}
        state={{
          kind: "error",
          phase: "download",
          message: "Could not download the update. Check your internet connection and try again.",
          info,
          sizeBytes: null,
        }}
      />,
    );
    expect(
      screen.getByRole("dialog", { name: "Could not download the update" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not download the update. Check your internet connection and try again.",
    );
    await user.click(screen.getByRole("button", { name: /Try download again/ }));
    expect(props.onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <UpdateDialog
        {...props}
        state={{
          kind: "error",
          phase: "install",
          message: "Could not install the update.",
          info,
          sizeBytes: 2048,
        }}
      />,
    );
    expect(
      screen.getByRole("dialog", { name: "Could not install the update" }),
    ).toBeInTheDocument();
    expect(screen.getByText("StickyDev is still on version 0.2.0.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Try install again/ }));
    expect(props.onRetry).toHaveBeenCalledTimes(2);
  });

  it("renders nothing while closed", () => {
    renderDialog({ kind: "closed" });
    expect(screen.queryByRole("heading", { name: "Update available" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Download update/ })).not.toBeInTheDocument();
  });
});
