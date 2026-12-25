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

export function createBlock(type: BlockType = "paragraph", text = "", extra?: Partial<EditorBlock>): EditorBlock {
  return {
    id: makeBlockId(),
    type,
    text,
    ...(type === "checklist" ? { checked: false } : {}),
    ...(type === "code" ? { language: "" } : {}),
    ...extra,
  };
}

/** Parses standard Markdown into structured editor blocks. */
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

    // Skip empty lines between blocks
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^```(.*)$/);
    if (fenceMatch) {
      const language = fenceMatch[1].trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].startsWith("```")) i += 1;
      blocks.push(createBlock("code", codeLines.join("\n"), { language }));
      continue;
    }

    // Divider
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push(createBlock("divider", ""));
      i += 1;
      continue;
    }

    // Headings
    const h3 = line.match(/^###\s+(.*)$/);
    if (h3) {
      blocks.push(createBlock("h3", h3[1]));
      i += 1;
      continue;
    }
    const h2 = line.match(/^##\s+(.*)$/);
    if (h2) {
      blocks.push(createBlock("h2", h2[1]));
      i += 1;
      continue;
    }
    const h1 = line.match(/^#\s+(.*)$/);
    if (h1) {
      blocks.push(createBlock("h1", h1[1]));
      i += 1;
      continue;
    }

    // Checklist
    const checkMatch = line.match(/^\s*[-*+]\s+\[([ xX])\]\s?(.*)$/);
    if (checkMatch) {
      blocks.push(createBlock("checklist", checkMatch[2], { checked: checkMatch[1].toLowerCase() === "x" }));
      i += 1;
      continue;
    }

    // Bullet list
    const bulletMatch = line.match(/^\s*[-*+]\s+(.*)$/);
    if (bulletMatch) {
      blocks.push(createBlock("bullet", bulletMatch[1]));
      i += 1;
      continue;
    }

    // Numbered list
    const numMatch = line.match(/^\s*\d+\.\s+(.*)$/);
    if (numMatch) {
      blocks.push(createBlock("numbered", numMatch[1]));
      i += 1;
      continue;
    }

    // Quote (group consecutive > lines)
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(createBlock("quote", quoteLines.join("\n")));
      continue;
    }

    // Regular paragraph (group consecutive plain lines)
    const paraLines: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,3}\s+|```|>\s?|[-*+]\s+|\d+\.\s+|(-{3,}|\*{3,}|_{3,})\s*$)/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(createBlock("paragraph", paraLines.join("\n")));
  }

  return blocks.length > 0 ? blocks : [createBlock("paragraph", "")];
}

/** Serializes editor blocks back into clean, searchable Markdown. */
export function blocksToMarkdown(blocks: readonly EditorBlock[]): string {
  const out: string[] = [];
  let numberedCounter = 0;

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const prev = i > 0 ? blocks[i - 1] : null;

    if (block.type === "numbered") {
      numberedCounter = prev?.type === "numbered" ? numberedCounter + 1 : 1;
    } else {
      numberedCounter = 0;
    }

    let chunk = "";
    switch (block.type) {
      case "h1":
        chunk = `# ${block.text}`;
        break;
      case "h2":
        chunk = `## ${block.text}`;
        break;
      case "h3":
        chunk = `### ${block.text}`;
        break;
      case "bullet":
        chunk = `- ${block.text}`;
        break;
      case "numbered":
        chunk = `${numberedCounter}. ${block.text}`;
        break;
      case "checklist":
        chunk = `- [${block.checked ? "x" : " "}] ${block.text}`;
        break;
      case "quote":
        chunk = block.text
          .split("\n")
          .map((l) => `> ${l}`)
          .join("\n");
        break;
      case "code":
        chunk = `\`\`\`${block.language?.trim() ?? ""}\n${block.text}\n\`\`\``;
        break;
      case "divider":
        chunk = "---";
        break;
      case "paragraph":
        chunk = block.text;
        break;
    }

    const isList = (t: BlockType | undefined) => t === "bullet" || t === "numbered" || t === "checklist";
    const joiner = prev && isList(prev.type) && prev.type === block.type ? "\n" : "\n\n";
    if (out.length > 0) out.push(joiner);
    out.push(chunk);
  }

  return out.join("").trimEnd();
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
