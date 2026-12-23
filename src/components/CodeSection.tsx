import { useEffect, useRef, useState, type ChangeEvent } from "react";

import { useReorder, type ReorderDropProps, type ReorderHandleProps } from "../hooks/useReorder";
import { copyText } from "../lib/clipboard";
import { errorMessage } from "../lib/errors";
import { highlightCode, plainCode } from "../lib/highlight";
import { showNotice } from "../lib/notice";
import { useTheme } from "../state/theme";
import { useWorkspace } from "../state/workspace";
import { CODE_LANGUAGES, type CodeBlock, type Note, type Theme } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { StickyVisibilityToggle } from "./StickyVisibilityToggle";

interface CodeSectionProps {
  note: Note;
}

interface CodePreviewProps {
  code: string;
  language: string;
  theme: Theme;
}

function CodePreview({ code, language, theme }: CodePreviewProps) {
  const [rendered, setRendered] = useState<{
    code: string;
    language: string;
    theme: Theme;
    html: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    highlightCode(code, language, theme)
      .then((html) => {
        if (!cancelled) {
          setRendered({ code, language, theme, html });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRendered({ code, language, theme, html: plainCode(code) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [code, language, theme]);

  if (code.length === 0) {
    return (
      <div className="px-md py-lg text-center text-body-sm text-on-surface-variant">
        No code in this snippet yet. Choose Edit to add some.
      </div>
    );
  }

  const matches =
    rendered !== null &&
    rendered.code === code &&
    rendered.language === language &&
    rendered.theme === theme;
  const html = matches ? rendered.html : plainCode(code);

  return (
    <div
      className="code-scroll bg-surface-container-lowest"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

interface CodeBlockCardProps {
  block: CodeBlock;
  theme: Theme;
  editing: boolean;
  dragging: boolean;
  dropTarget: boolean;
  dragHandleProps: ReorderHandleProps;
  dropProps: ReorderDropProps;
  onToggleEdit: () => void;
  onUpdate: (
    id: number,
    patch: { title?: string; language?: string; code?: string; showOnSticky?: boolean },
    immediate?: boolean,
  ) => void;
  onFlush: (id: number) => void;
  onRequestDelete: (block: CodeBlock) => void;
}

function blockName(block: CodeBlock): string {
  const title = block.title.trim();
  if (title.length > 0) {
    return title;
  }
  const languageLabel =
    CODE_LANGUAGES.find((language) => language.value === block.language)?.label ?? block.language;
  return `${languageLabel} code snippet`;
}

function CodeBlockCard({
  block,
  theme,
  editing,
  dragging,
  dropTarget,
  dragHandleProps,
  dropProps,
  onToggleEdit,
  onUpdate,
  onFlush,
  onRequestDelete,
}: CodeBlockCardProps) {
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const copiedTimer = useRef<number | null>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (editing) {
      editorRef.current?.focus();
    }
  }, [editing]);

  useEffect(() => {
    return () => {
      if (copiedTimer.current !== null) {
        window.clearTimeout(copiedTimer.current);
      }
    };
  }, []);

  async function handleCopy() {
    const error = await copyText(block.code);
    if (error) {
      showNotice(error, 4200);
      return;
    }
    setCopied(true);
    showNotice("Code copied to clipboard.");
    if (copiedTimer.current !== null) {
      window.clearTimeout(copiedTimer.current);
    }
    copiedTimer.current = window.setTimeout(() => {
      setCopied(false);
      copiedTimer.current = null;
    }, 1600);
  }

  const languageLabel =
    CODE_LANGUAGES.find((language) => language.value === block.language)?.label ?? block.language;
  const displayTitle = block.title.trim();
  const snippetName = displayTitle.length > 0 ? displayTitle : `${languageLabel} code snippet`;
  const isCollapsed = collapsed && !editing;

  function handleCollapseToggle() {
    if (editing) {
      onFlush(block.id);
      onToggleEdit();
      setCollapsed(true);
      return;
    }
    setCollapsed((value) => !value);
  }

  return (
    <div
      {...dropProps}
      className={`overflow-hidden rounded-md border bg-surface-container-low transition-colors duration-100 ease-out ${
        dropTarget
          ? "border-primary ring-2 ring-primary ring-offset-2 ring-offset-background"
          : "border-outline-variant"
      } ${dragging ? "opacity-60" : ""}`}
    >
      <div
        className={`flex flex-wrap items-center justify-between gap-sm bg-surface-container px-sm py-xs ${
          isCollapsed ? "" : "border-b border-outline-variant"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-xs">
          <button
            {...dragHandleProps}
            className="icon-btn shrink-0 cursor-grab active:cursor-grabbing"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              drag_indicator
            </span>
          </button>
          <button
            type="button"
            className="icon-btn shrink-0"
            onClick={handleCollapseToggle}
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? `Expand ${snippetName}` : `Collapse ${snippetName}`}
            title={isCollapsed ? "Expand snippet" : "Collapse snippet"}
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              {isCollapsed ? "expand_more" : "expand_less"}
            </span>
          </button>
          <label htmlFor={`code-title-${block.id}`} className="sr-only">
            Code title
          </label>
          <input
            id={`code-title-${block.id}`}
            type="text"
            value={block.title}
            onChange={(event) => onUpdate(block.id, { title: event.target.value }, false)}
            onBlur={() => onFlush(block.id)}
            maxLength={120}
            autoComplete="off"
            spellCheck={false}
            placeholder="Code title (optional)"
            className="field min-w-0 flex-1"
          />
          <label htmlFor={`code-language-${block.id}`} className="sr-only">
            Code language
          </label>
          <select
            id={`code-language-${block.id}`}
            value={block.language}
            onChange={(event: ChangeEvent<HTMLSelectElement>) =>
              onUpdate(block.id, { language: event.target.value }, true)
            }
            className="shrink-0 rounded-sm border border-outline-variant bg-surface-container-low px-sm py-1 text-label-md text-on-surface"
          >
            {CODE_LANGUAGES.map((language) => (
              <option key={language.value} value={language.value}>
                {language.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex shrink-0 items-center gap-xs">
          <StickyVisibilityToggle
            visible={block.showOnSticky}
            itemName={snippetName}
            onToggle={() => onUpdate(block.id, { showOnSticky: !block.showOnSticky }, true)}
          />
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              void handleCopy();
            }}
            disabled={block.code.length === 0}
            aria-label={copied ? "Code copied" : `Copy code from ${snippetName}`}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              {copied ? "check" : "content_copy"}
            </span>
            {copied ? "Copied" : "Copy"}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onToggleEdit}
            aria-pressed={editing}
            aria-label={editing ? `Finish editing ${snippetName}` : `Edit ${snippetName}`}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              {editing ? "check" : "edit"}
            </span>
            {editing ? "Done" : "Edit"}
          </button>
          <button
            type="button"
            className="icon-btn hover:text-error"
            onClick={() => onRequestDelete(block)}
            aria-label={`Delete ${snippetName}`}
            title="Delete code snippet"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              delete
            </span>
          </button>
        </div>
      </div>

      {isCollapsed ? null : editing ? (
        <textarea
          ref={editorRef}
          value={block.code}
          onChange={(event) => onUpdate(block.id, { code: event.target.value }, false)}
          onBlur={() => onFlush(block.id)}
          maxLength={200000}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-label={`Code for ${snippetName}`}
          placeholder="Paste or write code..."
          className="block min-h-[160px] w-full resize-y bg-surface-container-lowest p-md font-mono text-mono-md text-on-surface focus-visible:outline-offset-[-2px]"
        />
      ) : (
        <CodePreview code={block.code} language={block.language} theme={theme} />
      )}
    </div>
  );
}

export function CodeSection({ note }: CodeSectionProps) {
  const {
    codeBlocks,
    createCodeBlock,
    updateCodeBlock,
    flushCodeBlock,
    deleteCodeBlock,
    reorderCodeBlocks,
  } = useWorkspace();
  const { theme } = useTheme();

  const blocks = codeBlocks
    .filter((block) => block.noteId === note.id)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const reorder = useReorder({
    items: blocks,
    nameOf: blockName,
    noun: "code snippet",
    apply: (ids) => reorderCodeBlocks(note.id, ids),
  });

  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<CodeBlock | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleAdd() {
    setAdding(true);
    setAddError(null);
    try {
      const created = await createCodeBlock(note.id, "typescript", "");
      setEditingId(created.id);
    } catch (error) {
      setAddError(errorMessage(error));
    } finally {
      setAdding(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    const targetId = deleteTarget.id;
    try {
      await deleteCodeBlock(targetId);
      setEditingId((current) => (current === targetId ? null : current));
      setDeleteTarget(null);
      showNotice("Code snippet deleted.");
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section aria-labelledby="code-heading" className="flex flex-col gap-sm">
      <div className="flex items-center justify-between gap-sm">
        <h3 id="code-heading" className="text-title-md font-headline text-on-surface">
          {blocks.length > 1 ? "Code snippets" : "Code snippet"}
        </h3>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => void handleAdd()}
          disabled={adding}
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            add
          </span>
          {adding ? "Adding…" : "Add block"}
        </button>
      </div>

      {addError ? (
        <p role="alert" className="text-body-sm text-error">
          {addError}
        </p>
      ) : null}

      {blocks.length === 0 ? (
        <div className="flex flex-col items-center gap-sm rounded-md border border-dashed border-outline-variant bg-surface-container-low px-md py-lg text-center">
          <span className="material-symbols-outlined text-[28px] text-outline" aria-hidden="true">
            code
          </span>
          <h4 className="text-title-sm font-headline text-on-surface">No code snippets yet</h4>
          <p className="max-w-[380px] text-body-sm text-on-surface-variant">
            Keep a reusable snippet, query, or shell command next to this note with syntax
            highlighting and one-click copy.
          </p>
          <button
            type="button"
            className="btn btn-primary mt-xs"
            onClick={() => void handleAdd()}
            disabled={adding}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              add
            </span>
            {adding ? "Adding…" : "Add first block"}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-md">
          {blocks.map((block) => (
            <CodeBlockCard
              key={block.id}
              block={block}
              theme={theme}
              editing={editingId === block.id}
              dragging={reorder.isDragging(block)}
              dropTarget={reorder.isDropTarget(block)}
              dragHandleProps={reorder.dragHandleProps(block)}
              dropProps={reorder.dropProps(block)}
              onToggleEdit={() =>
                setEditingId((current) => (current === block.id ? null : block.id))
              }
              onUpdate={updateCodeBlock}
              onFlush={flushCodeBlock}
              onRequestDelete={(target) => {
                setDeleteError(null);
                setDeleteTarget(target);
              }}
            />
          ))}
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this code snippet?"
        description={
          deleteTarget?.title.trim()
            ? `This permanently deletes "${deleteTarget.title.trim()}" from this note. This cannot be undone.`
            : "This permanently deletes the code snippet from this note. This cannot be undone."
        }
        confirmLabel="Delete snippet"
        tone="danger"
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={() => {
          void confirmDelete();
        }}
      />
    </section>
  );
}
