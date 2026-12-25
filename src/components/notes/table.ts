export type ColumnAlign = "left" | "center" | "right" | null;

/** Every row has one cell per column. The first row is the header, which Markdown tables always have. */
export type TableData = { align: ColumnAlign[]; rows: string[][] };

const NEW_TABLE_COLUMNS = 3;
const NEW_TABLE_ROWS = 2;

const emptyRow = (columns: number): string[] => Array.from({ length: columns }, () => "");

export function createTable(): TableData {
  return {
    align: Array.from({ length: NEW_TABLE_COLUMNS }, () => null),
    rows: Array.from({ length: 1 + NEW_TABLE_ROWS }, () => emptyRow(NEW_TABLE_COLUMNS)),
  };
}

function insertAt<T>(items: readonly T[], index: number, item: T): T[] {
  return [...items.slice(0, index), item, ...items.slice(index)];
}

function removeAt<T>(items: readonly T[], index: number): T[] {
  return items.filter((_, i) => i !== index);
}

/** Markdown tables cannot hold line breaks, so they become spaces. */
export function setCell(table: TableData, row: number, column: number, text: string): TableData {
  const value = text.replace(/\s*[\r\n]+\s*/g, " ");
  return {
    ...table,
    rows: table.rows.map((cells, r) => (r === row ? cells.map((cell, c) => (c === column ? value : cell)) : cells)),
  };
}

export function insertRow(table: TableData, index: number): TableData {
  return { ...table, rows: insertAt(table.rows, index, emptyRow(table.align.length)) };
}

/** The header row always stays. */
export function deleteRow(table: TableData, index: number): TableData {
  return index === 0 ? table : { ...table, rows: removeAt(table.rows, index) };
}

export function insertColumn(table: TableData, index: number): TableData {
  return { align: insertAt(table.align, index, null), rows: table.rows.map((cells) => insertAt(cells, index, "")) };
}

/** The last column always stays. */
export function deleteColumn(table: TableData, index: number): TableData {
  if (table.align.length === 1) return table;
  return { align: removeAt(table.align, index), rows: table.rows.map((cells) => removeAt(cells, index)) };
}

const DELIMITER_CELL_RE = /^:?-+:?$/;
/** A pipe that separates cells. A pipe inside a cell is written as \| */
const SEPARATOR_RE = /(?<!\\)\|/;

function splitRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return inner.split(SEPARATOR_RE).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function parseAlign(cell: string): ColumnAlign {
  const [left, right] = [cell.startsWith(":"), cell.endsWith(":")];
  if (left && right) return "center";
  if (right) return "right";
  return left ? "left" : null;
}

/**
 * Reads the table that starts at a line: a header, a line of dashes with as many cells, then its rows.
 * Returns null when there is none. `startsOtherBlock` tells which lines end the table.
 */
export function readTable(
  lines: readonly string[],
  start: number,
  startsOtherBlock: (line: string) => boolean,
): { table: TableData; nextIndex: number } | null {
  const [header, delimiter] = [lines[start], lines[start + 1]];
  if (delimiter === undefined || !SEPARATOR_RE.test(header) || !SEPARATOR_RE.test(delimiter)) return null;
  if (startsOtherBlock(delimiter)) return null;
  const delimiterCells = splitRow(delimiter);
  const rows = [splitRow(header)];
  if (delimiterCells.length !== rows[0].length || !delimiterCells.every((cell) => DELIMITER_CELL_RE.test(cell))) {
    return null;
  }

  let i = start + 2;
  while (i < lines.length && SEPARATOR_RE.test(lines[i]) && !startsOtherBlock(lines[i])) {
    rows.push(splitRow(lines[i]));
    i += 1;
  }

  // Rows can be uneven. The table gets as wide as its longest row, so no text is lost.
  const columns = Math.max(...rows.map((row) => row.length));
  const align = delimiterCells.map(parseAlign);
  while (align.length < columns) align.push(null);
  return {
    table: { align, rows: rows.map((row) => [...row, ...emptyRow(columns - row.length)]) },
    nextIndex: i,
  };
}

const DELIMITERS = { left: ":---", center: ":---:", right: "---:" };

export function tableToMarkdown({ align, rows }: TableData): string {
  const toLine = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  const [header, ...body] = rows.map((cells) => toLine(cells.map((cell) => cell.trim().replace(/\|/g, "\\|"))));
  return [header, toLine(align.map((value) => (value ? DELIMITERS[value] : "---"))), ...body].join("\n");
}
