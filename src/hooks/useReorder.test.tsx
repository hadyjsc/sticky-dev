import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { showNotice } from "../lib/notice";
import { useReorder } from "./useReorder";

vi.mock("../lib/notice", () => ({
  showNotice: vi.fn(),
}));

const noticeMock = vi.mocked(showNotice);

interface Item {
  id: number;
  name: string;
}

function Harness({ items, apply }: { items: Item[]; apply: (ids: number[]) => Promise<void> }) {
  const reorder = useReorder({
    items,
    nameOf: (item) => item.name,
    noun: "widget",
    apply,
  });
  return (
    <ul>
      {items.map((item) => (
        <li key={item.id} {...reorder.dropProps(item)}>
          <button {...reorder.dragHandleProps(item)} data-testid={`handle-${item.id}`}>
            {item.name}
          </button>
        </li>
      ))}
    </ul>
  );
}

const items: Item[] = [
  { id: 1, name: "Alpha" },
  { id: 2, name: "Bravo" },
  { id: 3, name: "Charlie" },
];

beforeEach(() => {
  noticeMock.mockReset();
});

describe("useReorder", () => {
  it("moves an item with Alt+Arrow keys and announces it", async () => {
    const apply = vi.fn().mockResolvedValue(undefined);
    render(<Harness items={items} apply={apply} />);

    fireEvent.keyDown(screen.getByTestId("handle-1"), { key: "ArrowDown", altKey: true });
    await waitFor(() => expect(apply).toHaveBeenCalledWith([2, 1, 3]));
    expect(noticeMock).toHaveBeenCalledWith("Moved Alpha down.");

    fireEvent.keyDown(screen.getByTestId("handle-3"), { key: "ArrowUp", altKey: true });
    await waitFor(() => expect(apply).toHaveBeenCalledWith([1, 3, 2]));
    expect(noticeMock).toHaveBeenCalledWith("Moved Charlie up.");
  });

  it("does nothing at the boundaries and without Alt", () => {
    const apply = vi.fn().mockResolvedValue(undefined);
    render(<Harness items={items} apply={apply} />);

    fireEvent.keyDown(screen.getByTestId("handle-1"), { key: "ArrowUp", altKey: true });
    fireEvent.keyDown(screen.getByTestId("handle-3"), { key: "ArrowDown", altKey: true });
    fireEvent.keyDown(screen.getByTestId("handle-2"), { key: "ArrowDown" });
    expect(apply).not.toHaveBeenCalled();
    expect(noticeMock).not.toHaveBeenCalled();
  });

  it("reports a failure and keeps the order when saving fails", async () => {
    const apply = vi.fn().mockRejectedValue(new Error("Disk is full"));
    render(<Harness items={items} apply={apply} />);

    fireEvent.keyDown(screen.getByTestId("handle-1"), { key: "ArrowDown", altKey: true });
    await waitFor(() => expect(noticeMock).toHaveBeenCalledWith("Disk is full", 4200));
  });

  it("exposes accessible drag handle labels and shortcut hints", () => {
    render(<Harness items={items} apply={vi.fn().mockResolvedValue(undefined)} />);
    const handle = screen.getByTestId("handle-2");
    expect(handle).toHaveAttribute(
      "aria-label",
      "Reorder Bravo. Drag, or press Alt plus Arrow Up or Arrow Down.",
    );
    expect(handle).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
    expect(handle).toHaveAttribute("draggable", "true");
    expect(handle).toHaveAttribute(
      "title",
      "Drag to reorder. Alt+Arrow keys also move this widget.",
    );
  });
});
