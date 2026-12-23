import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { StickyVisibilityToggle } from "./StickyVisibilityToggle";

describe("StickyVisibilityToggle", () => {
  it("announces visibility and toggles it", async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const view = render(
      <StickyVisibilityToggle visible itemName='todo "Ship"' onToggle={onToggle} />,
    );

    const button = screen.getByRole("button", {
      name: 'Hide todo "Ship" from floating sticky',
    });
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button).toHaveTextContent("visibility");
    await user.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);

    view.rerender(
      <StickyVisibilityToggle
        visible={false}
        itemName='todo "Ship"'
        onToggle={onToggle}
        disabled
      />,
    );
    const hiddenButton = screen.getByRole("button", {
      name: 'Show todo "Ship" on floating sticky',
    });
    expect(hiddenButton).toHaveAttribute("aria-pressed", "false");
    expect(hiddenButton).toBeDisabled();
    expect(hiddenButton).toHaveTextContent("visibility_off");
  });
});
