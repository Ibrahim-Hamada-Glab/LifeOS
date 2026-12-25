import { createTable, readTable, tableToMarkdown, type TableData } from "./table";

export type BlockType =
  | "paragraph"
  | "h1"
  | "h2"
  | "h3"
  | "bullet"
  | "numbered"
  | "checklist"
  | "quote"
  | "code"
  | "divider"
  | "image"
  | "table";

export type EditorBlock = {
  id: string;
  type: BlockType;
  text: string;
  checked?: boolean;
  language?: string;
  indent?: number;
  /** Images only: address and chosen width in pixels. Their `text` is the description. */
  src?: string;
  width?: number;
  /** Tables only: the cells. Their `text` is empty. */
  table?: TableData;
};

export type SlashCommand = {
  type: BlockType;
  labelKey: `slash.${BlockType}.label`;
  descriptionKey: `slash.${BlockType}.description`;
  shortcut: string;
  keywords: string[];
};

export const SLASH_COMMANDS: SlashCommand[] = [
  {
    type: "paragraph",
    labelKey: "slash.paragraph.label",
    descriptionKey: "slash.paragraph.description",
    shortcut: "p",
    keywords: ["text", "paragraph", "plain", "p"],
  },
  {
    type: "h1",
    labelKey: "slash.h1.label",
    descriptionKey: "slash.h1.description",
    shortcut: "#",
    keywords: ["h1", "heading", "title", "large"],
  },
  {
    type: "h2",
    labelKey: "slash.h2.label",
    descriptionKey: "slash.h2.description",
    shortcut: "##",
    keywords: ["h2", "heading", "subtitle", "medium"],
  },
  {
    type: "h3",
    labelKey: "slash.h3.label",
    descriptionKey: "slash.h3.description",
    shortcut: "###",
    keywords: ["h3", "heading", "small"],
  },
  {
    type: "bullet",
    labelKey: "slash.bullet.label",
    descriptionKey: "slash.bullet.description",
    shortcut: "-",
    keywords: ["bullet", "list", "ul", "unordered", "point"],
  },
  {
    type: "numbered",
    labelKey: "slash.numbered.label",
    descriptionKey: "slash.numbered.description",
    shortcut: "1.",
    keywords: ["numbered", "ordered", "list", "ol", "1"],
  },
  {
    type: "checklist",
    labelKey: "slash.checklist.label",
    descriptionKey: "slash.checklist.description",
    shortcut: "[]",
    keywords: ["todo", "checklist", "checkbox", "task", "check"],
  },
  {
    type: "quote",
    labelKey: "slash.quote.label",
    descriptionKey: "slash.quote.description",
    shortcut: ">",
    keywords: ["quote", "blockquote", "callout"],
  },
  {
    type: "code",
    labelKey: "slash.code.label",
    descriptionKey: "slash.code.description",
    shortcut: "```",
    keywords: ["code", "snippet", "pre", "fence"],
  },
  {
    type: "divider",
    labelKey: "slash.divider.label",
    descriptionKey: "slash.divider.description",
    shortcut: "---",
    keywords: ["divider", "hr", "line", "separator", "rule"],
  },
  {
    type: "image",
    labelKey: "slash.image.label",
    descriptionKey: "slash.image.description",
    shortcut: "img",
    keywords: ["image", "img", "picture", "photo", "screenshot", "upload"],
  },
  {
    type: "table",
    labelKey: "slash.table.label",
    descriptionKey: "slash.table.description",
    shortcut: "table",
    keywords: ["table", "grid", "rows", "columns", "cells"],
  },
];

let blockSeq = 0;

export function makeBlockId(): string {
  blockSeq += 1;
  return `blk-${Date.now().toString(36)}-${blockSeq}`;
}

export function isListType(type: BlockType): boolean {
  return type === "bullet" || type === "numbered" || type === "checklist";
}

