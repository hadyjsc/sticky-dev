import type { KeyboardEvent } from "react";

export function handleMenuKeyDown(
  event: KeyboardEvent<HTMLElement>,
  onDismiss: (restoreFocus: boolean) => void,
): void {
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'),
  );
  if (items.length === 0) {
    return;
  }
  const current = items.indexOf(document.activeElement as HTMLElement);
  switch (event.key) {
    case "ArrowDown":
      event.preventDefault();
      items[(current + 1) % items.length]?.focus();
      break;
    case "ArrowUp":
      event.preventDefault();
      items[current <= 0 ? items.length - 1 : current - 1]?.focus();
      break;
    case "Home":
      event.preventDefault();
      items[0]?.focus();
      break;
    case "End":
      event.preventDefault();
      items[items.length - 1]?.focus();
      break;
    case "Escape":
      event.preventDefault();
      event.stopPropagation();
      onDismiss(true);
      break;
    case "Tab":
      onDismiss(false);
      break;
    default:
      break;
  }
}
