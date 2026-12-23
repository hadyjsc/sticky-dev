import { useRef } from "react";
import { CharacterCount } from "@tiptap/extensions/character-count";
import { Placeholder } from "@tiptap/extension-placeholder";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem } from "@tiptap/extension-list/task-item";
import { TaskList } from "@tiptap/extension-list/task-list";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";

import { isAllowedExternalUrl, openAllowedLink } from "../lib/links";
import { noteContentToEditorHtml } from "../lib/noteContent";
import { showNotice } from "../lib/notice";
import { useWorkspace } from "../state/workspace";
import type { Note } from "../types";
import { RichTextToolbar } from "./RichTextToolbar";

interface NoteContentSectionProps {
  note: Note;
}

export function NoteContentSection({ note }: NoteContentSectionProps) {
  const { updateNote, flushNote } = useWorkspace();
  const noteRef = useRef(note);
  noteRef.current = note;
  const updateNoteRef = useRef(updateNote);
  updateNoteRef.current = updateNote;
  const flushNoteRef = useRef(flushNote);
  flushNoteRef.current = flushNote;

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3] },
          link: {
            openOnClick: false,
            autolink: true,
            linkOnPaste: true,
            defaultProtocol: "https",
            HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" },
            isAllowedUri: (url) => isAllowedExternalUrl(url),
          },
        }),
        TaskList,
        TaskItem.configure({
          nested: true,
          a11y: {
            checkboxLabel: (node) => `Checklist item: ${node.textContent.trim() || "empty item"}`,
          },
        }),
        TableKit.configure({ table: { resizable: true, cellMinWidth: 72, handleWidth: 6 } }),
        CharacterCount.configure({ limit: 100_000 }),
        Placeholder.configure({
          placeholder:
            "Write your note. Use the toolbar to add headings, checklists, lists, tables, links, and symbols.",
        }),
      ],
      content: noteContentToEditorHtml(note.bodyHtml),
      shouldRerenderOnTransaction: true,
      editorProps: {
        attributes: {
          id: "note-content-body",
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": "Write note content",
          spellcheck: "true",
          class: "markdown-body rich-editor-content",
        },
        handleClick: (_view, _pos, event) => {
          if (!(event.ctrlKey || event.metaKey)) {
            return false;
          }
          const target = event.target;
          const anchor = target instanceof Element ? target.closest("a[href]") : null;
          if (!anchor) {
            return false;
          }
          const href = anchor.getAttribute("href") ?? "";
          void openAllowedLink(href).then((error) => {
            if (error) {
              showNotice(error, 4200);
            }
          });
          return true;
        },
      },
      onBlur: () => {
        flushNoteRef.current(noteRef.current.id);
      },
      onUpdate: ({ editor: current }) => {
        const html = current.isEmpty ? "" : current.getHTML();
        updateNoteRef.current(noteRef.current.id, { bodyHtml: html }, false);
      },
    },
    [note.id],
  );

  return (
    <section aria-labelledby="note-content-heading" className="flex flex-col gap-sm">
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <h3
          id="note-content-heading"
          className="flex items-center gap-xs text-title-md font-headline text-on-surface"
        >
          <span
            className="material-symbols-outlined text-[18px] text-on-surface-variant"
            aria-hidden="true"
          >
            article
          </span>
          Note content
        </h3>
      </div>

      {editor ? (
        <div className="flex flex-col gap-xs">
          <RichTextToolbar
            editor={editor}
            controlsId="note-content-body"
            label="Note content formatting"
          />
          <div className="rich-editor">
            <EditorContent editor={editor} />
          </div>
          <p className="text-body-sm text-on-surface-variant">
            Select text and use the toolbar to format it, clear pasted formatting, add a checklist,
            insert a table or link, or add a symbol. In tables, drag across cells or Shift-click to
            select a range, then merge it or toggle a header column. URLs auto-link as you type.
            Changes save automatically.
          </p>
        </div>
      ) : (
        <div
          role="status"
          className="rounded-md border border-outline-variant bg-surface-container-low px-lg py-md text-body-sm text-on-surface-variant"
        >
          Loading editor…
        </div>
      )}
    </section>
  );
}
