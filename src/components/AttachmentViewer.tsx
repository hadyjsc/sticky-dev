import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { useAttachmentObjectUrl } from "../hooks/useAttachmentObjectUrl";
import { useRelinkAttachment } from "../hooks/useRelinkAttachment";
import * as api from "../lib/api";
import {
  ATTACHMENT_KIND_ICONS,
  ATTACHMENT_KIND_LABELS,
  attachmentIconClass,
  attachmentRevision,
  codeLanguageLabel,
  languageForFilename,
} from "../lib/attachments";
import { parseCsv } from "../lib/csv";
import { errorMessage } from "../lib/errors";
import { formatBytes } from "../lib/format";
import { showNotice } from "../lib/notice";
import { useTheme } from "../state/theme";
import type { Attachment } from "../types";
import { HighlightedCode } from "./HighlightedCode";
import { Kbd } from "./Kbd";
import { MarkdownView } from "./MarkdownView";
import { Modal } from "./Modal";
import { PdfPreview } from "./PdfPreview";

const ZOOM_MIN = 10;
const ZOOM_MAX = 400;
const ZOOM_STEP = 25;
const FIT_GUTTER = 56;

const HEADER_BUTTON_CLASS =
  "inline-flex items-center gap-xs rounded border border-outline-variant bg-surface-container-high px-md py-xs text-on-surface transition-colors duration-100 ease-out hover:border-primary disabled:opacity-50";
const CLOSE_BUTTON_CLASS =
  "inline-flex items-center gap-xs rounded border border-outline-variant bg-surface-container-high px-sm py-xs text-on-surface-variant transition-colors duration-100 ease-out hover:text-on-surface";

interface AttachmentViewerProps {
  attachment: Attachment;
  onClose: () => void;
}

export function AttachmentViewer({ attachment, onClose }: AttachmentViewerProps) {
  if (attachment.kind === "image") {
    return <ImageViewer attachment={attachment} onClose={onClose} />;
  }
  return <DocumentViewer attachment={attachment} onClose={onClose} />;
}

function useOpenDefault(attachment: Attachment) {
  const [opening, setOpening] = useState(false);

  async function openDefault() {
    if (opening) {
      return;
    }
    setOpening(true);
    try {
      await api.openAttachmentDefault(attachment.id);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      setOpening(false);
    }
  }

  return { opening, openDefault };
}

function LoadingState({ label }: { label: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-sm py-xl text-center">
      <span
        className="h-5 w-5 animate-spin rounded-full border-2 border-outline-variant border-t-primary"
        aria-hidden="true"
      />
      <p role="status" className="text-body-sm text-on-surface-variant">
        {label}
      </p>
    </div>
  );
}

function ErrorState({
  heading = "Could not open this file",
  message,
  onRetry,
  extraAction,
}: {
  heading?: string;
  message: string;
  onRetry: () => void;
  extraAction?: ReactNode;
}) {
  return (
    <div className="flex max-w-[440px] flex-col items-center justify-center gap-sm py-xl text-center">
      <span className="material-symbols-outlined text-[32px] text-error" aria-hidden="true">
        error
      </span>
      <h3 className="text-title-sm font-headline text-on-surface">{heading}</h3>
      <p role="alert" className="text-body-sm text-on-surface-variant">
        {message}
      </p>
      <div className="mt-xs flex flex-wrap items-center justify-center gap-sm">
        <button type="button" className="btn btn-secondary" onClick={onRetry}>
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            refresh
          </span>
          Retry
        </button>
        {extraAction}
      </div>
    </div>
  );
}

function RelinkAction({ attachment }: { attachment: Attachment }) {
  const { relinkingId, relink } = useRelinkAttachment();
  if (attachment.mode !== "link") {
    return null;
  }
  const relinking = relinkingId === attachment.id;
  return (
    <button
      type="button"
      className="btn btn-primary"
      onClick={() => relink(attachment)}
      disabled={relinkingId !== null}
      title="Choose the moved file on disk"
    >
      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
        folder_open
      </span>
      {relinking ? "Locating…" : "Locate file"}
    </button>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-sm py-xl text-center">
      <span className="material-symbols-outlined text-[28px] text-outline" aria-hidden="true">
        description
      </span>
      <p className="text-body-sm text-on-surface-variant">{message}</p>
    </div>
  );
}

