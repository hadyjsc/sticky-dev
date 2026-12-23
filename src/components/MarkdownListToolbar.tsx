import { useLayoutEffect, useRef, type RefObject } from "react";

import { applyListAction, type ListAction } from "../lib/markdownList";

interface MarkdownListToolbarProps {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  controlsId: string;
  label: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

const ACTIONS: { action: ListAction; icon: string; label: string; title: string }[] = [
  {
    action: "bullet",
    icon: "format_list_bulleted",
    label: "Bullet list",
    title: "Turn the selected lines into a bullet list",
  },
  {
    action: "numbered",
    icon: "format_list_numbered",
    label: "Numbered list",
    title: "Turn the selected lines into a numbered list",
  },
  {
    action: "subitem",
    icon: "format_indent_increase",
    label: "Sub-item",
    title: "Turn the line into a sub-item or indent the selected lines",
  },
  {
    action: "outdent",
    icon: "format_indent_decrease",
    label: "Outdent",
    title: "Move the selected lines back one list level",
  },
];

export function MarkdownListToolbar({
  textareaRef,
  controlsId,
  label,
  disabled = false,
  onChange,
}: MarkdownListToolbarProps) {
  const pendingSelection = useRef<{ start: number; end: number } | null>(null);

  useLayoutEffect(() => {
    const pending = pendingSelection.current;
    const textarea = textareaRef.current;
    if (!pending || !textarea) {
      return;
    }
    pendingSelection.current = null;
    textarea.focus();
    textarea.setSelectionRange(pending.start, pending.end);
  });

  function handleAction(action: ListAction) {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }
    const edit = applyListAction(
      textarea.value,
      textarea.selectionStart,
      textarea.selectionEnd,
      action,
    );
    if (edit.value === textarea.value) {
      textarea.focus();
      textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd);
      return;
    }
    pendingSelection.current = { start: edit.selectionStart, end: edit.selectionEnd };
    onChange(edit.value);
  }

  return (
    <div
      role="toolbar"
      aria-label={label}
      aria-controls={controlsId}
      className="flex flex-wrap items-center gap-xs"
    >
      {ACTIONS.map((item) => (
        <button
          key={item.action}
          type="button"
          className="btn btn-ghost"
          disabled={disabled}
          onClick={() => handleAction(item.action)}
          title={item.title}
          aria-label={item.label}
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            {item.icon}
          </span>
        </button>
      ))}
    </div>
  );
}
