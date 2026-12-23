import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { PassphraseDialog } from "./PassphraseDialog";

function renderDialog(overrides: Partial<Parameters<typeof PassphraseDialog>[0]> = {}) {
  const props: Parameters<typeof PassphraseDialog>[0] = {
    open: true,
    mode: "encrypt",
    onSubmit: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<PassphraseDialog {...props} />) };
}

describe("PassphraseDialog encrypt mode", () => {
  it("explains the encryption and asks for a confirmed passphrase", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog();

    expect(
      screen.getByRole("dialog", { name: "Encrypt backup with a passphrase" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Argon2id and ChaCha20-Poly1305/)).toBeInTheDocument();
    const passphrase = screen.getByLabelText("Passphrase");
    const confirmation = screen.getByLabelText("Confirm passphrase");
    expect(passphrase).toHaveAttribute("type", "password");
    expect(confirmation).toHaveAttribute("type", "password");

    await user.click(screen.getByRole("button", { name: "Choose save location" }));
    expect(screen.getByRole("alert")).toHaveTextContent("at least 8 characters");
    expect(props.onSubmit).not.toHaveBeenCalled();

    await user.type(passphrase, "short");
    await user.type(confirmation, "short");
    await user.click(screen.getByRole("button", { name: "Choose save location" }));
    expect(screen.getByRole("alert")).toHaveTextContent("at least 8 characters");

    await user.clear(passphrase);
    await user.clear(confirmation);
    await user.type(passphrase, "correct horse");
    await user.type(confirmation, "correct horsf");
    await user.click(screen.getByRole("button", { name: "Choose save location" }));
    expect(screen.getByRole("alert")).toHaveTextContent("do not match");
    expect(props.onSubmit).not.toHaveBeenCalled();

    await user.clear(confirmation);
    await user.type(confirmation, "correct horse");
    await user.click(screen.getByRole("button", { name: "Choose save location" }));
    expect(props.onSubmit).toHaveBeenCalledWith("correct horse");
  });

  it("shows parent errors and locks controls while busy", () => {
    const { props } = renderDialog({
      busy: true,
      error: "Some edits could not be saved.",
      onCancel: vi.fn(),
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Some edits could not be saved.");
    const working = screen.getByRole("button", { name: "Working…" });
    const cancel = screen.getByRole("button", { name: /Cancel/ });
    expect(working).toBeDisabled();
    expect(cancel).toBeDisabled();
    fireEvent.click(working);
    fireEvent.click(cancel);
    expect(props.onSubmit).not.toHaveBeenCalled();
    expect(props.onCancel).not.toHaveBeenCalled();
  });
});

describe("PassphraseDialog decrypt mode", () => {
  it("asks for the passphrase of the chosen encrypted file", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog({
      mode: "decrypt",
      fileName: "stickydev-backup-2026-12-21.stn",
    });

    expect(screen.getByRole("dialog", { name: "Enter backup passphrase" })).toBeInTheDocument();
    expect(screen.getByText(/stickydev-backup-2026-12-21\.stn/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Confirm passphrase")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Unlock backup" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the passphrase");
    expect(props.onSubmit).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Passphrase"), "open sesame");
    await user.click(screen.getByRole("button", { name: "Unlock backup" }));
    expect(props.onSubmit).toHaveBeenCalledWith("open sesame");
  });

  it("renders nothing while closed", () => {
    renderDialog({ open: false });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