function ImageViewer({ attachment, onClose }: AttachmentViewerProps) {
  const titleId = useId();
  const stageRef = useRef<HTMLDivElement>(null);
  const revision = attachmentRevision(attachment);
  const { url, error, loading, retry } = useAttachmentObjectUrl(
    attachment.id,
    attachment.mimeType,
    revision,
  );
  const { opening, openDefault } = useOpenDefault(attachment);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const [mode, setMode] = useState<"fit" | "custom">("fit");
  const [customZoom, setCustomZoom] = useState(100);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) {
      return;
    }
    const measure = () =>
      setStageSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setNatural(null);
    setImageFailed(false);
    setMode("fit");
    setCustomZoom(100);
  }, [url]);

  const fitZoom =
    natural && stageSize.width > 0 && stageSize.height > 0
      ? Math.max(
          1,
          Math.min(
            100,
            Math.floor(
              Math.min(
                (stageSize.width - FIT_GUTTER) / natural.width,
                (stageSize.height - FIT_GUTTER) / natural.height,
              ) * 100,
            ),
          ),
        )
      : 100;
  const zoom = mode === "fit" ? fitZoom : customZoom;

  function zoomBy(delta: number) {
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom + delta)));
    setCustomZoom(next);
    setMode("custom");
  }

  function handleImageLoad(width: number, height: number) {
    if (width > 0 && height > 0) {
      setNatural({ width, height });
    } else {
      setImageFailed(true);
    }
  }

  function handleImageRetry() {
    setImageFailed(false);
    setNatural(null);
    retry();
  }

  const meta = natural
    ? `${natural.width} × ${natural.height} · ${formatBytes(attachment.sizeBytes)}`
    : formatBytes(attachment.sizeBytes);

  return (
    <Modal
      open
      onClose={onClose}
      labelledBy={titleId}
      className="h-[min(760px,calc(100vh-48px))] w-[min(1100px,calc(100vw-32px))]"
    >
      <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl bg-surface-container-lowest">
        <header className="flex h-12 shrink-0 items-center justify-between gap-md border-b border-outline-variant bg-surface-container-low px-lg">
          <div className="flex min-w-0 items-center gap-md">
            <span className="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">
              image
            </span>
            <div className="flex min-w-0 items-center gap-sm">
              <h2
                id={titleId}
                className="truncate text-title-md text-on-surface"
                title={attachment.originalName}
              >
                {attachment.originalName}
              </h2>
              <span className="shrink-0 font-mono text-mono-sm tabular-nums text-on-surface-variant">
                {meta}
              </span>
            </div>
          </div>

          <div
            role="group"
            aria-label="Image zoom controls"
            className="flex shrink-0 items-center gap-xs rounded-md border border-outline-variant bg-surface-container px-sm py-xs"
          >
            <button
              type="button"
              className="icon-btn disabled:hover:bg-transparent"
              onClick={() => zoomBy(-ZOOM_STEP)}
              disabled={zoom <= ZOOM_MIN}
              aria-label="Zoom out"
              title="Zoom out"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                zoom_out
              </span>
            </button>
            <span
              aria-live="polite"
              className="min-w-[44px] px-sm text-center font-mono text-mono-sm tabular-nums text-on-surface"
            >
              {Math.round(zoom)}%
            </span>
            <button
              type="button"
              className="icon-btn disabled:hover:bg-transparent"
              onClick={() => zoomBy(ZOOM_STEP)}
              disabled={zoom >= ZOOM_MAX}
              aria-label="Zoom in"
              title="Zoom in"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                zoom_in
              </span>
            </button>
            <span className="mx-xs h-4 w-px bg-outline-variant" aria-hidden="true" />
            <button
              type="button"
              aria-pressed={mode === "fit"}
              onClick={() => setMode("fit")}
              className={`rounded-sm px-sm py-0.5 text-label-sm transition-colors duration-100 ease-out ${
                mode === "fit"
                  ? "text-primary"
                  : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
              }`}
            >
              Fit
            </button>
            <button
              type="button"
              aria-pressed={mode === "custom" && customZoom === 100}
              aria-label="Actual size, 100 percent"
              onClick={() => {
                setCustomZoom(100);
                setMode("custom");
              }}
              className={`rounded-sm px-sm py-0.5 font-mono text-mono-sm transition-colors duration-100 ease-out ${
                mode === "custom" && customZoom === 100
                  ? "text-primary"
                  : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
              }`}
            >
              1:1
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-sm">
            <button
              type="button"
              className={HEADER_BUTTON_CLASS}
              onClick={() => void openDefault()}
              disabled={opening}
              title="Open with the default app on your system"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                open_in_new
              </span>
              <span className="text-label-md">
                {opening ? "Opening…" : "Open with default app"}
              </span>
            </button>
            <button
              type="button"
              className={CLOSE_BUTTON_CLASS}
              onClick={onClose}
              aria-label="Close image preview"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                close
              </span>
              <Kbd>Esc</Kbd>
            </button>
          </div>
        </header>

        <div
          ref={stageRef}
          role="region"
          aria-label="Image preview"
          className="flex min-h-0 flex-1 overflow-auto bg-surface-container-lowest p-xl"
        >
          {loading ? (
            <div className="m-auto">
              <LoadingState label="Loading image..." />
            </div>
          ) : error ? (
            <div className="m-auto">
              <ErrorState
                message={error}
                onRetry={retry}
                extraAction={<RelinkAction attachment={attachment} />}
              />
            </div>
          ) : imageFailed ? (
            <div className="m-auto">
              <ErrorState
                heading="Could not display this image"
                message="The image data could not be decoded. Try opening it with the default app instead."
                onRetry={handleImageRetry}
                extraAction={<RelinkAction attachment={attachment} />}
              />
            </div>
          ) : url ? (
            <div className="m-auto shrink-0 overflow-hidden rounded-lg border border-outline-variant bg-surface-container shadow-md">
              <img
                src={url}
                alt={attachment.originalName}
                draggable={false}
                onLoad={(event) =>
                  handleImageLoad(
                    event.currentTarget.naturalWidth,
                    event.currentTarget.naturalHeight,
                  )
                }
                onError={() => setImageFailed(true)}
                className="block select-none"
                style={
                  natural
                    ? {
                        width: `${Math.max(1, Math.round((natural.width * zoom) / 100))}px`,
                        height: "auto",
                      }
                    : {
                        maxWidth: "calc(100vw - 160px)",
                        maxHeight: "calc(100vh - 220px)",
                      }
                }
              />
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

function documentChipLabel(attachment: Attachment): string {
  switch (attachment.kind) {
    case "markdown":
      return "Markdown";
    case "code":
      return codeLanguageLabel(attachment.originalName);
    case "text":
      return "Text";
    case "csv":
      return "CSV table";
    case "pdf":
      return "PDF";
    default:
      return ATTACHMENT_KIND_LABELS[attachment.kind];
  }
}

function CsvPreview({ text, name }: { text: string; name: string }) {
  const { rows, truncated } = useMemo(() => parseCsv(text), [text]);
  if (rows.length === 0) {
    return <EmptyState message="This CSV file has no rows." />;
  }
  const columnCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (columnCount === 0) {
    return <EmptyState message="This CSV file has no rows." />;
  }
  const [headerRow, ...bodyRows] = rows;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-sm">
      <div className="overflow-x-auto rounded-md border border-outline-variant bg-surface-container-lowest">
        <table className="w-full border-collapse text-body-sm">
          <caption className="sr-only">CSV preview of {name}</caption>
          <thead>
            <tr>
              {Array.from({ length: columnCount }, (_, index) => (
                <th
                  key={index}
                  scope="col"
                  className="whitespace-nowrap border-b border-outline-variant bg-surface-container px-sm py-xs text-left font-semibold text-on-surface"
                >
                  {headerRow[index] && headerRow[index].length > 0
                    ? headerRow[index]
                    : `Column ${index + 1}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bodyRows.map((row, rowIndex) => (
              <tr key={rowIndex} className="border-t border-outline-variant first:border-t-0">
                {Array.from({ length: columnCount }, (_, cellIndex) => (
                  <td
                    key={cellIndex}
                    className="max-w-[360px] whitespace-pre-wrap break-words px-sm py-xs align-top font-mono text-mono-sm text-on-surface"
                  >
                    {row[cellIndex] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {bodyRows.length === 0 ? (
          <p className="border-t border-outline-variant px-sm py-md text-center text-body-sm text-on-surface-variant">
            This CSV file has a header row but no data rows.
          </p>
        ) : null}
      </div>
      {truncated ? (
        <p role="status" className="text-body-sm text-on-surface-variant">
          Showing the first {rows.length} rows.
        </p>
      ) : null}
    </div>
  );
}

function DocumentViewer({ attachment, onClose }: AttachmentViewerProps) {
  const titleId = useId();
  const tabBaseId = useId();
  const { theme } = useTheme();
  const { opening, openDefault } = useOpenDefault(attachment);
  const isTextKind =
    attachment.kind === "markdown" ||
    attachment.kind === "code" ||
    attachment.kind === "text" ||
    attachment.kind === "csv";
  const [markdownMode, setMarkdownMode] = useState<"preview" | "source">("preview");
  const [reloadKey, setReloadKey] = useState(0);
  const previewTabRef = useRef<HTMLButtonElement>(null);
  const sourceTabRef = useRef<HTMLButtonElement>(null);
  const [textState, setTextState] = useState<{
    key: string;
    loading: boolean;
    text: string;
    error: string | null;
  }>({ key: "", loading: false, text: "", error: null });
  const revision = attachmentRevision(attachment);
  const key = `${attachment.id}:${revision}:${reloadKey}`;

  const pdfSource = useAttachmentObjectUrl(
    attachment.kind === "pdf" ? attachment.id : null,
    attachment.mimeType,
    revision,
  );

  useEffect(() => {
    if (!isTextKind) {
      return;
    }
    let cancelled = false;
    setTextState({ key, loading: true, text: "", error: null });
    api
      .readAttachmentText(attachment.id)
      .then((text) => {
        if (!cancelled) {
          setTextState({ key, loading: false, text, error: null });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setTextState({ key, loading: false, text: "", error: errorMessage(error) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [attachment.id, isTextKind, key]);

  useEffect(() => {
    setMarkdownMode("preview");
  }, [attachment.id, revision]);

  const currentText =
    textState.key === key ? textState : { key, loading: isTextKind, text: "", error: null };
  const panelId = `${tabBaseId}-panel`;
  const previewTabId = `${tabBaseId}-preview-tab`;
  const sourceTabId = `${tabBaseId}-source-tab`;
  const activeTabId = markdownMode === "preview" ? previewTabId : sourceTabId;

  function selectMarkdownMode(next: "preview" | "source") {
    setMarkdownMode(next);
    (next === "preview" ? previewTabRef : sourceTabRef).current?.focus();
  }

  function handleTabKeyDown(current: "preview" | "source") {
    return (event: KeyboardEvent<HTMLButtonElement>) => {
      let next: "preview" | "source" | null = null;
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        next = current === "preview" ? "source" : "preview";
      } else if (event.key === "Home") {
        next = "preview";
      } else if (event.key === "End") {
        next = "source";
      }
      if (!next) {
        return;
      }
      event.preventDefault();
      selectMarkdownMode(next);
    };
  }

  function renderBody() {
    if (attachment.kind === "other") {
      return (
        <div className="flex flex-col items-center justify-center gap-sm py-xl text-center">
          <span className="material-symbols-outlined text-[40px] text-outline" aria-hidden="true">
            {ATTACHMENT_KIND_ICONS.other}
          </span>
          <h3 className="text-title-md font-headline text-on-surface">No preview available</h3>
          <p className="max-w-[420px] text-body-sm text-on-surface-variant">
            StickyDev cannot preview this file type here. Open it with the app set as default on
            your system.
          </p>
          <p className="font-mono text-mono-sm text-on-surface-variant">{attachment.mimeType}</p>
          <button
            type="button"
            className="btn btn-primary mt-xs"
            onClick={() => void openDefault()}
            disabled={opening}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              open_in_new
            </span>
            {opening ? "Opening…" : "Open with default app"}
          </button>
        </div>
      );
    }

    if (attachment.kind === "pdf") {
      if (pdfSource.loading) {
        return <LoadingState label="Loading PDF..." />;
      }
      if (pdfSource.error || !pdfSource.url) {
        return (
          <ErrorState
            message={pdfSource.error ?? "Could not read the PDF data."}
            onRetry={pdfSource.retry}
            extraAction={<RelinkAction attachment={attachment} />}
          />
        );
      }
      return <PdfPreview key={pdfSource.url} url={pdfSource.url} />;
    }

    if (currentText.loading) {
      return <LoadingState label="Loading file..." />;
    }
    if (currentText.error) {
      return (
        <ErrorState
          message={currentText.error}
          onRetry={() => setReloadKey((value) => value + 1)}
          extraAction={<RelinkAction attachment={attachment} />}
        />
      );
    }

    const text = currentText.text;
    if (attachment.kind === "markdown") {
      if (text.length === 0) {
        return <EmptyState message="This file is empty." />;
      }
      return markdownMode === "preview" ? (
        <div className="mx-auto max-w-prose">
          <MarkdownView source={text} theme={theme} />
        </div>
      ) : (
        <div className="mx-auto max-w-3xl">
          <HighlightedCode code={text} language="markdown" theme={theme} />
        </div>
      );
    }

    if (attachment.kind === "code" || attachment.kind === "text") {
      if (text.length === 0) {
        return <EmptyState message="This file is empty." />;
      }
      const language =
        attachment.kind === "code" ? languageForFilename(attachment.originalName) : "text";
      return (
        <div className="mx-auto max-w-3xl">
          <HighlightedCode code={text} language={language} theme={theme} />
        </div>
      );
    }

    if (attachment.kind === "csv") {
      return <CsvPreview text={text} name={attachment.originalName} />;
    }

    return null;
  }

  const isMarkdown = attachment.kind === "markdown";
  const tabClass = (active: boolean) =>
    `rounded-sm px-sm py-xs text-label-sm transition-colors duration-100 ease-out ${
      active ? "bg-primary text-on-primary" : "text-on-surface-variant hover:text-on-surface"
    }`;

  return (
    <Modal open onClose={onClose} labelledBy={titleId} className="w-[896px]">
      <div className="flex max-h-[calc(100vh-36px)] flex-col overflow-hidden rounded-xl bg-surface-container">
        <header className="flex shrink-0 items-center justify-between gap-md border-b border-outline-variant bg-surface-container-low px-lg py-md">
          <div className="flex min-w-0 flex-1 items-center gap-sm">
            <span
              className={`material-symbols-outlined text-[16px] ${attachmentIconClass(attachment.kind)}`}
              aria-hidden="true"
            >
              {ATTACHMENT_KIND_ICONS[attachment.kind]}
            </span>
            <h2
              id={titleId}
              className="truncate text-title-md text-on-surface"
              title={attachment.originalName}
            >
              {attachment.originalName}
            </h2>
            <span className="shrink-0 font-mono text-mono-sm tabular-nums text-on-surface-variant">
              {formatBytes(attachment.sizeBytes)}
            </span>
          </div>

          {isMarkdown ? (
            <div
              role="tablist"
              aria-label="Markdown view mode"
              className="inline-flex shrink-0 items-center gap-xs rounded-md border border-outline-variant bg-surface-container-high p-xs"
            >
              <button
                ref={previewTabRef}
                id={previewTabId}
                type="button"
                role="tab"
                aria-selected={markdownMode === "preview"}
                aria-controls={panelId}
                tabIndex={markdownMode === "preview" ? 0 : -1}
                onClick={() => setMarkdownMode("preview")}
                onKeyDown={handleTabKeyDown("preview")}
                className={tabClass(markdownMode === "preview")}
              >
                Preview
              </button>
              <button
                ref={sourceTabRef}
                id={sourceTabId}
                type="button"
                role="tab"
                aria-selected={markdownMode === "source"}
                aria-controls={panelId}
                tabIndex={markdownMode === "source" ? 0 : -1}
                onClick={() => setMarkdownMode("source")}
                onKeyDown={handleTabKeyDown("source")}
                className={tabClass(markdownMode === "source")}
              >
                Source
              </button>
            </div>
          ) : (
            <span className="shrink-0 rounded-sm border border-outline-variant bg-surface-container-high px-sm py-xs text-label-sm text-on-surface-variant">
              {documentChipLabel(attachment)}
            </span>
          )}

          <div className="flex shrink-0 items-center gap-sm">
            <button
              type="button"
              className={HEADER_BUTTON_CLASS}
              onClick={() => void openDefault()}
              disabled={opening}
              title="Open with the default app on your system"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                open_in_new
              </span>
              <span className="text-label-md">{opening ? "Opening…" : "Open externally"}</span>
            </button>
            <button
              type="button"
              className={CLOSE_BUTTON_CLASS}
              onClick={onClose}
              aria-label="Close document viewer"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                close
              </span>
              <Kbd>Esc</Kbd>
            </button>
          </div>
        </header>

        <div
          id={isMarkdown ? panelId : undefined}
          role={isMarkdown ? "tabpanel" : undefined}
          aria-labelledby={isMarkdown ? activeTabId : undefined}
          className="min-h-0 max-h-[580px] flex-1 overflow-y-auto bg-surface p-xl"
        >
          {renderBody()}
        </div>
      </div>
    </Modal>
  );
}
