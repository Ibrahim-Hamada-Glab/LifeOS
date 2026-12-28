"use client";

import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckSquare,
  Code,
  Eye,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  List,
  ListOrdered,
  LoaderCircle,
  Minus,
  Pencil,
  Plus,
  Quote,
  Table as TableIcon,
  Trash2,
  Type,
  type LucideIcon,
} from "lucide-react";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { LESSON_LINK_PATTERN, lessonPath, lessonSlugIn } from "@/lib/lesson";
import { IMAGE_TYPES } from "@/lib/limits";
import {
  computeNumberedIndices,
  createBlock,
  detectMarkdownShortcut,
  isListType,
  SLASH_COMMANDS,
  type BlockType,
  type EditorBlock,
  type InsertPoint,
} from "./blocks";
import { ImageBlock, NoteImage } from "./image-block";
import { createTable } from "./table";
import { TableBlock, TablePreview } from "./table-block";

const MAX_LIST_INDENT = 4;

const BLOCK_ICONS: Record<BlockType, LucideIcon> = {
  paragraph: Type,
  h1: Heading1,
  h2: Heading2,
  h3: Heading3,
  bullet: List,
  numbered: ListOrdered,
  checklist: CheckSquare,
  quote: Quote,
  code: Code,
  divider: Minus,
  image: ImageIcon,
  table: TableIcon,
};

/** Focuses a block, in a table its first or last cell. Only text has a caret. */
function focusElement(el: HTMLElement, caret: "start" | "end" = "end") {
  const field =
    el instanceof HTMLTextAreaElement
      ? el
      : [...el.querySelectorAll("textarea")].at(caret === "start" ? 0 : -1);
  (field ?? el).focus();
  if (field) {
    const pos = caret === "start" ? 0 : field.value.length;
    field.setSelectionRange(pos, pos);
  }
}

