import { useState, type DragEvent, type KeyboardEvent } from "react";

import { errorMessage } from "../lib/errors";
import { showNotice } from "../lib/notice";

interface UseReorderOptions<T extends { id: number }> {
  items: T[];
  nameOf: (item: T) => string;
  noun: string;
  apply: (orderedIds: number[]) => Promise<void>;
  handleClassName?: string;
}

export type ReorderHandleProps = {
  type: "button";
  draggable: true;
  onDragStart: (event: DragEvent<HTMLButtonElement>) => void;
  onDragEnd: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  "aria-label": string;
  "aria-keyshortcuts": string;
  title: string;
  className: string;
};

export type ReorderDropProps = {
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
};

const DRAG_HANDLE_CLASS =
  "-mt-0.5 -ml-1 inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded-sm text-on-surface-variant transition-colors duration-100 ease-out hover:bg-surface-container-high hover:text-on-surface active:cursor-grabbing";

export function useReorder<T extends { id: number }>({
  items,
  nameOf,
  noun,
  apply,
  handleClassName = DRAG_HANDLE_CLASS,
}: UseReorderOptions<T>) {
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);

  async function moveByKeyboard(item: T, direction: -1 | 1) {
    const index = items.findIndex((entry) => entry.id === item.id);
    const neighbourIndex = index + direction;
    if (index < 0 || neighbourIndex < 0 || neighbourIndex >= items.length) {
      return;
    }
    const reordered = [...items];
    const current = reordered[index];
    reordered[index] = reordered[neighbourIndex];
    reordered[neighbourIndex] = current;
    try {
      await apply(reordered.map((entry) => entry.id));
      showNotice(`Moved ${nameOf(item)} ${direction < 0 ? "up" : "down"}.`);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    }
  }

  function handleDragStart(event: DragEvent<HTMLElement>, item: T) {
    setDraggingId(item.id);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(item.id));
  }

  function handleDragEnd() {
    setDraggingId(null);
    setDragOverId(null);
  }

  function handleDragOver(event: DragEvent<HTMLElement>, item: T) {
    if (draggingId === null || draggingId === item.id) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDragOverId(item.id);
  }

  function handleDrop(event: DragEvent<HTMLElement>, target: T) {
    event.preventDefault();
    const sourceId = draggingId;
    setDraggingId(null);
    setDragOverId(null);
    if (sourceId === null || sourceId === target.id) {
      return;
    }
    const sourceIndex = items.findIndex((item) => item.id === sourceId);
    if (sourceIndex < 0) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const dropAfter = event.clientY > rect.top + rect.height / 2;
    const sourceItem = items[sourceIndex];
    const reduced = items.filter((item) => item.id !== sourceId);
    const targetReducedIndex = reduced.findIndex((item) => item.id === target.id);
    if (targetReducedIndex < 0) {
      return;
    }
    const insertIndex = targetReducedIndex + (dropAfter ? 1 : 0);
    const reordered = [...reduced];
    reordered.splice(insertIndex, 0, sourceItem);
    const ids = reordered.map((item) => item.id);
    if (ids.every((id, index) => id === items[index].id)) {
      return;
    }
    void apply(ids).catch((error: unknown) => {
      showNotice(errorMessage(error), 4200);
    });
  }

  function dragHandleProps(item: T): ReorderHandleProps {
    return {
      type: "button",
      draggable: true,
      onDragStart: (event) => handleDragStart(event, item),
      onDragEnd: handleDragEnd,
      onKeyDown: (event) => {
        if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
          event.preventDefault();
          void moveByKeyboard(item, event.key === "ArrowUp" ? -1 : 1);
        }
      },
      "aria-label": `Reorder ${nameOf(item)}. Drag, or press Alt plus Arrow Up or Arrow Down.`,
      "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown",
      title: `Drag to reorder. Alt+Arrow keys also move this ${noun}.`,
      className: handleClassName,
    };
  }

  function dropProps(item: T): ReorderDropProps {
    return {
      onDragOver: (event) => handleDragOver(event, item),
      onDrop: (event) => handleDrop(event, item),
    };
  }

  return {
    draggingId,
    dragOverId,
    isDragging: (item: T) => draggingId === item.id,
    isDropTarget: (item: T) => dragOverId === item.id && draggingId !== item.id,
    dragHandleProps,
    dropProps,
  };
}
