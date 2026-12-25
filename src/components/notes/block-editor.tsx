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
  List,
  ListOrdered,
  Minus,
  Pencil,
  Plus,
  Quote,
  Trash2,
  Type,
  type LucideIcon,
} from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  createBlock,
  detectMarkdownShortcut,
  isListType,
  SLASH_COMMANDS,
  type BlockType,
  type EditorBlock,
} from "./blocks";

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
};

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

/** Safe React inline Markdown renderer (no innerHTML): supports **bold**, *italic*, `code`, and [link](url). */
function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^\s)]+)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    key += 1;
    if (token.startsWith("**") && token.endsWith("**")) {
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
}: {
  blocks: EditorBlock[];
  onChange: (next: EditorBlock[]) => void;
  onBlur?: () => void;
}) {
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [slash, setSlash] = useState<SlashState | null>(null);
  const [activeBlockId, setActiveBlockId] = useState<string | null>(blocks[0]?.id ?? null);
  const blockRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const pendingFocusRef = useRef<{ id: string; caret?: "start" | "end" } | null>(null);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    const target = blockRefs.current.get(pending.id);
    if (target) {
      target.focus();
      const pos = pending.caret === "start" ? 0 : target.value.length;
      target.setSelectionRange(pos, pos);
      pendingFocusRef.current = null;
    }
  }, [blocks]);

  const filteredCommands = useMemo(() => {
    if (!slash) return [];
    const q = slash.query.trim().toLowerCase();
    if (!q) return SLASH_COMMANDS;
    return SLASH_COMMANDS.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(q) ||
        cmd.description.toLowerCase().includes(q) ||
        cmd.keywords.some((kw) => kw.includes(q)),
    );
  }, [slash]);

  function focusBlock(id: string, caret: "start" | "end" = "end") {
    pendingFocusRef.current = { id, caret };
    const existing = blockRefs.current.get(id);
    if (existing) {
      existing.focus();
      const pos = caret === "start" ? 0 : existing.value.length;
      existing.setSelectionRange(pos, pos);
      pendingFocusRef.current = null;
    }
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

  function applySlashCommand(blockIndex: number, commandType: BlockType) {
    const block = blocks[blockIndex];
    if (!block) return;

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
    if (event.key === "ArrowUp" && el.selectionStart === 0 && el.selectionEnd === 0 && index > 0) {
      for (let i = index - 1; i >= 0; i -= 1) {
        if (blocks[i].type !== "divider") {
          event.preventDefault();
          focusBlock(blocks[i].id, "end");
          break;
        }
      }
    } else if (
      event.key === "ArrowDown" &&
      el.selectionStart === block.text.length &&
      el.selectionEnd === block.text.length &&
      index < blocks.length - 1
    ) {
      for (let i = index + 1; i < blocks.length; i += 1) {
        if (blocks[i].type !== "divider") {
          event.preventDefault();
          focusBlock(blocks[i].id, "start");
          break;
        }
      }
    }
  }

  function appendBlockType(type: BlockType) {
    const activeIdx = activeBlockId ? blocks.findIndex((b) => b.id === activeBlockId) : blocks.length - 1;
    const idx = activeIdx >= 0 ? activeIdx : blocks.length - 1;
    const current = blocks[idx];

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

  // Compute sequential indices for numbered list blocks, scoped per indent level
  const numberedIndices = useMemo(() => {
    const map = new Map<string, number>();
    const counters = new Map<number, number>();
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];
      const prev = i > 0 ? blocks[i - 1] : null;
      const indent = Math.max(0, block.indent ?? 0);
      if (block.type === "numbered") {
        if (!prev || !isListType(prev.type)) {
          counters.clear();
        } else {
          for (const lvl of [...counters.keys()]) {
            if (lvl > indent) counters.delete(lvl);
          }
        }
        const n = (counters.get(indent) ?? 0) + 1;
        counters.set(indent, n);
        map.set(block.id, n);
      } else if (!isListType(block.type)) {
        counters.clear();
      }
    }
    return map;
  }, [blocks]);

  return (
    <div className="space-y-4">
      {/* Editor Toolbar */}
      <div
        role="toolbar"
        aria-label="Block formatting"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg/70 px-2.5 py-1.5"
      >
        <div className="flex flex-wrap items-center gap-1">
          {SLASH_COMMANDS.map((cmd) => {
            const Icon = BLOCK_ICONS[cmd.type];
            return (
              <button
                key={cmd.type}
                type="button"
                onClick={() => {
                  setMode("edit");
                  appendBlockType(cmd.type);
                }}
                aria-label={`Insert ${cmd.label}`}
                title={`${cmd.label} (${cmd.shortcut})`}
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted hover:bg-surface hover:text-fg"
              >
                <Icon className="size-3.5" aria-hidden="true" />
                <span className="hidden xl:inline">{cmd.label}</span>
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
            <span>Edit</span>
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
            <span>Preview</span>
          </button>
        </div>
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
                    {renderInlineMarkdown(block.text)}
                  </h2>
                );
              case "h2":
                return (
                  <h3 key={block.id} dir="auto" className="text-xl font-semibold tracking-tight">
                    {renderInlineMarkdown(block.text)}
                  </h3>
                );
              case "h3":
                return (
                  <h4 key={block.id} dir="auto" className="text-lg font-semibold">
                    {renderInlineMarkdown(block.text)}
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
                      {renderInlineMarkdown(block.text)}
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
                      {renderInlineMarkdown(block.text)}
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
                      aria-label={block.checked ? "Uncheck item" : "Check item"}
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
                      {renderInlineMarkdown(block.text)}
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
                    {renderInlineMarkdown(block.text)}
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
              default:
                return block.text ? (
                  <p key={block.id} dir="auto" className="whitespace-pre-wrap text-sm leading-relaxed">
                    {renderInlineMarkdown(block.text)}
                  </p>
                ) : (
                  <div key={block.id} className="h-2" />
                );
            }
          })}
        </article>
      ) : (
        <div className="space-y-1.5">
          {blocks.map((block, index) => {
            const isSlashOpen = slash?.blockId === block.id;
            const listNum = numberedIndices.get(block.id);
            const indentStyle =
              isListType(block.type) && (block.indent ?? 0) > 0
                ? { marginInlineStart: `${(block.indent ?? 0) * 1.5}rem` }
                : undefined;

            return (
              <Fragment key={block.id}>
                <div className="group relative flex items-start gap-1.5 rounded-lg px-1 py-0.5 hover:bg-bg/40">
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
                      aria-label="Change block type or insert block"
                      title="Block menu (/)"
                      className="grid size-6 place-items-center rounded text-muted hover:bg-bg hover:text-fg"
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveBlock(index, -1)}
                      disabled={index === 0}
                      aria-label="Move block up"
                      className="grid size-6 place-items-center rounded text-muted hover:bg-bg hover:text-fg disabled:opacity-30"
                    >
                      <ArrowUp className="size-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveBlock(index, 1)}
                      disabled={index === blocks.length - 1}
                      aria-label="Move block down"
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
                    ) : block.type === "code" ? (
                      <div className="rounded-xl border border-line bg-bg p-3">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <input
                            type="text"
                            dir="ltr"
                            aria-label="Code language"
                            placeholder="language (e.g. ts, sql, bash)"
                            value={block.language ?? ""}
                            onChange={(event) => updateBlock(block.id, { language: event.target.value })}
                            onBlur={onBlur}
                            className="w-44 bg-transparent font-mono text-xs text-muted outline-none placeholder:text-muted/60"
                          />
                          <span className="text-[11px] text-muted">Shift+Enter for next block</span>
                        </div>
                        <AutoTextarea
                          dir="ltr"
                          ariaLabel="Code block"
                          placeholder="Write code..."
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
                          aria-label={block.checked ? "Mark checklist item incomplete" : "Mark checklist item complete"}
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
                          ariaLabel="Checklist item"
                          placeholder="To-do item..."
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
                          ariaLabel="Bullet list item"
                          placeholder="List item..."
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
                          ariaLabel="Numbered list item"
                          placeholder="List item..."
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
                          ariaLabel="Quote block"
                          placeholder="Quote..."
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
                            ? "Heading 1"
                            : block.type === "h2"
                              ? "Heading 2"
                              : block.type === "h3"
                                ? "Heading 3"
                                : "Paragraph"
                        }
                        placeholder={
                          block.type === "h1"
                            ? "Heading 1"
                            : block.type === "h2"
                              ? "Heading 2"
                              : block.type === "h3"
                                ? "Heading 3"
                                : index === blocks.length - 1
                                  ? "Type '/' for commands, or start writing..."
                                  : "Type '/' for commands..."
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
                        aria-label="Block commands"
                        className="absolute start-0 top-full z-20 mt-1 w-64 max-w-[calc(100vw-3rem)] overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
                      >
                        <div className="border-b border-line px-3 py-1.5 text-[11px] font-medium text-muted">
                          Turn into block
                        </div>
                        <div className="max-h-64 overflow-y-auto p-1">
                          {filteredCommands.length === 0 ? (
                            <p className="px-3 py-2 text-xs text-muted">No matching blocks</p>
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
                                    <span className="block font-medium">{cmd.label}</span>
                                    <span className="block truncate text-[11px] text-muted">{cmd.description}</span>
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
                    aria-label="Delete block"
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
            <span>Add block (or type &apos;/&apos; in any line)</span>
          </button>
        </div>
      )}
    </div>
  );
}