function isImeEnter(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

/** Auto-growing textarea that always respects dir="auto". */
function AutoTextarea({
  value,
  onChange,
  onKeyDown,
  onFocus,
  onBlur,
  placeholder,
  className,
  ariaLabel,
  inputRef,
  dir = "auto",
}: {
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  placeholder?: string;
  className: string;
  ariaLabel: string;
  inputRef?: (el: HTMLTextAreaElement | null) => void;
  dir?: "auto" | "ltr" | "rtl";
}) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(el.scrollHeight, 24)}px`;
  }, [value]);

  return (
    <textarea
      ref={(node) => {
        localRef.current = node;
        inputRef?.(node);
      }}
      rows={1}
      dir={dir}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value}
      onFocus={onFocus}
      onBlur={onBlur}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      className={`w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-muted/60 ${className}`}
    />
  );
}

/** A [[lesson:slug]] link, shown by the lesson's title. Guests cannot open lessons, so for them every one is missing. */
function LessonLink({ slug, title }: { slug: string; title: string | undefined }) {
  const { t } = useTranslation("notes");
  if (title === undefined) return <span className="text-muted">{t("lesson.missing", { slug })}</span>;
  return (
    <Link href={lessonPath(slug)} className="text-accent-fg underline underline-offset-2 hover:text-accent">
      <bdi>{title}</bdi>
    </Link>
  );
}

const INLINE_MARKDOWN = `(\\*\\*[^*]+\\*\\*|\\*[^*]+\\*|\`[^\`]+\`|${LESSON_LINK_PATTERN}|\\[[^\\]]+\\]\\((https?:\\/\\/[^\\s)]+)\\))`;

/** Slugs and titles of the lessons a note can link to. */
export type LessonTitles = Record<string, string>;

/** Safe React inline Markdown renderer (no innerHTML): **bold**, *italic*, `code`, [link](url) and [[lesson:slug]]. */
export function renderInlineMarkdown(text: string, lessonTitles: LessonTitles): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = new RegExp(INLINE_MARKDOWN, "g");
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const lessonSlug = lessonSlugIn(token);
    key += 1;
    if (lessonSlug) {
      // Own keys only, because an object also has built-in names such as "constructor"
      const title = Object.hasOwn(lessonTitles, lessonSlug) ? lessonTitles[lessonSlug] : undefined;
      nodes.push(<LessonLink key={key} slug={lessonSlug} title={title} />);
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key} className="font-semibold text-fg">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code key={key} className="rounded bg-bg px-1.5 py-0.5 font-mono text-[0.875em] text-accent-fg">
          {token.slice(1, -1)}
        </code>,
      );
    } else {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        nodes.push(
          <a
            key={key}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent-fg underline underline-offset-2 hover:text-accent"
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

type SlashState = {
  blockId: string;
  query: string;
  selectedIndex: number;
  triggeredByButton?: boolean;
};

export function BlockEditor({
  blocks,
  onChange,
  onBlur,
  onAddImages,
  uploading,
  lessonTitles,
}: {
  blocks: EditorBlock[];
  onChange: (next: EditorBlock[]) => void;
  onBlur?: () => void;
  /** Uploads and inserts images. Resolves to the block to continue writing in, or null. */
  onAddImages: (files: File[], point: InsertPoint) => Promise<string | null>;
  uploading: boolean;
  lessonTitles: LessonTitles;
}) {
  const { t } = useTranslation("notes");
  const renderText = (text: string) => renderInlineMarkdown(text, lessonTitles);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [slash, setSlash] = useState<SlashState | null>(null);
  const [activeBlockId, setActiveBlockId] = useState<string | null>(blocks[0]?.id ?? null);
  const blockRefs = useRef<Map<string, HTMLElement>>(new Map());
  const pendingFocusRef = useRef<{ id: string; caret?: "start" | "end" } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pickPointRef = useRef<InsertPoint | null>(null);
  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    const target = blockRefs.current.get(pending.id);
    if (target) {
      focusElement(target, pending.caret);
      pendingFocusRef.current = null;
    }
  }, [blocks]);

  const filteredCommands = useMemo(() => {
    if (!slash) return [];
    const q = slash.query.trim().toLowerCase();
    if (!q) return SLASH_COMMANDS;
    return SLASH_COMMANDS.filter(
      (cmd) =>
        t(cmd.labelKey).toLowerCase().includes(q) ||
        t(cmd.descriptionKey).toLowerCase().includes(q) ||
        cmd.keywords.some((kw) => kw.includes(q)),
    );
  }, [slash, t]);

  function focusBlock(id: string, caret: "start" | "end" = "end") {
    pendingFocusRef.current = { id, caret };
    const existing = blockRefs.current.get(id);
    if (existing) {
      focusElement(existing, caret);
      pendingFocusRef.current = null;
    }
  }

  /** Focuses the nearest block above or below that can hold focus. */
  function focusNeighbor(index: number, delta: -1 | 1): boolean {
    for (let i = index + delta; i >= 0 && i < blocks.length; i += delta) {
      if (blocks[i].type !== "divider") {
        focusBlock(blocks[i].id, delta === -1 ? "end" : "start");
        return true;
      }
    }
    return false;
  }

  /** The current selection in a block, or its end when it has none. */
  function insertPointIn(block: EditorBlock): InsertPoint {
    const el = blockRefs.current.get(block.id);
    const [start, end] =
      el instanceof HTMLTextAreaElement
        ? [el.selectionStart, el.selectionEnd]
        : [block.text.length, block.text.length];
    return { blockId: block.id, text: block.text, start, end };
  }

  async function addImages(files: File[], point: InsertPoint) {
    const focusId = await onAddImages(files, point);
    // Keep the caret where it is if the user moved on to another block meanwhile
    const focused = document.activeElement;
    const mayFocus = focused === document.body || focused === blockRefs.current.get(point.blockId);
    if (focusId && mayFocus) focusBlock(focusId, "start");
  }

  function pickImages(point: InsertPoint) {
    pickPointRef.current = point;
    fileInputRef.current?.click();
  }

  /** The block an event happened in, or the last one. */
  function blockAt(target: EventTarget): EditorBlock {
    const id = target instanceof Element ? target.closest<HTMLElement>("[data-block-id]")?.dataset.blockId : undefined;
    return blocks.find((block) => block.id === id) ?? blocks[blocks.length - 1];
  }

  function handlePaste(event: ClipboardEvent) {
    const files = [...event.clipboardData.files];
    // Office apps add a picture of the text they copy. Paste the text then.
    if (files.length === 0 || event.clipboardData.getData("text/plain")) return;
    event.preventDefault();
    void addImages(files, insertPointIn(blockAt(event.target)));
  }

  function handleDrop(event: DragEvent) {
    const files = [...event.dataTransfer.files];
    if (files.length === 0) return;
    event.preventDefault();
    const block = blockAt(event.target);
    void addImages(files, { blockId: block.id, text: block.text, start: block.text.length, end: block.text.length });
  }

  function updateBlock(id: string, patch: Partial<EditorBlock>) {
    onChange(blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  }

  function insertBlockAfter(index: number, type: BlockType = "paragraph", text = "", extra?: Partial<EditorBlock>) {
    const fresh = createBlock(type, text, extra);
    const next = [...blocks.slice(0, index + 1), fresh, ...blocks.slice(index + 1)];
    onChange(next);
    if (type !== "divider") {
      pendingFocusRef.current = { id: fresh.id, caret: "start" };
    }
    return fresh;
  }

  function removeBlockAt(index: number) {
    if (blocks.length <= 1) {
      const fresh = createBlock("paragraph", "");
      onChange([fresh]);
      pendingFocusRef.current = { id: fresh.id, caret: "start" };
      return;
    }
    const prev = blocks[Math.max(0, index - 1)];
    const next = blocks.filter((_, idx) => idx !== index);
    onChange(next);
    if (prev && prev.type !== "divider") {
      pendingFocusRef.current = { id: prev.id, caret: "end" };
    }
  }

  function moveBlock(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= blocks.length) return;
    const copy = [...blocks];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    onChange(copy);
  }

  /** Puts a new table below a block, or in its place, with a line to keep writing on when it would end the note. */
  function insertTable(index: number, replace: boolean) {
    const table = createBlock("table");
    const rest = blocks.slice(index + 1);
    const after = rest.length === 0 ? [createBlock("paragraph")] : rest;
    onChange([...blocks.slice(0, replace ? index : index + 1), table, ...after]);
    pendingFocusRef.current = { id: table.id, caret: "start" };
  }

  function applySlashCommand(blockIndex: number, commandType: BlockType) {
    const block = blocks[blockIndex];
    if (!block) return;

    const hasNoText = block.type === "image" || block.type === "table";
    if (commandType === "table") {
      setSlash(null);
      // The text of a typed command goes away. Any other text stays above the table.
      insertTable(blockIndex, !hasNoText && (!slash?.triggeredByButton || block.text.trim() === ""));
      return;
    }

    // Images and tables have no text to turn into another block, so the new block goes below them
    if (hasNoText && commandType !== "image") {
      setSlash(null);
      insertBlockAfter(blockIndex, commandType);
      return;
    }

    if (commandType === "image") {
      setSlash(null);
      if (slash?.triggeredByButton) {
        pickImages(insertPointIn(block));
        return;
      }
      updateBlock(block.id, { text: "" });
      pickImages({ blockId: block.id, text: "", start: 0, end: 0 });
      return;
    }

    if (commandType === "divider") {
      // Preserve existing text when triggered from the "+" gutter button on a non-empty block
      if (slash?.triggeredByButton && block.text.trim() !== "") {
        const dividerBlock = createBlock("divider", "");
        const after = createBlock("paragraph", "");
        onChange([...blocks.slice(0, blockIndex + 1), dividerBlock, after, ...blocks.slice(blockIndex + 1)]);
        pendingFocusRef.current = { id: after.id, caret: "start" };
        setSlash(null);
        return;
      }
      const dividerBlock = { ...block, type: "divider" as const, text: "", indent: undefined };
      const after = createBlock("paragraph", "");
      const next = [...blocks.slice(0, blockIndex), dividerBlock, after, ...blocks.slice(blockIndex + 1)];
      onChange(next);
      pendingFocusRef.current = { id: after.id, caret: "start" };
      setSlash(null);
      return;
    }

    const cleanedText = slash?.triggeredByButton
      ? block.text
      : block.text.replace(/^\/[^\s]*$/, "").trimStart();

    onChange(
      blocks.map((b, idx) =>
        idx === blockIndex
          ? {
              ...b,
              type: commandType,
              text: cleanedText,
              checked: commandType === "checklist" ? Boolean(b.checked) : undefined,
              language: commandType === "code" ? (b.language ?? "") : undefined,
              indent: isListType(commandType) ? (b.indent ?? 0) : undefined,
            }
          : b,
      ),
    );
    setSlash(null);
    pendingFocusRef.current = { id: block.id, caret: "end" };
  }

  function handleBlockTextChange(block: EditorBlock, index: number, value: string) {
    // Check live markdown prefix shortcuts on plain paragraphs
    if (block.type === "paragraph") {
      const shortcut = detectMarkdownShortcut(value);
      if (shortcut) {
        if (shortcut.type === "divider") {
          const dividerBlock: EditorBlock = { ...block, type: "divider", text: "" };
          const nextPara = createBlock("paragraph", "");
          onChange([...blocks.slice(0, index), dividerBlock, nextPara, ...blocks.slice(index + 1)]);
          pendingFocusRef.current = { id: nextPara.id, caret: "start" };
          setSlash(null);
          return;
        }
        onChange(
          blocks.map((b, idx) =>
            idx === index
              ? {
                  ...b,
                  type: shortcut.type,
                  text: shortcut.remainder,
                  checked: shortcut.type === "checklist" ? Boolean(shortcut.checked) : undefined,
                  language: shortcut.type === "code" ? "" : undefined,
                  indent: isListType(shortcut.type) ? 0 : undefined,
                }
              : b,
          ),
        );
        // Preserve focus across wrapper DOM remount when changing block type
        pendingFocusRef.current = { id: block.id, caret: "end" };
        setSlash(null);
        return;
      }
    }

    // Keep headings single-line so Shift+Enter cannot break Markdown heading round-trips
    const nextValue =
      block.type === "h1" || block.type === "h2" || block.type === "h3"
        ? value.replace(/\r?\n/g, " ")
        : value;

    updateBlock(block.id, { text: nextValue });

    // Slash command menu detection when starting block with /
    if (block.type !== "code" && nextValue.startsWith("/") && !nextValue.includes("\n") && !nextValue.includes(" ")) {
      setSlash({
        blockId: block.id,
        query: nextValue.slice(1),
        selectedIndex: 0,
        triggeredByButton: false,
      });
    } else if (slash?.blockId === block.id) {
      setSlash(null);
    }
  }

  function handleBlockKeyDown(block: EditorBlock, index: number, event: KeyboardEvent<HTMLTextAreaElement>) {
    // Slash menu navigation
    if (slash && slash.blockId === block.id) {
      if (event.key === "Escape") {
        event.preventDefault();
        setSlash(null);
        return;
      }
      if (event.key === "ArrowDown" && filteredCommands.length > 0) {
        event.preventDefault();
        setSlash((prev) =>
          prev ? { ...prev, selectedIndex: (prev.selectedIndex + 1) % filteredCommands.length } : null,
        );
        return;
      }
      if (event.key === "ArrowUp" && filteredCommands.length > 0) {
        event.preventDefault();
        setSlash((prev) =>
          prev
            ? { ...prev, selectedIndex: (prev.selectedIndex - 1 + filteredCommands.length) % filteredCommands.length }
            : null,
        );
        return;
      }
      if (event.key === "Enter" && filteredCommands.length > 0) {
        event.preventDefault();
        if (isImeEnter(event)) return;
        const chosen = filteredCommands[Math.min(slash.selectedIndex, filteredCommands.length - 1)];
        if (chosen) applySlashCommand(index, chosen.type);
        return;
      }
    }

    // Tab / Shift+Tab indents or outdents list items
    if (isListType(block.type) && event.key === "Tab") {
      event.preventDefault();
      const currentIndent = block.indent ?? 0;
      const nextIndent = event.shiftKey
        ? Math.max(0, currentIndent - 1)
        : Math.min(MAX_LIST_INDENT, currentIndent + 1);
      if (nextIndent !== currentIndent) {
        updateBlock(block.id, { indent: nextIndent });
      }
      return;
    }

    // Code block allows normal Enter for newlines; Ctrl/Cmd+Enter or Shift+Enter exits to next block
    if (block.type === "code") {
      if (event.key === "Tab") {
        event.preventDefault();
        const el = event.currentTarget;
        const start = el.selectionStart;
        const end = el.selectionEnd;
        const nextText = `${block.text.slice(0, start)}  ${block.text.slice(end)}`;
        updateBlock(block.id, { text: nextText });
        requestAnimationFrame(() => el.setSelectionRange(start + 2, start + 2));
        return;
      }
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey || event.shiftKey)) {
        event.preventDefault();
        insertBlockAfter(index, "paragraph", "");
        return;
      }
      if (event.key === "Backspace" && block.text === "") {
        event.preventDefault();
        updateBlock(block.id, { type: "paragraph", language: undefined });
        pendingFocusRef.current = { id: block.id, caret: "start" };
        return;
      }
      return;
    }

    // Headings always stay single-line (even with Shift+Enter)
    const isHeading = block.type === "h1" || block.type === "h2" || block.type === "h3";

    // Standard Enter (IME-safe) splits/adds next block
    if (event.key === "Enter" && (!event.shiftKey || isHeading)) {
      event.preventDefault();
      if (isImeEnter(event)) return;

      // Exiting an empty list/checklist/quote block outdents or turns it back into a paragraph
      if (block.text.trim() === "" && (isListType(block.type) || block.type === "quote")) {
        if (isListType(block.type) && (block.indent ?? 0) > 0) {
          updateBlock(block.id, { indent: (block.indent ?? 0) - 1 });
        } else {
          updateBlock(block.id, { type: "paragraph", checked: undefined, indent: undefined });
          pendingFocusRef.current = { id: block.id, caret: "start" };
        }
        return;
      }

      const el = event.currentTarget;
      const before = block.text.slice(0, el.selectionStart);
      const after = block.text.slice(el.selectionEnd);
      const nextType: BlockType = isListType(block.type) ? block.type : "paragraph";

      const fresh = createBlock(
        nextType,
        after,
        isListType(nextType) ? { indent: block.indent ?? 0 } : undefined,
      );
      const updated = blocks.map((b, idx) => (idx === index ? { ...b, text: before } : b));
      updated.splice(index + 1, 0, fresh);
      onChange(updated);
      pendingFocusRef.current = { id: fresh.id, caret: "start" };
      return;
    }

    // Backspace at empty block
    if (event.key === "Backspace" && block.text === "") {
      if (isListType(block.type) && (block.indent ?? 0) > 0) {
        event.preventDefault();
        updateBlock(block.id, { indent: (block.indent ?? 0) - 1 });
        return;
      }
      if (block.type !== "paragraph") {
        event.preventDefault();
        updateBlock(block.id, { type: "paragraph", checked: undefined, indent: undefined });
        pendingFocusRef.current = { id: block.id, caret: "start" };
        return;
      }
      if (blocks.length > 1) {
        event.preventDefault();
        removeBlockAt(index);
        return;
      }
    }

    // ArrowUp / ArrowDown across blocks
    const el = event.currentTarget;
    if (event.key === "ArrowUp" && el.selectionStart === 0 && el.selectionEnd === 0) {
      if (focusNeighbor(index, -1)) event.preventDefault();
    } else if (
      event.key === "ArrowDown" &&
      el.selectionStart === block.text.length &&
      el.selectionEnd === block.text.length
    ) {
      if (focusNeighbor(index, 1)) event.preventDefault();
    }
  }

  function handleImageKeyDown(index: number, event: KeyboardEvent<HTMLElement>) {
    // Keys pressed on the resize handle bubble up to here
    if (event.target !== event.currentTarget) return;
    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      removeBlockAt(index);
    } else if (event.key === "Enter") {
      event.preventDefault();
      insertBlockAfter(index);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (focusNeighbor(index, event.key === "ArrowUp" ? -1 : 1)) event.preventDefault();
    }
  }

  function appendBlockType(type: BlockType) {
    const activeIdx = activeBlockId ? blocks.findIndex((b) => b.id === activeBlockId) : blocks.length - 1;
    const idx = activeIdx >= 0 ? activeIdx : blocks.length - 1;
    const current = blocks[idx];

    if (type === "image") {
      if (current) pickImages(insertPointIn(current));
      return;
    }

    if (type === "table") {
      insertTable(idx, current?.type === "paragraph" && current.text.trim() === "");
      return;
    }

    if (current && current.type === "paragraph" && current.text.trim() === "" && type !== "divider") {
      updateBlock(current.id, {
        type,
        checked: type === "checklist" ? false : undefined,
        language: type === "code" ? "" : undefined,
        indent: isListType(type) ? 0 : undefined,
      });
      pendingFocusRef.current = { id: current.id, caret: "end" };
      return;
    }

    if (type === "divider") {
      const divider = createBlock("divider", "");
      const para = createBlock("paragraph", "");
      const next = [...blocks.slice(0, idx + 1), divider, para, ...blocks.slice(idx + 1)];
      onChange(next);
      pendingFocusRef.current = { id: para.id, caret: "start" };
      return;
    }

    insertBlockAfter(idx, type, "");
  }

  // Compute sequential indices for numbered list blocks via shared blocks helper
  const numberedIndices = useMemo(() => computeNumberedIndices(blocks), [blocks]);

  return (
    <div className="space-y-4">
      {/* Editor Toolbar */}
      <div
        role="toolbar"
        aria-label={t("editor.toolbarAria")}
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg/70 px-2.5 py-1.5"
      >
        <div className="flex flex-wrap items-center gap-1">
          {SLASH_COMMANDS.map((cmd) => {
            const Icon = BLOCK_ICONS[cmd.type];
            const label = t(cmd.labelKey);
            return (
              <button
                key={cmd.type}
                type="button"
                onClick={() => {
                  setMode("edit");
                  appendBlockType(cmd.type);
                }}
                aria-label={t("editor.insertAria", { label })}
                title={`${label} (${cmd.shortcut})`}
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted hover:bg-surface hover:text-fg"
              >
                <Icon className="size-3.5" aria-hidden="true" />
                <span className="hidden xl:inline">{label}</span>
              </button>
            );
          })}
        </div>

        <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => setMode("edit")}
            aria-pressed={mode === "edit"}
            className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 ${
              mode === "edit" ? "bg-indigo-500/15 text-accent-fg" : "text-muted hover:text-fg"
            }`}
          >
            <Pencil className="size-3.5" aria-hidden="true" />
            <span>{t("editor.modeEdit")}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode("preview")}
            aria-pressed={mode === "preview"}
            className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 ${
              mode === "preview" ? "bg-indigo-500/15 text-accent-fg" : "text-muted hover:text-fg"
            }`}
          >
            <Eye className="size-3.5" aria-hidden="true" />
            <span>{t("editor.modePreview")}</span>
          </button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept={IMAGE_TYPES.join(",")}
        multiple
        hidden
        aria-label={t("editor.chooseImagesAria")}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // Lets the same file be chosen again
          event.target.value = "";
          if (files.length > 0 && pickPointRef.current) void addImages(files, pickPointRef.current);
        }}
      />
      <div aria-live="polite" className="sticky top-2 z-10 empty:hidden">
        {uploading && (
          <p className="inline-flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-muted shadow-sm">
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
            {t("editor.uploadingImage")}
          </p>
        )}
      </div>

      {mode === "preview" ? (
        <article className="space-y-3 rounded-xl border border-line bg-surface/50 p-5">
          {blocks.map((block) => {
            const indentStyle =
              isListType(block.type) && (block.indent ?? 0) > 0
                ? { marginInlineStart: `${(block.indent ?? 0) * 1.5}rem` }
                : undefined;

            switch (block.type) {
              case "h1":
                return (
                  <h2 key={block.id} dir="auto" className="text-2xl font-bold tracking-tight">
                    {renderText(block.text)}
                  </h2>
                );
              case "h2":
                return (
                  <h3 key={block.id} dir="auto" className="text-xl font-semibold tracking-tight">
                    {renderText(block.text)}
                  </h3>
                );
              case "h3":
                return (
                  <h4 key={block.id} dir="auto" className="text-lg font-semibold">
                    {renderText(block.text)}
                  </h4>
                );
              case "bullet":
                return (
                  <div
                    key={block.id}
                    style={indentStyle}
                    className="flex items-start gap-2.5 ps-2 text-sm leading-relaxed"
                  >
                    <span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                    <p dir="auto" className="flex-1 whitespace-pre-wrap">
                      {renderText(block.text)}
                    </p>
                  </div>
                );
              case "numbered":
                return (
                  <div
                    key={block.id}
                    style={indentStyle}
                    className="flex items-start gap-2.5 ps-2 text-sm leading-relaxed"
                  >
                    <span className="shrink-0 font-medium text-muted">{numberedIndices.get(block.id)}.</span>
                    <p dir="auto" className="flex-1 whitespace-pre-wrap">
                      {renderText(block.text)}
                    </p>
                  </div>
                );
              case "checklist":
                return (
                  <div
                    key={block.id}
                    style={indentStyle}
                    className="flex items-start gap-2.5 ps-1 text-sm leading-relaxed"
                  >
                    <button
                      type="button"
                      onClick={() => updateBlock(block.id, { checked: !block.checked })}
                      aria-label={block.checked ? t("editor.uncheckItem") : t("editor.checkItem")}
                      aria-pressed={Boolean(block.checked)}
                      className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded border ${
                        block.checked
                          ? "border-accent bg-accent text-white"
                          : "border-line bg-bg hover:border-accent"
                      }`}
                    >
                      {block.checked && <Check className="size-3.5 stroke-[3]" aria-hidden="true" />}
                    </button>
                    <p dir="auto" className={`flex-1 whitespace-pre-wrap ${block.checked ? "text-muted line-through" : ""}`}>
                      {renderText(block.text)}
                    </p>
                  </div>
                );
              case "quote":
                return (
                  <blockquote
                    key={block.id}
                    dir="auto"
                    className="whitespace-pre-wrap border-s-4 border-accent/60 ps-4 text-sm italic text-muted"
                  >
                    {renderText(block.text)}
                  </blockquote>
                );
              case "code":
                return (
                  <pre
                    key={block.id}
                    dir="ltr"
                    className="overflow-x-auto rounded-xl border border-line bg-bg p-3.5 font-mono text-xs leading-relaxed"
                  >
                    {block.language && <div className="mb-1 text-[10px] uppercase text-muted">{block.language}</div>}
                    <code>{block.text}</code>
                  </pre>
                );
              case "divider":
                return <hr key={block.id} className="my-4 border-line" />;
              case "image":
                return (
                  <div key={block.id} className="my-3">
                    <NoteImage block={block} />
                  </div>
                );
              case "table":
                return (
                  <TablePreview key={block.id} table={block.table ?? createTable()} renderText={renderText} />
                );
              default:
                return block.text ? (
                  <p key={block.id} dir="auto" className="whitespace-pre-wrap text-sm leading-relaxed">
                    {renderText(block.text)}
                  </p>
                ) : (
                  <div key={block.id} className="h-2" />
                );
            }
          })}
        </article>
      ) : (
        <div
          className="space-y-1.5"
          onPaste={handlePaste}
          onDrop={handleDrop}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes("Files")) event.preventDefault();
          }}
        >
          {blocks.map((block, index) => {
            const isSlashOpen = slash?.blockId === block.id;
            const listNum = numberedIndices.get(block.id);
            const indentStyle =
              isListType(block.type) && (block.indent ?? 0) > 0
                ? { marginInlineStart: `${(block.indent ?? 0) * 1.5}rem` }
                : undefined;

            return (
              <Fragment key={block.id}>
                <div
                  data-block-id={block.id}
                  onKeyDown={(event) => {
                    if (!isSlashOpen || event.key !== "Escape") return;
                    // A focused menu option goes away with the menu, so the focus returns to the text or the plus button
                    if (event.target instanceof Element && event.target.closest('[role="listbox"]')) {
                      const text = blockRefs.current.get(block.id);
                      const plusButton = event.currentTarget.querySelector("button");
                      (text instanceof HTMLTextAreaElement ? text : plusButton)?.focus();
                    }
                    setSlash(null);
                  }}
                  className="group relative flex items-start gap-1.5 rounded-lg px-1 py-0.5 hover:bg-bg/40"
                >
                  {/* Block Gutter Controls */}
                  <div className="mt-0.5 flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 sm:opacity-0">
                    <button
                      type="button"
                      onClick={() =>
                        setSlash(
                          isSlashOpen
                            ? null
                            : { blockId: block.id, query: "", selectedIndex: 0, triggeredByButton: true },
                        )
                      }
                      aria-label={t("editor.blockMenuAria")}
                      title={t("editor.blockMenuTitle")}
                      className="grid size-6 place-items-center rounded text-muted hover:bg-bg hover:text-fg"
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveBlock(index, -1)}
                      disabled={index === 0}
                      aria-label={t("editor.moveUpAria")}
                      className="grid size-6 place-items-center rounded text-muted hover:bg-bg hover:text-fg disabled:opacity-30"
                    >
                      <ArrowUp className="size-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveBlock(index, 1)}
                      disabled={index === blocks.length - 1}
                      aria-label={t("editor.moveDownAria")}
                      className="grid size-6 place-items-center rounded text-muted hover:bg-bg hover:text-fg disabled:opacity-30"
                    >
                      <ArrowDown className="size-3" aria-hidden="true" />
                    </button>
                  </div>

                  {/* Block Content */}
                  <div className="relative min-w-0 flex-1" style={indentStyle}>
                    {block.type === "divider" ? (
                      <div className="flex items-center gap-2 py-2.5">
                        <hr className="flex-1 border-line" />
                      </div>
                    ) : block.type === "image" ? (
                      <ImageBlock
                        block={block}
                        onResize={(width) => updateBlock(block.id, { width })}
                        onKeyDown={(event) => handleImageKeyDown(index, event)}
                        onFocus={() => setActiveBlockId(block.id)}
                        onBlur={onBlur}
                        blockRef={(el) => {
                          if (el) blockRefs.current.set(block.id, el);
                          else blockRefs.current.delete(block.id);
                        }}
                      />
                    ) : block.type === "table" ? (
                      <TableBlock
                        table={block.table ?? createTable()}
                        onChange={(table) => {
                          if (isSlashOpen) setSlash(null);
                          updateBlock(block.id, { table });
                        }}
                        onLeave={(delta) => focusNeighbor(index, delta)}
                        onExitBelow={() => insertBlockAfter(index)}
                        onFocus={() => {
                          // Keys pressed in a cell belong to the table, so the block menu cannot stay open
                          if (isSlashOpen) setSlash(null);
                          setActiveBlockId(block.id);
                        }}
                        onBlur={onBlur}
                        blockRef={(el) => {
                          if (el) blockRefs.current.set(block.id, el);
                          else blockRefs.current.delete(block.id);
                        }}
                      />
                    ) : block.type === "code" ? (
                      <div className="rounded-xl border border-line bg-bg p-3">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <input
                            type="text"
                            dir="ltr"
                            aria-label={t("editor.codeLanguageAria")}
                            placeholder={t("editor.codeLanguagePlaceholder")}
                            value={block.language ?? ""}
                            onChange={(event) => updateBlock(block.id, { language: event.target.value })}
                            onBlur={onBlur}
                            className="w-44 bg-transparent font-mono text-xs text-muted outline-none placeholder:text-muted/60"
                          />
                          <span className="text-[11px] text-muted">{t("editor.codeExitHint")}</span>
                        </div>
                        <AutoTextarea
                          dir="ltr"
                          ariaLabel={t("editor.codeBlockAria")}
                          placeholder={t("editor.codePlaceholder")}
                          value={block.text}
                          onFocus={() => setActiveBlockId(block.id)}
                          onBlur={onBlur}
                          onChange={(value) => handleBlockTextChange(block, index, value)}
                          onKeyDown={(event) => handleBlockKeyDown(block, index, event)}
                          inputRef={(el) => {
                            if (el) blockRefs.current.set(block.id, el);
                            else blockRefs.current.delete(block.id);
                          }}
                          className="font-mono text-xs leading-relaxed text-fg"
                        />
                      </div>
                    ) : block.type === "checklist" ? (
                      <div className="flex items-start gap-2.5 py-0.5">
                        <button
                          type="button"
                          onClick={() => updateBlock(block.id, { checked: !block.checked })}
                          aria-label={
                            block.checked ? t("editor.markChecklistIncomplete") : t("editor.markChecklistComplete")
                          }
                          aria-pressed={Boolean(block.checked)}
                          className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded border transition-colors ${
                            block.checked
                              ? "border-accent bg-accent text-white"
                              : "border-line bg-bg hover:border-accent"
                          }`}
                        >
                          {block.checked && <Check className="size-3.5 stroke-[3]" aria-hidden="true" />}
                        </button>
                        <AutoTextarea
                          ariaLabel={t("editor.checklistItemAria")}
                          placeholder={t("editor.checklistPlaceholder")}
                          value={block.text}
                          onFocus={() => setActiveBlockId(block.id)}
                          onBlur={onBlur}
                          onChange={(value) => handleBlockTextChange(block, index, value)}
                          onKeyDown={(event) => handleBlockKeyDown(block, index, event)}
                          inputRef={(el) => {
                            if (el) blockRefs.current.set(block.id, el);
                            else blockRefs.current.delete(block.id);
                          }}
                          className={`text-sm leading-relaxed ${block.checked ? "text-muted line-through" : "text-fg"}`}
                        />
                      </div>
                    ) : block.type === "bullet" ? (
                      <div className="flex items-start gap-2.5 py-0.5">
                        <span className="mt-2.5 size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                        <AutoTextarea
                          ariaLabel={t("editor.bulletItemAria")}
                          placeholder={t("editor.listItemPlaceholder")}
                          value={block.text}
                          onFocus={() => setActiveBlockId(block.id)}
                          onBlur={onBlur}
                          onChange={(value) => handleBlockTextChange(block, index, value)}
                          onKeyDown={(event) => handleBlockKeyDown(block, index, event)}
                          inputRef={(el) => {
                            if (el) blockRefs.current.set(block.id, el);
                            else blockRefs.current.delete(block.id);
                          }}
                          className="text-sm leading-relaxed text-fg"
                        />
                      </div>
                    ) : block.type === "numbered" ? (
                      <div className="flex items-start gap-2 py-0.5">
                        <span className="mt-0.5 min-w-[1.25rem] shrink-0 text-sm font-medium text-muted">
                          {listNum}.
                        </span>
                        <AutoTextarea
                          ariaLabel={t("editor.numberedItemAria")}
                          placeholder={t("editor.listItemPlaceholder")}
                          value={block.text}
                          onFocus={() => setActiveBlockId(block.id)}
                          onBlur={onBlur}
                          onChange={(value) => handleBlockTextChange(block, index, value)}
                          onKeyDown={(event) => handleBlockKeyDown(block, index, event)}
                          inputRef={(el) => {
                            if (el) blockRefs.current.set(block.id, el);
                            else blockRefs.current.delete(block.id);
                          }}
                          className="text-sm leading-relaxed text-fg"
                        />
                      </div>
                    ) : block.type === "quote" ? (
                      <div className="border-s-4 border-accent/60 ps-3.5 py-0.5">
                        <AutoTextarea
                          ariaLabel={t("editor.quoteBlockAria")}
                          placeholder={t("editor.quotePlaceholder")}
                          value={block.text}
                          onFocus={() => setActiveBlockId(block.id)}
                          onBlur={onBlur}
                          onChange={(value) => handleBlockTextChange(block, index, value)}
                          onKeyDown={(event) => handleBlockKeyDown(block, index, event)}
                          inputRef={(el) => {
                            if (el) blockRefs.current.set(block.id, el);
                            else blockRefs.current.delete(block.id);
                          }}
                          className="text-sm italic leading-relaxed text-muted"
                        />
                      </div>
                    ) : (
                      <AutoTextarea
                        ariaLabel={
                          block.type === "h1"
                            ? t("slash.h1.label")
                            : block.type === "h2"
                              ? t("slash.h2.label")
                              : block.type === "h3"
                                ? t("slash.h3.label")
                                : t("editor.paragraphAria")
                        }
                        placeholder={
                          block.type === "h1"
                            ? t("slash.h1.label")
                            : block.type === "h2"
                              ? t("slash.h2.label")
                              : block.type === "h3"
                                ? t("slash.h3.label")
                                : index === blocks.length - 1
                                  ? t("editor.paragraphLastPlaceholder")
                                  : t("editor.paragraphPlaceholder")
                        }
                        value={block.text}
                        onFocus={() => setActiveBlockId(block.id)}
                        onBlur={onBlur}
                        onChange={(value) => handleBlockTextChange(block, index, value)}
                        onKeyDown={(event) => handleBlockKeyDown(block, index, event)}
                        inputRef={(el) => {
                          if (el) blockRefs.current.set(block.id, el);
                          else blockRefs.current.delete(block.id);
                        }}
                        className={
                          block.type === "h1"
                            ? "pt-2 text-2xl font-bold tracking-tight text-fg"
                            : block.type === "h2"
                              ? "pt-1.5 text-xl font-semibold tracking-tight text-fg"
                              : block.type === "h3"
                                ? "pt-1 text-lg font-semibold text-fg"
                                : "text-sm leading-relaxed text-fg"
                        }
                      />
                    )}

                    {/* Slash Command Menu */}
                    {isSlashOpen && (
                      <div
                        role="listbox"
                        aria-label={t("editor.slashMenuAria")}
                        className="absolute start-0 top-full z-20 mt-1 w-64 max-w-[calc(100vw-3rem)] overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
                      >
                        <div className="border-b border-line px-3 py-1.5 text-[11px] font-medium text-muted">
                          {t("editor.slashMenuHeading")}
                        </div>
                        <div className="max-h-64 overflow-y-auto p-1">
                          {filteredCommands.length === 0 ? (
                            <p className="px-3 py-2 text-xs text-muted">{t("editor.noMatchingBlocks")}</p>
                          ) : (
                            filteredCommands.map((cmd, cmdIdx) => {
                              const Icon = BLOCK_ICONS[cmd.type];
                              const selected = cmdIdx === Math.min(slash.selectedIndex, filteredCommands.length - 1);
                              return (
                                <button
                                  key={cmd.type}
                                  type="button"
                                  role="option"
                                  aria-selected={selected}
                                  onMouseEnter={() =>
                                    setSlash((prev) => (prev ? { ...prev, selectedIndex: cmdIdx } : null))
                                  }
                                  onMouseDown={(event) => {
                                    event.preventDefault();
                                    applySlashCommand(index, cmd.type);
                                  }}
                                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-xs ${
                                    selected ? "bg-indigo-500/15 text-accent-fg" : "text-fg hover:bg-bg"
                                  }`}
                                >
                                  <span className="grid size-7 shrink-0 place-items-center rounded-md border border-line bg-bg">
                                    <Icon className="size-3.5" aria-hidden="true" />
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block font-medium">{t(cmd.labelKey)}</span>
                                    <span className="block truncate text-[11px] text-muted">
                                      {t(cmd.descriptionKey)}
                                    </span>
                                  </span>
                                  <kbd className="shrink-0 rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-muted">
                                    {cmd.shortcut}
                                  </kbd>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Delete Block Button */}
                  <button
                    type="button"
                    onClick={() => removeBlockAt(index)}
                    aria-label={t("editor.deleteBlockAria")}
                    className="mt-0.5 grid size-6 shrink-0 place-items-center rounded text-muted opacity-60 transition-opacity hover:bg-rose-500/10 hover:text-rose-600 group-focus-within:opacity-100 group-hover:opacity-100 sm:opacity-0"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </Fragment>
            );
          })}

          <button
            type="button"
            onClick={() => insertBlockAfter(blocks.length - 1, "paragraph", "")}
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted hover:bg-bg hover:text-fg"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>{t("editor.addBlockHint")}</span>
          </button>
        </div>
      )}
    </div>
  );
}
