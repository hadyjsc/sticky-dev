import { useEffect, useState } from "react";

import * as api from "../lib/api";
import { errorMessage } from "../lib/errors";

interface ObjectUrlState {
  key: string;
  url: string | null;
  error: string | null;
  loading: boolean;
}

export function useAttachmentObjectUrl(
  attachmentId: number | null,
  mimeType: string,
  revision = "",
): { url: string | null; error: string | null; loading: boolean; retry: () => void } {
  const [reloadKey, setReloadKey] = useState(0);
  const [state, setState] = useState<ObjectUrlState>({
    key: "",
    url: null,
    error: null,
    loading: attachmentId !== null,
  });
  const key = attachmentId === null ? "" : `${attachmentId}:${mimeType}:${revision}:${reloadKey}`;

  useEffect(() => {
    if (attachmentId === null) {
      setState({ key: "", url: null, error: null, loading: false });
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setState({ key, url: null, error: null, loading: true });
    api
      .readAttachmentBytes(attachmentId)
      .then((bytes) => {
        if (cancelled) {
          return;
        }
        const blob = new Blob([bytes], { type: mimeType });
        objectUrl = URL.createObjectURL(blob);
        setState({ key, url: objectUrl, error: null, loading: false });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({ key, url: null, error: errorMessage(error), loading: false });
        }
      });
    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [attachmentId, mimeType, revision, key]);

  const current = state.key === key ? state : { key, url: null, error: null, loading: true };
  return {
    url: current.url,
    error: current.error,
    loading: current.loading,
    retry: () => setReloadKey((value) => value + 1),
  };
}
