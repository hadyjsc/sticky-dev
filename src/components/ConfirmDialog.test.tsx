import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ConfirmDialog } from "./ConfirmDialog";

function renderConfirm(overrides: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
  const props: Parameters<typeof ConfirmDialog>[0] = {
    open: true,
    title: "Delete this note?",
    description: "The note moves to Recently deleted.",
    confirmLabel: "Delete note",
    onCancel: vi.fn(),
    onConfirm: vi.fn(),
    ...overrides,
  };
  const view = render(<ConfirmDialog {...props} />);
  return { props, ...view };
}

describe("ConfirmDialog", () => {
  it("renders its title, description, children, and action buttons", async () => {
    const user = userEvent.setup();
    const { props } = renderConfirm({
      children: <p>Extra confirmation details</p>,
    });

    const dialog = screen.getByRole("dialog", { name: "Delete this note?" });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText("The note moves to Recently deleted.")).toBeInTheDocument();
    expect(screen.getByText("Extra confirmation details")).toBeInTheDocument();
    expect(screen.getByText("info")).toBeInTheDocument();

    const confirmButton = screen.getByRole("button", { name: "Delete note" });
    const cancelButton = screen.getByRole("button", { name: /Cancel/ });
    expect(confirmButton).toHaveClass("btn", "btn-primary");
    expect(cancelButton).toBeEnabled();

    await user.click(cancelButton);
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onConfirm).not.toHaveBeenCalled();

    await user.click(confirmButton);
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
  });

  it("uses danger styling and the delete icon for destructive confirmations", () => {
    renderConfirm({ tone: "danger", error: "Could not delete the note." });

    const confirmButton = screen.getByRole("button", { name: "Delete note" });
    expect(confirmButton).toHaveClass("btn-danger");
    expect(screen.getByText("delete")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not delete the note.");
  });

  it("locks both actions and shows progress while busy", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    renderConfirm({ busy: true, onCancel, onConfirm });

    const workingButton = screen.getByRole("button", { name: "Working…" });
    const cancelButton = screen.getByRole("button", { name: /Cancel/ });
    expect(workingButton).toBeDisabled();
    expect(cancelButton).toBeDisabled();

    fireEvent.click(workingButton);
    fireEvent.click(cancelButton);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("does not render its content while closed", () => {
    renderConfirm({ open: false });
    expect(screen.queryByText("Delete this note?")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete note" })).not.toBeInTheDocument();
  });
});
