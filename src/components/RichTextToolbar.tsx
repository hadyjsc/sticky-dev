import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { TableMap, findCellPos, findTable, rowIsHeader, selectedRect } from "@tiptap/pm/tables";
import type { Editor } from "@tiptap/react";

import { isAllowedExternalUrl } from "../lib/links";
import { Modal } from "./Modal";

interface RichTextToolbarProps {
  editor: Editor;
  controlsId: string;
  label: string;
}

const SYMBOLS: { symbol: string; name: string }[] = [
  { symbol: "✓", name: "check mark" },
  { symbol: "✗", name: "cross mark" },
  { symbol: "→", name: "right arrow" },
  { symbol: "←", name: "left arrow" },
  { symbol: "•", name: "bullet" },
  { symbol: "★", name: "star" },
  { symbol: "⚠", name: "warning sign" },
  { symbol: "ℹ", name: "information" },
  { symbol: "✅", name: "check mark button" },
  { symbol: "❌", name: "cross mark button" },
  { symbol: "📌", name: "pushpin" },
  { symbol: "🔗", name: "link" },
  { symbol: "💡", name: "light bulb" },
  { symbol: "📝", name: "memo" },
];

interface LinkRange {
  from: number;
  to: number;
  text: string;
  href: string;
}

interface LinkTarget {
  from: number;
  to: number;
  text: string;
  href: string;
  hasLink: boolean;
}

function findSelectedLink(editor: Editor): LinkRange | null {
  const { from, to, empty } = editor.state.selection;
  const segments: LinkRange[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText) {
      return true;
    }
    const mark = node.marks.find((item) => item.type.name === "link");
    if (mark) {
      segments.push({
        from: pos,
        to: pos + node.nodeSize,
        text: node.text ?? "",
        href: String(mark.attrs.href ?? ""),
      });
    }
    return false;
  });
  const index = segments.findIndex((segment) =>
    empty ? from >= segment.from && from <= segment.to : from < segment.to && to > segment.from,
  );
  if (index === -1) {
    return null;
  }
  const href = segments[index].href;
  let first = index;
  let last = index;
  while (
    first > 0 &&
    segments[first - 1].to === segments[first].from &&
    segments[first - 1].href === href
  ) {
    first -= 1;
  }
  while (
    last < segments.length - 1 &&
    segments[last + 1].from === segments[last].to &&
    segments[last + 1].href === href
  ) {
    last += 1;
  }
  const start = segments[first].from;
  const end = segments[last].to;
  return {
    from: start,
    to: end,
    text: editor.state.doc.textBetween(start, end, ""),
    href,
  };
}

function currentLinkTarget(editor: Editor): LinkTarget {
  const found = findSelectedLink(editor);
  if (found) {
    return { ...found, hasLink: true };
  }
  const { from, to, empty } = editor.state.selection;
  return {
    from,
    to,
    text: empty ? "" : editor.state.doc.textBetween(from, to, " "),
    href: "",
    hasLink: false,
  };
}

function normalizeLinkUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "";
  }
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

interface ColumnMergeRange {
  anchorCell: number;
  headCell: number;
}

function currentColumnMergeRange(editor: Editor): ColumnMergeRange | null {
  const { state } = editor;
  const table = findTable(state.selection.$from);
  if (!table) {
    return null;
  }
  const cell = findCellPos(state.doc, state.selection.from);
  if (!cell) {
    return null;
  }
  const map = TableMap.get(table.node);
  const rect = map.findCell(cell.pos - table.start);
  const top = map.positionAt(0, rect.left, table.node);
  const bottom = map.positionAt(map.height - 1, rect.left, table.node);
  if (top === bottom) {
    return null;
  }
  return {
    anchorCell: table.start + top,
    headCell: table.start + bottom,
  };
}

interface HeaderColumnCell {
  pos: number;
  attrs: Record<string, unknown>;
  isHeader: boolean;
}

interface HeaderColumnState {
  active: boolean;
  cells: HeaderColumnCell[];
}