export function createBlock(type: BlockType = "paragraph", text = "", extra?: Partial<EditorBlock>): EditorBlock {
  return {
    id: makeBlockId(),
    type,
    text,
    ...(type === "checklist" ? { checked: false } : {}),
    ...(type === "code" ? { language: "" } : {}),
    ...(isListType(type) ? { indent: 0 } : {}),
    ...(type === "table" ? { table: createTable() } : {}),
    ...extra,
  };
}

/** Removes the characters that have a meaning in the Markdown of an image. */
export function createImageBlock(src: string, description: string): EditorBlock {
  return createBlock("image", description.replace(/[[\]|\s]+/g, " ").trim(), { src });
}

/** Where to insert images: a block, and the selection in its text at that moment. */
export type InsertPoint = { blockId: string; text: string; start: number; end: number };

/**
 * Inserts images at a point captured before their upload, splitting the text there.
 * If that block changed or is gone since then, nothing is split and the images go after it, or at the end.
 * `movePoint` updates another point that was captured before this insert.
 */
export function insertImages(
  blocks: readonly EditorBlock[],
  point: InsertPoint,
  images: readonly EditorBlock[],
): { blocks: EditorBlock[]; focusId: string; movePoint: (other: InsertPoint) => InsertPoint } {
  const found = blocks.findIndex((block) => block.id === point.blockId);
  const index = found >= 0 ? found : blocks.length - 1;
  const block = blocks[index];
  const before = blocks.slice(0, index);
  const rest = blocks.slice(index + 1);

  let head: EditorBlock[] = block ? [block] : [];
  let tail: EditorBlock[] = [];
  const hasSplittableText = found >= 0 && !["code", "divider", "image", "table"].includes(block.type);
  const canSplit = hasSplittableText && block.text === point.text;
  if (canSplit) {
    const textBefore = block.text.slice(0, point.start);
    const textAfter = block.text.slice(point.end);
    head = textBefore || block.type !== "paragraph" ? [{ ...block, text: textBefore }] : [];
    if (textAfter) {
      tail = isListType(block.type)
        ? [createBlock(block.type, textAfter, { indent: block.indent })]
        : [createBlock(block.type === "quote" ? "quote" : "paragraph", textAfter)];
    }
  }
  const textAfterBlock = tail[0];
  // Leaves a line to keep writing on when the images would end the note.
  if (tail.length === 0 && rest.length === 0) tail = [createBlock("paragraph")];
  return {
    blocks: [...before, ...head, ...images, ...tail, ...rest],
    focusId: (tail[0] ?? rest[0]).id,
    movePoint: (other) => {
      if (other.blockId !== point.blockId || images.length === 0) return other;
      if (canSplit && other.text === point.text) {
        if (other.end <= point.start && other.start < point.start) {
          return { ...other, text: other.text.slice(0, point.start) };
        }
        if (textAfterBlock && other.start > point.end) {
          const [start, end] = [other.start - point.end, other.end - point.end];
          return { blockId: textAfterBlock.id, text: textAfterBlock.text, start, end };
        }
      } else if (!canSplit && hasSplittableText && block.text === other.text && other.end < other.text.length) {
        // The block is still whole, so a place inside its text is still right
        return other;
      }
      return { blockId: images[images.length - 1].id, text: "", start: 0, end: 0 };
    },
  };
}

/**
 * Computes sequential 1-based numbering for every `numbered` block, scoped per indent level.
 * Shared by both Markdown serialization and live editor/preview rendering so numbering stays identical.
 */
export function computeNumberedIndices(blocks: readonly EditorBlock[]): Map<string, number> {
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
      const nextNum = (counters.get(indent) ?? 0) + 1;
      counters.set(indent, nextNum);
      map.set(block.id, nextNum);
    } else if (!isListType(block.type)) {
      counters.clear();
    }
  }
  return map;
}

function leadingSpacesToIndent(leading: string): number {
  const spaces = leading.replace(/\t/g, "  ").length;
  return Math.floor(spaces / 2);
}

