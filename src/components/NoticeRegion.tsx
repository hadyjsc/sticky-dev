import { useNoticeMessage } from "../lib/notice";

export function NoticeRegion() {
  const message = useNoticeMessage();
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none fixed bottom-lg left-1/2 z-50 w-max max-w-[min(480px,calc(100vw-48px))] -translate-x-1/2"
    >
      {message ? (
        <div className="rounded-md border border-outline-variant bg-surface-container-highest px-md py-sm text-body-sm text-on-surface shadow-md">
          {message}
        </div>
      ) : null}
    </div>
  );
}
