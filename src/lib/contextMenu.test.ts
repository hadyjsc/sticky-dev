import { describe, expect, it } from "vitest";

import { disableContextMenu } from "./contextMenu";

function contextMenuEvent(): MouseEvent {
  return new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
}

describe("disableContextMenu", () => {
  it("prevents the document context menu", () => {
    const cleanup = disableContextMenu();
    try {
      const event = contextMenuEvent();
      document.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    } finally {
      cleanup();
    }

    const event = contextMenuEvent();
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it("prevents the context menu on a specific element", () => {
    const target = document.createElement("div");
    const cleanup = disableContextMenu(target);
    try {
      const event = contextMenuEvent();
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    } finally {
      cleanup();
    }

    const event = contextMenuEvent();
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});
