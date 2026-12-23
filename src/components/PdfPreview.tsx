import { useEffect, useRef, useState } from "react";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type RenderTask,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

import { errorMessage } from "../lib/errors";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfPreviewProps {
  url: string;
}

function pdfErrorName(error: unknown): string {
  return error instanceof Error ? error.name : "";
}

function isRenderCancellation(error: unknown): boolean {
  const name = pdfErrorName(error);
  return name === "RenderingCancelledException" || name === "AbortException";
}

export function PdfPreview({ url }: PdfPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }
    const measure = () => setContainerWidth(Math.floor(element.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    const controller = new AbortController();

    setDoc(null);
    setStatus("loading");
    setError(null);
    setPageCount(0);
    setPageNumber(1);
    setRendering(false);
    setRenderError(null);

    void (async () => {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
          throw new Error("Could not read the PDF data.");
        }
        const buffer = await response.arrayBuffer();
        if (cancelled) {
          return;
        }
        loadingTask = getDocument({ data: new Uint8Array(buffer) });
        if (cancelled) {
          void loadingTask.destroy().catch(() => {});
          return;
        }
        const loaded = await loadingTask.promise;
        if (cancelled) {
          return;
        }
        setDoc(loaded);
        setPageCount(loaded.numPages);
        setStatus("ready");
      } catch (caught) {
        if (cancelled || isRenderCancellation(caught)) {
          return;
        }
        const name = pdfErrorName(caught);
        if (name === "PasswordException") {
          setError(
            "This PDF is password protected and cannot be previewed here. Use Open externally to open it with the default app.",
          );
        } else if (name === "InvalidPDFException") {
          setError("This PDF could not be opened. The file may be damaged or not a valid PDF.");
        } else {
          setError(errorMessage(caught));
        }
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      }
    };
  }, [url, reloadKey]);

  useEffect(() => {
    if (!doc || status !== "ready" || containerWidth <= 0) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    let cancelled = false;
    let task: RenderTask | null = null;
    setRendering(true);
    setRenderError(null);

    void (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) {
          return;
        }
        const baseViewport = page.getViewport({ scale: 1 });
        const fitWidth = Math.max(120, containerWidth - 2);
        const scale = fitWidth / baseViewport.width;
        const viewport = page.getViewport({ scale });
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);
        const cssWidth = Math.max(1, Math.floor(viewport.width));
        const cssHeight = Math.max(1, Math.floor(viewport.height));
        canvas.width = Math.floor(cssWidth * outputScale);
        canvas.height = Math.floor(cssHeight * outputScale);
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;
        task = page.render({
          canvas,
          viewport,
          transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
        });
        await task.promise;
        if (cancelled) {
          return;
        }
        setRendering(false);
        page.cleanup();
      } catch (caught) {
        if (cancelled || isRenderCancellation(caught)) {
          return;
        }
        setRenderError(errorMessage(caught));
        setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      if (task) {
        try {
          task.cancel();
        } catch {
          // The render task may already have completed.
        }
      }
    };
  }, [doc, status, containerWidth, pageNumber]);

  function retry() {
    setReloadKey((value) => value + 1);
  }

  return (
    <div ref={containerRef} className="flex min-h-[260px] w-full flex-col gap-md">
      {status === "loading" ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-sm py-xl text-center">
          <span
            className="h-5 w-5 animate-spin rounded-full border-2 border-outline-variant border-t-primary"
            aria-hidden="true"
          />
          <p role="status" className="text-body-sm text-on-surface-variant">
            Loading PDF...
          </p>
        </div>
      ) : status === "error" ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-sm py-xl text-center">
          <span className="material-symbols-outlined text-[32px] text-error" aria-hidden="true">
            error
          </span>
          <h3 className="text-title-sm font-headline text-on-surface">
            Could not preview this PDF
          </h3>
          <p role="alert" className="max-w-[440px] text-body-sm text-on-surface-variant">
            {error}
          </p>
          <button type="button" className="btn btn-secondary mt-xs" onClick={retry}>
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              refresh
            </span>
            Retry
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-sm">
            <div className="flex items-center gap-xs rounded-md border border-outline-variant bg-surface-container-low p-xs">
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPageNumber((current) => Math.max(1, current - 1))}
                disabled={pageNumber <= 1}
                aria-label="Previous page"
                title="Previous page"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  chevron_left
                </span>
              </button>
              <span
                aria-live="polite"
                className="px-sm font-mono text-mono-sm tabular-nums text-on-surface"
              >
                Page {pageNumber} of {pageCount}
              </span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPageNumber((current) => Math.min(pageCount, current + 1))}
                disabled={pageNumber >= pageCount}
                aria-label="Next page"
                title="Next page"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  chevron_right
                </span>
              </button>
            </div>
            <span className="font-mono text-mono-sm text-on-surface-variant" aria-live="polite">
              {rendering ? "Rendering page..." : "Fit to width"}
            </span>
          </div>

          {renderError ? (
            <div className="flex flex-col items-center justify-center gap-sm py-xl text-center">
              <span className="material-symbols-outlined text-[32px] text-error" aria-hidden="true">
                error
              </span>
              <h3 className="text-title-sm font-headline text-on-surface">
                Could not render this page
              </h3>
              <p role="alert" className="max-w-[440px] text-body-sm text-on-surface-variant">
                {renderError}
              </p>
              <button type="button" className="btn btn-secondary mt-xs" onClick={retry}>
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  refresh
                </span>
                Retry
              </button>
            </div>
          ) : (
            <div className="flex justify-center" aria-busy={rendering}>
              <canvas
                ref={canvasRef}
                role="img"
                aria-label={`PDF page ${pageNumber} of ${pageCount}`}
                className={`block rounded-sm border border-outline-variant bg-white shadow-sm transition-opacity duration-100 ease-out ${
                  rendering ? "opacity-70" : "opacity-100"
                }`}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
