import { describe, expect, it } from "vitest";
import { blocksToMarkdown, createBlock, createImageBlock, insertImages, markdownToBlocks } from "@/components/notes/blocks";
import {
  createTable,
  deleteColumn,
  deleteRow,
  insertColumn,
  insertRow,
  setCell,
  type TableData,
} from "@/components/notes/table";

const types = (markdown: string) => markdownToBlocks(markdown).map((block) => block.type);
const roundTrip = (table: TableData) =>
  markdownToBlocks(blocksToMarkdown([createBlock("table", "", { table })])).map((block) => block.table);

describe("Note tables in Markdown", () => {
  it("round-trips a table, its alignment and the text around it", () => {
    const md = "before\n\n| A | B | C |\n| :--- | :---: | ---: |\n| 1 |  | 3 |\n\nafter";
    const blocks = markdownToBlocks(md);
    expect(blocks.map((block) => block.type)).toEqual(["paragraph", "table", "paragraph"]);
    expect(blocks[1].table).toEqual({ align: ["left", "center", "right"], rows: [["A", "B", "C"], ["1", "", "3"]] });
    expect(blocksToMarkdown(blocks)).toBe(md);
  });

  it("keeps pipes, backslashes and empty cells", () => {
    const table: TableData = {
      align: [null, null],
      rows: [
        ["a | b", "C:\\Temp\\"],
        ["\\|", "|"],
        ["", ""],
      ],
    };
    expect(roundTrip(table)).toEqual([table]);
    expect(roundTrip(createTable())).toEqual([createTable()]);
    expect(roundTrip({ align: [null], rows: [[""], [""]] })).toEqual([{ align: [null], rows: [[""], [""]] }]);
  });

  it("reads tables without outer pipes and rows of different lengths without losing text", () => {
    expect(markdownToBlocks("A | B\n--- | ---\n1\\|2 | 3 | 4\n| 5 |")[0].table).toEqual({
      align: [null, null, null],
      rows: [["A", "B", ""], ["1|2", "3", "4"], ["5", "", ""]],
    });
  });

  it("starts right after text and ends where another block starts", () => {
    expect(types("text\n| A |\n| --- |\n| 1 |\nmore text")).toEqual(["paragraph", "table", "paragraph"]);
    expect(types("| A |\n| --- |\n- x | y")).toEqual(["table", "bullet"]);
    expect(types("| A |\n| --- |\n![shot|400](/uploads/a.png)")).toEqual(["table", "image"]);
  });

  it("leaves text that only looks like a table alone", () => {
    for (const md of ["a | b", "| a | b |\n| c | d |", "| a | b |\n| --- |", "a \\| b\n--- \\| ---"]) {
      const blocks = markdownToBlocks(md);
      expect(blocks.map((block) => block.type)).toEqual(["paragraph"]);
      expect(blocksToMarkdown(blocks)).toBe(md);
    }
    expect(types("a\n---")).toEqual(["paragraph", "divider"]);
    expect(types("```\n| A |\n| --- |\n```")).toEqual(["code"]);
  });

  it("puts images below a table instead of splitting it", () => {
    const block = createBlock("table");
    const image = createImageBlock("/uploads/a.png", "shot");
    const result = insertImages([block], { blockId: block.id, text: "", start: 0, end: 0 }, [image]);
    expect(result.blocks.map((b) => b.type)).toEqual(["table", "image", "paragraph"]);
    expect(result.blocks[0]).toBe(block);
  });
});

describe("Editing a note table", () => {
  const table: TableData = { align: ["left", null], rows: [["A", "B"], ["1", "2"]] };

  it("sets a cell on one line", () => {
    expect(setCell(table, 1, 0, "one\r\ntwo ").rows).toEqual([["A", "B"], ["one two ", "2"]]);
  });

  it("adds and deletes rows and columns", () => {
    expect(insertRow(table, 1).rows).toEqual([["A", "B"], ["", ""], ["1", "2"]]);
    expect(deleteRow(table, 1).rows).toEqual([["A", "B"]]);
    expect(insertColumn(table, 1)).toEqual({ align: ["left", null, null], rows: [["A", "", "B"], ["1", "", "2"]] });
    expect(deleteColumn(table, 0)).toEqual({ align: [null], rows: [["B"], ["2"]] });
  });

  it("keeps the header row and the last column", () => {
    expect(deleteRow(table, 0)).toBe(table);
    const single: TableData = { align: [null], rows: [["A"]] };
    expect(deleteColumn(single, 0)).toBe(single);
  });
});
