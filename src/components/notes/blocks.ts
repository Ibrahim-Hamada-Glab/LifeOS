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
  | "divider";

export type EditorBlock = {
  id: string;
  type: BlockType;
  text: string;
  checked?: boolean;
  language?: string;
  indent?: number;
};

export type SlashCommand = {
  type: BlockType;
  label: string;
  description: string;
  shortcut: string;
  keywords: string[];
};

export const SLASH_COMMANDS: SlashCommand[] = [
  {
    type: "paragraph",
    label: "Text",
    description: "Plain paragraph block",
    shortcut: "p",
    keywords: ["text", "paragraph", "plain", "p"],
  },
  {
    type: "h1",
    label: "Heading 1",
    description: "Large section heading",
    shortcut: "#",
    keywords: ["h1", "heading", "title", "large"],
  },
  {
    type: "h2",
    label: "Heading 2",
    description: "Medium section heading",
    shortcut: "##",
    keywords: ["h2", "heading", "subtitle", "medium"],
  },
  {
    type: "h3",
    label: "Heading 3",
    description: "Small subsection heading",
    shortcut: "###",
    keywords: ["h3", "heading", "small"],
  },
  {
    type: "bullet",
    label: "Bullet List",
    description: "Unordered bullet point",
    shortcut: "-",
    keywords: ["bullet", "list", "ul", "unordered", "point"],
  },
  {
    type: "numbered",
    label: "Numbered List",
    description: "Ordered list item",
    shortcut: "1.",
    keywords: ["numbered", "ordered", "list", "ol", "1"],
  },
  {
    type: "checklist",
    label: "Checklist",
    description: "Track to-do items with checkboxes",
    shortcut: "[]",
    keywords: ["todo", "checklist", "checkbox", "task", "check"],
  },
  {
    type: "quote",
    label: "Quote",
    description: "Highlight a quote or callout",
    shortcut: ">",
    keywords: ["quote", "blockquote", "callout"],
  },
  {
    type: "code",
    label: "Code Block",
    description: "Monospace code snippet",
    shortcut: "```",
    keywords: ["code", "snippet", "pre", "fence"],
  },
  {
    type: "divider",
    label: "Divider",
    description: "Visual horizontal separator",
    shortcut: "---",
    keywords: ["divider", "hr", "line", "separator", "rule"],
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
    ...extra,
  };
}

function leadingSpacesToIndent(leading: string): number {
  const spaces = leading.replace(/\t/g, "  ").length;
  return Math.floor(spaces / 2);
}

const BLOCK_START_RE =
  /^(?:#{1,3}(?:\s|$)|`{3,}|>(?:\s|$)|\s*[-*+](?:\s|$)|\s*\d+\.(?:\s|$)|(-{3,}|\*{3,}|_{3,})\s*$)/;

function isListStartLine(line: string): boolean {
  return /^\s*(?:[-*+](?:\s|$)|\d+\.(?:\s|$))/.test(line);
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

    // Headings (allow empty heading markers like "#" so trailing empty headings round-trip)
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

    // Checklist (preserves indentation & indented continuation lines)
    const checkMatch = line.match(/^(\s*)[-*+]\s+\[([ xX])\](?:\s+(.*)|\s*)$/);
    if (checkMatch) {
      const indent = leadingSpacesToIndent(checkMatch[1]);
      const contPrefixLen = (indent + 1) * 2;
      const itemLines = [checkMatch[3] ?? ""];
      i += 1;
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !isListStartLine(lines[i]) &&
        leadingSpacesToIndent(lines[i].match(/^(\s*)/)?.[1] ?? "") > indent
      ) {
        itemLines.push(lines[i].replace(/\t/g, "  ").slice(contPrefixLen));
        i += 1;
      }
      blocks.push(
        createBlock("checklist", itemLines.join("\n"), {
          checked: checkMatch[2].toLowerCase() === "x",
          indent,
        }),
      );
      continue;
    }

    // Bullet list (preserves indentation, empty items, & indented continuation lines)
    const bulletMatch = line.match(/^(\s*)[-*+](?:\s+(.*)|\s*)$/);
    if (bulletMatch) {
      const indent = leadingSpacesToIndent(bulletMatch[1]);
      const contPrefixLen = (indent + 1) * 2;
      const itemLines = [bulletMatch[2] ?? ""];
      i += 1;
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !isListStartLine(lines[i]) &&
        leadingSpacesToIndent(lines[i].match(/^(\s*)/)?.[1] ?? "") > indent
      ) {
        itemLines.push(lines[i].replace(/\t/g, "  ").slice(contPrefixLen));
        i += 1;
      }
      blocks.push(createBlock("bullet", itemLines.join("\n"), { indent }));
      continue;
    }

    // Numbered list (preserves indentation, empty items, & indented continuation lines)
    const numMatch = line.match(/^(\s*)\d+\.(?:\s+(.*)|\s*)$/);
    if (numMatch) {
      const indent = leadingSpacesToIndent(numMatch[1]);
      const contPrefixLen = (indent + 1) * 2;
      const itemLines = [numMatch[2] ?? ""];
      i += 1;
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !isListStartLine(lines[i]) &&
        leadingSpacesToIndent(lines[i].match(/^(\s*)/)?.[1] ?? "") > indent
      ) {
        itemLines.push(lines[i].replace(/\t/g, "  ").slice(contPrefixLen));
        i += 1;
      }
      blocks.push(createBlock("numbered", itemLines.join("\n"), { indent }));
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

    // Regular paragraph (group consecutive plain lines)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() !== "" && !BLOCK_START_RE.test(lines[i])) {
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

function formatListLines(prefix: string, text: string, indent: number): string {
  const basePad = "  ".repeat(indent);
  const contPad = "  ".repeat(indent + 1);
  const lines = text.split("\n");
  const first = lines[0] ? `${basePad}${prefix} ${lines[0]}` : `${basePad}${prefix}`;
  if (lines.length === 1) return first;
  return [first, ...lines.slice(1).map((line) => `${contPad}${line}`)].join("\n");
}

/** Serializes editor blocks back into clean, round-trip-safe Markdown. */
export function blocksToMarkdown(blocks: readonly EditorBlock[]): string {
  const out: string[] = [];
  const numberedCounters = new Map<number, number>();

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const prev = i > 0 ? blocks[i - 1] : null;
    const indent = Math.max(0, block.indent ?? 0);

    if (block.type === "numbered") {
      // Reset counters deeper than current indent; reset current indent if previous block wasn't a list
      if (!prev || !isListType(prev.type)) {
        numberedCounters.clear();
      } else {
        for (const level of [...numberedCounters.keys()]) {
          if (level > indent) numberedCounters.delete(level);
        }
      }
      const nextNum = (numberedCounters.get(indent) ?? 0) + 1;
      numberedCounters.set(indent, nextNum);
    } else if (!isListType(block.type)) {
      numberedCounters.clear();
    }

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
        chunk = formatListLines(`${numberedCounters.get(indent) ?? 1}.`, block.text, indent);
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
