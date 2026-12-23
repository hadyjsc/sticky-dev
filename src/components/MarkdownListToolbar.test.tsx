import { useRef, useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MarkdownListToolbar } from "./MarkdownListToolbar";

function TodoToolbarHarness({
  initial,
  onChange,
}: {
  initial: string;
  onChange: (value: string) => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(initial);

  return (
    <>
      <MarkdownListToolbar
        textareaRef={textareaRef}
        controlsId="todo-body"
        label="Todo description formatting"
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
      <textarea
        id="todo-body"
        ref={textareaRef}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
    </>
  );
}

describe("MarkdownListToolbar", () => {
  it("renders icon-only list controls with accessible names and tooltips", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<TodoToolbarHarness initial="Task" onChange={onChange} />);

    const controls: [string, string][] = [
      ["Bullet list", "format_list_bulleted"],
      ["Numbered list", "format_list_numbered"],
      ["Sub-item", "format_indent_increase"],
      ["Outdent", "format_indent_decrease"],
    ];
    for (const [name, icon] of controls) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveAccessibleName(name);
      expect(button).toHaveAttribute("title");
      expect(button).not.toHaveTextContent(name);
      expect(button.textContent?.trim()).toBe(icon);
      expect(button.querySelector(".material-symbols-outlined")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
    }

    const textarea = document.getElementById("todo-body") as HTMLTextAreaElement;
    textarea.focus();
    textarea.setSelectionRange(0, 4);
    await user.click(screen.getByRole("button", { name: "Bullet list" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("- Task"));
    expect(textarea).toHaveValue("- Task");
    expect(textarea).toHaveFocus();
  });
});
