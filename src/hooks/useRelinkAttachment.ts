import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";

import { errorMessage } from "../lib/errors";
import { showNotice } from "../lib/notice";
import { useWorkspace } from "../state/workspace";
import type { Attachment } from "../types";

export function useRelinkAttachment() {
  const { relinkAttachment } = useWorkspace();
  const [relinkingId, setRelinkingId] = useState<number | null>(null);
  const [error, setError] = useState<{ id: number; message: string } | null>(null);

  async function relink(attachment: Attachment) {
    if (relinkingId !== null || attachment.mode !== "link") {
      return;
    }
    setError(null);
    setRelinkingId(attachment.id);
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        title: `Locate ${attachment.originalName}`,
      });
      if (typeof selected !== "string" || selected.length === 0) {
        return;
      }
      const updated = await relinkAttachment(attachment.id, selected);
      showNotice(`Relinked "${updated.originalName}" to its new location.`);
    } catch (err) {
      const message = errorMessage(err);
      setError({ id: attachment.id, message });
      showNotice(message, 4200);
    } finally {
      setRelinkingId(null);
    }
  }

  return {
    relinkingId,
    error,
    clearError: () => setError(null),
    relink: (attachment: Attachment) => void relink(attachment),
  };
}