function currentHeaderColumn(editor: Editor): HeaderColumnState | null {
  const table = findTable(editor.state.selection.$from);
  if (!table) {
    return null;
  }
  const { map, table: tableNode, tableStart, left, right } = selectedRect(editor.state);
  const top = rowIsHeader(map, tableNode, 0) ? 1 : 0;
  if (top >= map.height) {
    return { active: false, cells: [] };
  }
  const headerType = editor.schema.nodes.tableHeader;
  const seen = new Set<number>();
  const cells: HeaderColumnCell[] = [];
  for (let col = left; col < right; col += 1) {
    for (let row = top; row < map.height; row += 1) {
      const offset = map.map[row * map.width + col];
      if (seen.has(offset)) {
        continue;
      }
      if (map.findCell(offset).top < top) {
        continue;
      }
      const node = tableNode.nodeAt(offset);
      if (!node) {
        continue;
      }
      seen.add(offset);
      cells.push({
        pos: tableStart + offset,
        attrs: node.attrs,
        isHeader: node.type === headerType,
      });
    }
  }
  return {
    active: cells.length > 0 && cells.every((cell) => cell.isHeader),
    cells,
  };
}

function toggleHeaderColumn(editor: Editor) {
  const column = currentHeaderColumn(editor);
  if (!column || column.cells.length === 0) {
    return;
  }
  const targetType = column.active
    ? editor.schema.nodes.tableCell
    : editor.schema.nodes.tableHeader;
  const tr = editor.state.tr;
  for (const cell of column.cells) {
    tr.setNodeMarkup(cell.pos, targetType, cell.attrs);
  }
  editor.view.dispatch(tr.scrollIntoView());
}

interface LinkDialogProps {
  editor: Editor;
  open: boolean;
  onClose: () => void;
}