const BLOCK_START_RE =
  /^(?:#{1,3}(?:\s|$)|`{3,}|>(?:\s|$)|\s*[-*+](?:\s|$)|\s*\d+\.(?:\s|$)|(-{3,}|\*{3,}|_{3,})\s*$)/;

/**
 * An uploaded image on its own line, with an optional width: ![description|400](/uploads/name.png).
 * Images from other websites stay plain text, because loading them would tell that site when a note is opened.
 */
const IMAGE_RE = /^!\[([^\]]*?)(?:\|([1-9]\d{0,3}))?\]\((\/uploads\/[\w.-]+)\)\s*$/;

const startsOtherBlock = (line: string) => BLOCK_START_RE.test(line) || IMAGE_RE.test(line);

function isListStartLine(line: string): boolean {
  return /^\s*(?:[-*+](?:\s|$)|\d+\.(?:\s|$))/.test(line);
}

function countTrailingBackslashes(text: string): number {
  let count = 0;
  for (let idx = text.length - 1; idx >= 0 && text[idx] === "\\"; idx -= 1) {
    count += 1;
  }
  return count;
}

function unescapeEvenTrailingBackslashes(text: string): string {
  const count = countTrailingBackslashes(text);
  if (count >= 2 && count % 2 === 0) {
    return text.slice(0, text.length - count) + "\\".repeat(count / 2);
  }
  return text;
}

/**
 * Reads continuation lines belonging to a single list item (checklist, bullet, or numbered).
 * Uses odd/even trailing backslash parity so literal trailing `\` (encoded as even `\\`) never
 * swallows a nested child list item, while multi-line Shift+Enter continuations (odd `\`)
 * preserve blank lines and `- `/`1. ` prefixes losslessly.
 */
function readListContinuationLines(
  lines: readonly string[],
  firstText: string,
  startIndex: number,
  indent: number,
): { text: string; nextIndex: number } {
  const contPad = "  ".repeat(indent + 1);
  const itemLines = [firstText];
  let i = startIndex;

  while (i < lines.length) {
    const prevLine = itemLines[itemLines.length - 1];
    const trail = countTrailingBackslashes(prevLine);
    const rawNext = lines[i].replace(/\t/g, "  ");

    if (trail % 2 === 1 && rawNext.startsWith(contPad)) {
      // Explicit Shift+Enter hard-break continuation (2k + 1 trailing backslashes -> k literal backslashes)
      itemLines[itemLines.length - 1] =
        prevLine.slice(0, prevLine.length - trail) + "\\".repeat((trail - 1) / 2);
      itemLines.push(rawNext.slice(contPad.length));
      i += 1;
      continue;
    }

    if (
      rawNext.trim() !== "" &&
      !isListStartLine(rawNext) &&
      leadingSpacesToIndent(rawNext.match(/^(\s*)/)?.[1] ?? "") > indent
    ) {
      itemLines[itemLines.length - 1] = unescapeEvenTrailingBackslashes(prevLine);
      itemLines.push(rawNext.slice(contPad.length));
      i += 1;
      continue;
    }

    break;
  }

  const lastIdx = itemLines.length - 1;
  itemLines[lastIdx] = unescapeEvenTrailingBackslashes(itemLines[lastIdx]);
  return { text: itemLines.join("\n"), nextIndex: i };
}

