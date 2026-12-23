import { useEffect, useState } from "react";

const listeners = new Set<(message: string) => void>();
let currentMessage = "";
let clearTimer: number | null = null;

function publish(message: string) {
  currentMessage = message;
  for (const listener of listeners) {
    listener(message);
  }
}

export function showNotice(message: string, durationMs = 3200): void {
  if (clearTimer !== null) {
    window.clearTimeout(clearTimer);
    clearTimer = null;
  }
  publish(message);
  if (durationMs > 0) {
    clearTimer = window.setTimeout(() => {
      clearTimer = null;
      publish("");
    }, durationMs);
  }
}

export function useNoticeMessage(): string {
  const [message, setMessage] = useState(currentMessage);
  useEffect(() => {
    listeners.add(setMessage);
    setMessage(currentMessage);
    return () => {
      listeners.delete(setMessage);
    };
  }, []);
  return message;
}