function LinkDialog({ editor, open, onClose }: LinkDialogProps) {
  const titleId = useId();
  const textId = useId();
  const urlId = useId();
  const [target, setTarget] = useState<LinkTarget | null>(null);
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const next = currentLinkTarget(editor);
    setTarget(next);
    setText(next.text);
    setUrl(next.href);
    setError(null);
  }, [open, editor]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target) {
      return;
    }
    const linkText = text.trim();
    if (linkText.length === 0) {
      setError("Enter the text to display for this link.");
      return;
    }
    const normalized = normalizeLinkUrl(url);
    if (normalized.length === 0) {
      setError("Enter a link address.");
      return;
    }
    if (!isAllowedExternalUrl(normalized)) {
      setError("Enter an http, https, or mailto link address.");
      return;
    }
    const currentSelected =
      target.from !== target.to ? editor.state.doc.textBetween(target.from, target.to, "") : "";
    const chain = editor.chain().focus();
    if (target.from === target.to) {
      chain
        .insertContentAt(target.from, {
          type: "text",
          text: linkText,
          marks: [{ type: "link", attrs: { href: normalized } }],
        })
        .run();
    } else if (currentSelected === linkText) {
      chain
        .setTextSelection({ from: target.from, to: target.to })
        .extendMarkRange("link")
        .setLink({ href: normalized })
        .run();
    } else {
      chain
        .insertContentAt(
          { from: target.from, to: target.to },
          {
            type: "text",
            text: linkText,
            marks: [{ type: "link", attrs: { href: normalized } }],
          },
        )
        .run();
    }
    onClose();
    window.requestAnimationFrame(() => {
      if (!editor.isDestroyed) {
        editor.commands.focus();
      }
    });
  }

  function handleRemoveLink() {
    if (!target?.hasLink) {
      return;
    }
    editor
      .chain()
      .focus()
      .setTextSelection({ from: target.from, to: target.to })
      .extendMarkRange("link")
      .unsetLink()
      .run();
    onClose();
    window.requestAnimationFrame(() => {
      if (!editor.isDestroyed) {
        editor.commands.focus();
      }
    });
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className="w-[440px] max-w-[calc(100vw-32px)]"
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col">
        <div className="flex items-center justify-between gap-sm border-b border-outline-variant px-md py-sm">
          <div className="flex min-w-0 items-center gap-sm">
            <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">
              link
            </span>
            <h2 id={titleId} className="truncate text-title-md font-headline text-on-surface">
              {target?.hasLink ? "Edit link" : "Insert link"}
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn shrink-0"
            onClick={onClose}
            aria-label="Close link dialog"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        <div className="flex flex-col gap-sm px-md py-md">
          <div className="flex flex-col gap-1">
            <label htmlFor={textId} className="text-label-md text-on-surface">
              Text to display
            </label>
            <input
              id={textId}
              name="link-text"
              type="text"
              value={text}
              onChange={(event) => setText(event.target.value)}
              autoFocus
              autoComplete="off"
              maxLength={300}
              className="field"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={urlId} className="text-label-md text-on-surface">
              Link address
            </label>
            <input
              id={urlId}
              name="link-url"
              type="text"
              inputMode="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://example.com"
              autoComplete="off"
              spellCheck={false}
              className="field"
            />
          </div>
          <p className="text-body-sm text-on-surface-variant">
            Only http, https, and mailto links can open.
          </p>
          {error ? (
            <p
              role="alert"
              className="rounded-sm border border-error bg-error-container px-sm py-xs text-body-sm text-on-error-container"
            >
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-sm border-t border-outline-variant px-md py-sm">
          {target?.hasLink ? (
            <button
              type="button"
              className="btn btn-ghost mr-auto text-error hover:text-error"
              onClick={handleRemoveLink}
            >
              Remove link
            </button>
          ) : null}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            {target?.hasLink ? "Update link" : "Insert link"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function RichTextToolbar({ editor, controlsId, label }: RichTextToolbarProps) {
  const symbolButtonRef = useRef<HTMLButtonElement>(null);
  const tableButtonRef = useRef<HTMLButtonElement>(null);
  const [symbolsOpen, setSymbolsOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [tableRows, setTableRows] = useState("3");
  const [tableCols, setTableCols] = useState("3");
  const [tableHeader, setTableHeader] = useState(true);
  const [tableHeaderColumn, setTableHeaderColumn] = useState(false);
  const tablePanelId = `${controlsId}-table`;
  const symbolPanelId = `${controlsId}-symbols`;

  const headingValue = editor.isActive("heading", { level: 1 })
    ? "1"
    : editor.isActive("heading", { level: 2 })
      ? "2"
      : editor.isActive("heading", { level: 3 })
        ? "3"
        : "paragraph";
  const inTaskList = editor.isActive("taskList");
  const inList = editor.isActive("bulletList") || editor.isActive("orderedList") || inTaskList;
  const listItemType = inTaskList ? "taskItem" : "listItem";
  const inTable = editor.isActive("table");
  const columnMergeRange = inTable ? currentColumnMergeRange(editor) : null;
  const headerColumn = inTable ? currentHeaderColumn(editor) : null;
  const canToggleHeaderColumn = (headerColumn?.cells.length ?? 0) > 0;
  const canMergeCells = inTable && editor.can().chain().focus().mergeCells().run();
  const canSplitCell = inTable && editor.can().chain().focus().splitCell().run();
  const canUndo = editor.can().chain().focus().undo().run();
  const canRedo = editor.can().chain().focus().redo().run();
  const canIndent = inList && editor.can().chain().focus().sinkListItem(listItemType).run();
  const canOutdent = inList && editor.can().chain().focus().liftListItem(listItemType).run();

  function buttonClass(active = false): string {
    return `btn btn-ghost ${active ? "bg-surface-container-high text-on-surface" : ""}`;
  }

  function applyHeading(value: string) {
    if (value === "paragraph") {
      editor.chain().focus().setParagraph().run();
      return;
    }
    const level = Number(value) as 1 | 2 | 3;
    editor.chain().focus().setHeading({ level }).run();
  }

  function handleSymbol(symbol: string) {
    setSymbolsOpen(false);
    editor.chain().focus().insertContent(symbol).run();
  }

  function handleInsertTable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTableOpen(false);
    editor
      .chain()
      .focus()
      .insertTable({
        rows: clampNumber(Number(tableRows), 1, 10),
        cols: clampNumber(Number(tableCols), 1, 8),
        withHeaderRow: tableHeader,
      })
      .run();
    if (tableHeaderColumn) {
      toggleHeaderColumn(editor);
    }
  }

  function closeSymbolsOnEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      setSymbolsOpen(false);
      symbolButtonRef.current?.focus();
    }
  }

  function closeTableOnEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      setTableOpen(false);
      tableButtonRef.current?.focus();
    }
  }

  return (
    <div className="flex flex-col gap-xs">
      <div
        role="toolbar"
        aria-label={label}
        aria-controls={controlsId}
        className="flex flex-wrap items-center gap-xs"
      >
        <label htmlFor={`${controlsId}-style`} className="sr-only">
          Text style
        </label>
        <select
          id={`${controlsId}-style`}
          aria-label="Text style"
          value={headingValue}
          onChange={(event) => applyHeading(event.target.value)}
          title="Choose paragraph or heading style"
          className="field h-7 w-auto min-w-[132px] py-0.5 text-label-md"
        >
          <option value="paragraph">Paragraph</option>
          <option value="1">Heading 1</option>
          <option value="2">Heading 2</option>
          <option value="3">Heading 3</option>
        </select>

        <span aria-hidden="true" className="mx-0.5 hidden h-4 w-px bg-outline-variant sm:block" />

        <button
          type="button"
          className={buttonClass(editor.isActive("bold"))}
          onClick={() => editor.chain().focus().toggleBold().run()}
          aria-label="Bold"
          aria-pressed={editor.isActive("bold")}
          title="Bold"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            format_bold
          </span>
        </button>
        <button
          type="button"
          className={buttonClass(editor.isActive("italic"))}
          onClick={() => editor.chain().focus().toggleItalic().run()}
          aria-label="Italic"
          aria-pressed={editor.isActive("italic")}
          title="Italic"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            format_italic
          </span>
        </button>
        <button
          type="button"
          className={buttonClass(editor.isActive("underline"))}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
          aria-label="Underline"
          aria-pressed={editor.isActive("underline")}
          title="Underline"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            format_underlined
          </span>
        </button>
        <button
          type="button"
          className={buttonClass(editor.isActive("strike"))}
          onClick={() => editor.chain().focus().toggleStrike().run()}
          aria-label="Strikethrough"
          aria-pressed={editor.isActive("strike")}
          title="Strikethrough"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            strikethrough_s
          </span>
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}
          aria-label="Clear formatting"
          title="Clear formatting and reset to plain paragraphs"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            format_clear
          </span>
        </button>

        <span aria-hidden="true" className="mx-0.5 hidden h-4 w-px bg-outline-variant sm:block" />

        <button
          type="button"
          className={buttonClass(editor.isActive("bulletList"))}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          aria-label="Bullet list"
          aria-pressed={editor.isActive("bulletList")}
          title="Bullet list"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            format_list_bulleted
          </span>
        </button>
        <button
          type="button"
          className={buttonClass(editor.isActive("orderedList"))}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          aria-label="Numbered list"
          aria-pressed={editor.isActive("orderedList")}
          title="Numbered list"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            format_list_numbered
          </span>
        </button>
        <button
          type="button"
          className={buttonClass(editor.isActive("taskList"))}
          onClick={() => editor.chain().focus().toggleTaskList().run()}
          aria-label="Checklist"
          aria-pressed={editor.isActive("taskList")}
          title="Checklist"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            checklist
          </span>
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => editor.chain().focus().liftListItem(listItemType).run()}
          disabled={!canOutdent}
          aria-label="Decrease indent"
          title="Move the list item back one level"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            format_indent_decrease
          </span>
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => editor.chain().focus().sinkListItem(listItemType).run()}
          disabled={!canIndent}
          aria-label="Increase indent"
          title="Move the list item one level deeper"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            format_indent_increase
          </span>
        </button>

        <span aria-hidden="true" className="mx-0.5 hidden h-4 w-px bg-outline-variant sm:block" />

        <button
          ref={tableButtonRef}
          type="button"
          className={buttonClass(tableOpen)}
          onClick={() => {
            setSymbolsOpen(false);
            setTableOpen((open) => !open);
          }}
          aria-expanded={tableOpen}
          aria-controls={tablePanelId}
          aria-label="Insert table"
          title="Insert a table"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            table
          </span>
        </button>
        <button
          type="button"
          className={buttonClass(editor.isActive("link"))}
          onClick={() => {
            setSymbolsOpen(false);
            setTableOpen(false);
            setLinkOpen(true);
          }}
          aria-label="Insert link"
          aria-haspopup="dialog"
          title="Insert or edit a hyperlink"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            link
          </span>
        </button>
        <button
          ref={symbolButtonRef}
          type="button"
          className={buttonClass(symbolsOpen)}
          onClick={() => {
            setTableOpen(false);
            setSymbolsOpen((open) => !open);
          }}
          aria-expanded={symbolsOpen}
          aria-controls={symbolPanelId}
          aria-label="Insert symbol"
          title="Insert a symbol or icon"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            sentiment_satisfied
          </span>
        </button>

        <span aria-hidden="true" className="mx-0.5 hidden h-4 w-px bg-outline-variant sm:block" />

        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => editor.chain().focus().undo().run()}
          disabled={!canUndo}
          aria-label="Undo"
          title="Undo"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            undo
          </span>
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => editor.chain().focus().redo().run()}
          disabled={!canRedo}
          aria-label="Redo"
          title="Redo"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            redo
          </span>
        </button>
      </div>

      {inTable ? (
        <div
          role="group"
          aria-label="Table actions"
          className="flex flex-wrap items-center gap-xs rounded-md border border-outline-variant bg-surface-container-low p-xs"
        >
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => editor.chain().focus().addRowAfter().run()}
            aria-label="Add row below"
            title="Add row below"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              add_row_below
            </span>
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => editor.chain().focus().addColumnAfter().run()}
            aria-label="Add column right"
            title="Add column right"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              add_column_right
            </span>
          </button>
          <button
            type="button"
            className="btn btn-ghost text-error hover:text-error"
            onClick={() => editor.chain().focus().deleteRow().run()}
            aria-label="Delete row"
            title="Delete row"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              table_rows
            </span>
          </button>
          <button
            type="button"
            className="btn btn-ghost text-error hover:text-error"
            onClick={() => editor.chain().focus().deleteColumn().run()}
            aria-label="Delete column"
            title="Delete column"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              view_column
            </span>
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              if (!columnMergeRange) {
                return;
              }
              editor.chain().focus().setCellSelection(columnMergeRange).mergeCells().run();
            }}
            disabled={!columnMergeRange}
            aria-label="Merge column"
            title="Merge all cells in this column"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              combine_columns
            </span>
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => editor.chain().focus().mergeCells().run()}
            disabled={!canMergeCells}
            aria-label="Merge cells"
            title="Merge selected cells"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              cell_merge
            </span>
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => editor.chain().focus().splitCell().run()}
            disabled={!canSplitCell}
            aria-label="Split cell"
            title="Split merged cell back into cells"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              vertical_split
            </span>
          </button>
          <button
            type="button"
            className={buttonClass(headerColumn?.active ?? false)}
            onClick={() => toggleHeaderColumn(editor)}
            disabled={!canToggleHeaderColumn}
            aria-label="Header column"
            aria-pressed={headerColumn?.active ?? false}
            title="Make the selected column a header column, or return it to body cells"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              view_week
            </span>
          </button>
          <button
            type="button"
            className="btn btn-ghost text-error hover:text-error"
            onClick={() => editor.chain().focus().deleteTable().run()}
            aria-label="Delete table"
            title="Delete table"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              delete
            </span>
          </button>
        </div>
      ) : null}

      {tableOpen ? (
        <form
          id={tablePanelId}
          role="group"
          aria-label="Insert table"
          noValidate
          onSubmit={handleInsertTable}
          onKeyDown={closeTableOnEscape}
          className="flex flex-wrap items-end gap-sm rounded-md border border-outline-variant bg-surface-container-low p-sm"
        >
          <div className="flex flex-col gap-1">
            <label htmlFor={`${controlsId}-table-rows`} className="text-label-sm text-on-surface">
              Rows
            </label>
            <input
              id={`${controlsId}-table-rows`}
              type="number"
              min={1}
              max={10}
              value={tableRows}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setTableRows(event.target.value)}
              className="field w-20"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${controlsId}-table-cols`} className="text-label-sm text-on-surface">
              Columns
            </label>
            <input
              id={`${controlsId}-table-cols`}
              type="number"
              min={1}
              max={8}
              value={tableCols}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setTableCols(event.target.value)}
              className="field w-20"
            />
          </div>
          <label className="flex h-7 items-center gap-xs text-body-sm text-on-surface">
            <input
              type="checkbox"
              checked={tableHeader}
              onChange={(event) => setTableHeader(event.target.checked)}
            />
            Header row
          </label>
          <label className="flex h-7 items-center gap-xs text-body-sm text-on-surface">
            <input
              type="checkbox"
              checked={tableHeaderColumn}
              onChange={(event) => setTableHeaderColumn(event.target.checked)}
            />
            Header column
          </label>
          <div className="ml-auto flex items-center gap-xs">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setTableOpen(false);
                tableButtonRef.current?.focus();
              }}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Insert table
            </button>
          </div>
        </form>
      ) : null}

      {symbolsOpen ? (
        <div
          id={symbolPanelId}
          role="group"
          aria-label="Insert a symbol"
          onKeyDown={closeSymbolsOnEscape}
          className="flex flex-wrap items-center gap-xs rounded-md border border-outline-variant bg-surface-container-low p-xs"
        >
          {SYMBOLS.map((item) => (
            <button
              key={item.symbol}
              type="button"
              onClick={() => handleSymbol(item.symbol)}
              aria-label={`Insert ${item.name}`}
              title={`Insert ${item.name}`}
              className="inline-flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-sm border border-outline-variant bg-surface-container px-xs text-body-md text-on-surface transition-colors duration-100 ease-out hover:border-outline hover:bg-surface-container-high focus-visible:border-primary"
            >
              <span aria-hidden="true">{item.symbol}</span>
            </button>
          ))}
        </div>
      ) : null}

      <LinkDialog editor={editor} open={linkOpen} onClose={() => setLinkOpen(false)} />
    </div>
  );
}