/** Parses standard Markdown into structured editor blocks, preserving nested lists, multi-line items, and nested code fences. */
export function markdownToBlocks(markdown: string): EditorBlock[] {
  const normalized = markdown.replace(/\r\n/g, "\n");
  if (!normalized.trim()) {
    return [createBlock("paragraph", "")];
  }

  const lines = normalized.split("\n");
  const blocks: EditorBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // Fenced code block (supports 3+ backticks so code containing ``` round-trips safely)
    const fenceMatch = line.match(/^(`{3,})(.*)$/);
    if (fenceMatch) {
      const fenceLen = fenceMatch[1].length;
      const language = fenceMatch[2].trim();
      const closeRe = new RegExp(`^\`{${fenceLen},}\\s*$`);
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && closeRe.test(lines[i])) i += 1;
      blocks.push(createBlock("code", codeLines.join("\n"), { language }));
      continue;
    }

    // Divider
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push(createBlock("divider", ""));
      i += 1;
      continue;
    }

    // Image
    const image = line.match(IMAGE_RE);
    if (image) {
      blocks.push(createBlock("image", image[1], { src: image[3], ...(image[2] && { width: Number(image[2]) }) }));
      i += 1;
      continue;
    }

    // Headings
    const h3 = line.match(/^###(?:\s+(.*)|\s*)$/);
    if (h3) {
      blocks.push(createBlock("h3", h3[1] ?? ""));
      i += 1;
      continue;
    }
    const h2 = line.match(/^##(?:\s+(.*)|\s*)$/);
    if (h2) {
      blocks.push(createBlock("h2", h2[1] ?? ""));
      i += 1;
      continue;
    }
    const h1 = line.match(/^#(?:\s+(.*)|\s*)$/);
    if (h1) {
      blocks.push(createBlock("h1", h1[1] ?? ""));
      i += 1;
      continue;
    }

    // Checklist
    const checkMatch = line.match(/^(\s*)[-*+]\s+\[([ xX])\](?:\s+(.*)|\s*)$/);
    if (checkMatch) {
      const indent = leadingSpacesToIndent(checkMatch[1]);
      const { text, nextIndex } = readListContinuationLines(lines, checkMatch[3] ?? "", i + 1, indent);
      i = nextIndex;
      blocks.push(
        createBlock("checklist", text, {
          checked: checkMatch[2].toLowerCase() === "x",
          indent,
        }),
      );
      continue;
    }

    // Bullet list
    const bulletMatch = line.match(/^(\s*)[-*+](?:\s+(.*)|\s*)$/);
    if (bulletMatch) {
      const indent = leadingSpacesToIndent(bulletMatch[1]);
      const { text, nextIndex } = readListContinuationLines(lines, bulletMatch[2] ?? "", i + 1, indent);
      i = nextIndex;
      blocks.push(createBlock("bullet", text, { indent }));
      continue;
    }

    // Numbered list
    const numMatch = line.match(/^(\s*)\d+\.(?:\s+(.*)|\s*)$/);
    if (numMatch) {
      const indent = leadingSpacesToIndent(numMatch[1]);
      const { text, nextIndex } = readListContinuationLines(lines, numMatch[2] ?? "", i + 1, indent);
      i = nextIndex;
      blocks.push(createBlock("numbered", text, { indent }));
      continue;
    }

    // Quote (group consecutive > lines)
    if (/^>(?:\s|$)/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>(?:\s|$)/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(createBlock("quote", quoteLines.join("\n")));
      continue;
    }

    // Table
    const table = readTable(lines, i, startsOtherBlock);
    if (table) {
      blocks.push(createBlock("table", "", { table: table.table }));
      i = table.nextIndex;
      continue;
    }

    // Regular paragraph
    const paraLines: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !startsOtherBlock(lines[i]) &&
      !readTable(lines, i, startsOtherBlock)
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(createBlock("paragraph", paraLines.join("\n")));
  }

  return blocks.length > 0 ? blocks : [createBlock("paragraph", "")];
}

function longestBacktickRun(text: string): number {
  const matches = text.match(/`+/g);
  if (!matches) return 0;
  let max = 0;
  for (const m of matches) {
    if (m.length > max) max = m.length;
  }
  return max;
}

function escapeListLine(line: string, isContinuation: boolean): string {
  const trail = countTrailingBackslashes(line);
  const body = trail > 0 ? line.slice(0, line.length - trail) : line;
  // Double trailing backslashes (2k); append 1 extra `\` on non-last lines (2k + 1) as hard-break marker
  const encodedTrail = "\\".repeat(trail * 2 + (isContinuation ? 1 : 0));
  return `${body}${encodedTrail}`;
}

function formatListLines(prefix: string, text: string, indent: number): string {
  const basePad = "  ".repeat(indent);
  const contPad = "  ".repeat(indent + 1);
  const lines = text.split("\n");
  if (lines.length === 1) {
    const encoded = escapeListLine(lines[0], false);
    return encoded ? `${basePad}${prefix} ${encoded}` : `${basePad}${prefix}`;
  }
  return lines
    .map((line, idx) => {
      const encoded = escapeListLine(line, idx < lines.length - 1);
      if (idx === 0) {
        return `${basePad}${prefix} ${encoded}`;
      }
      return `${contPad}${encoded}`;
    })
    .join("\n");
}

/** Serializes editor blocks back into clean, round-trip-safe Markdown. */
export function blocksToMarkdown(blocks: readonly EditorBlock[]): string {
  const out: string[] = [];
  const numberedIndices = computeNumberedIndices(blocks);

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const prev = i > 0 ? blocks[i - 1] : null;
    const indent = Math.max(0, block.indent ?? 0);

    let chunk = "";
    switch (block.type) {
      case "h1": {
        const clean = block.text.replace(/\n+/g, " ");
        chunk = clean ? `# ${clean}` : "#";
        break;
      }
      case "h2": {
        const clean = block.text.replace(/\n+/g, " ");
        chunk = clean ? `## ${clean}` : "##";
        break;
      }
      case "h3": {
        const clean = block.text.replace(/\n+/g, " ");
        chunk = clean ? `### ${clean}` : "###";
        break;
      }
      case "bullet":
        chunk = formatListLines("-", block.text, indent);
        break;
      case "numbered":
        chunk = formatListLines(`${numberedIndices.get(block.id) ?? 1}.`, block.text, indent);
        break;
      case "checklist":
        chunk = formatListLines(`- [${block.checked ? "x" : " "}]`, block.text, indent);
        break;
      case "quote":
        chunk = block.text
          .split("\n")
          .map((l) => (l ? `> ${l}` : ">"))
          .join("\n");
        break;
      case "code": {
        const fence = "`".repeat(Math.max(3, longestBacktickRun(block.text) + 1));
        chunk = `${fence}${block.language?.trim() ?? ""}\n${block.text}\n${fence}`;
        break;
      }
      case "divider":
        chunk = "---";
        break;
      case "image":
        chunk = `![${block.text}${block.width ? `|${block.width}` : ""}](${block.src ?? ""})`;
        break;
      case "table":
        chunk = tableToMarkdown(block.table ?? createTable());
        break;
      case "paragraph":
        chunk = block.text;
        break;
    }

    const joiner = prev && isListType(prev.type) && isListType(block.type) ? "\n" : "\n\n";
    if (out.length > 0) out.push(joiner);
    out.push(chunk);
  }

  return out.join("").replace(/\n+$/, "");
}

/** Detects inline Markdown prefix shortcuts at the start of a paragraph block. */
export function detectMarkdownShortcut(
  text: string,
): { type: BlockType; remainder: string; checked?: boolean } | null {
  if (text.startsWith("### ")) return { type: "h3", remainder: text.slice(4) };
  if (text.startsWith("## ")) return { type: "h2", remainder: text.slice(3) };
  if (text.startsWith("# ")) return { type: "h1", remainder: text.slice(2) };
  if (text.startsWith("[] ") || text.startsWith("[ ] ")) {
    return { type: "checklist", remainder: text.replace(/^\[ ?\] /, ""), checked: false };
  }
  if (text.startsWith("[x] ") || text.startsWith("[X] ")) {
    return { type: "checklist", remainder: text.slice(4), checked: true };
  }
  if (text.startsWith("- ") || text.startsWith("* ")) return { type: "bullet", remainder: text.slice(2) };
  if (/^\d+\.\s/.test(text)) return { type: "numbered", remainder: text.replace(/^\d+\.\s/, "") };
  if (text.startsWith("> ")) return { type: "quote", remainder: text.slice(2) };
  if (text === "```") return { type: "code", remainder: "" };
  if (text === "---") return { type: "divider", remainder: "" };
  return null;
}
