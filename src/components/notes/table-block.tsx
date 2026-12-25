"use client";

import { Plus, Trash2, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { deleteColumn, deleteRow, insertColumn, insertRow, setCell, type TableData } from "./table";

const CELL_CLASS = "border border-line px-2.5 py-1.5 align-top text-sm leading-relaxed";
const HEADER_CLASS = "bg-bg font-semibold text-fg";

type CellPosition = { row: number; column: number };

/** The table as read, with its inline Markdown rendered. */
export function TablePreview({ table, renderText }: { table: TableData; renderText: (text: string) => ReactNode }) {
  const [header, ...body] = table.rows;
  const alignStyle = (column: number) => ({ textAlign: table.align[column] ?? ("start" as const) });
  return (
    <div className="my-3 overflow-x-auto">
      <table className="border-collapse">
        <thead>
          <tr>
            {header.map((cell, column) => (
              <th
                key={column}
                scope="col"
                dir="auto"
                style={alignStyle(column)}
                className={`${CELL_CLASS} ${HEADER_CLASS}`}
              >
                {renderText(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((cells, row) => (
            <tr key={row}>
              {cells.map((cell, column) => (
                <td key={column} dir="auto" style={alignStyle(column)} className={CELL_CLASS}>
                  {renderText(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TableButton({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted hover:bg-bg hover:text-fg disabled:opacity-40"
    >
      <Icon className="size-3" aria-hidden="true" />
      {label}
    </button>
  );
}

/** An editable table. Its buttons act on the cell that was focused last. */
export function TableBlock({
  table,
  onChange,
  onLeave,
  onExitBelow,
  onFocus,
  onBlur,
  blockRef,
}: {
  table: TableData;
  onChange: (table: TableData) => void;
  /** Moves the focus to the block above or below. Returns false when there is none. */
  onLeave: (delta: -1 | 1) => boolean;
  /** Continues writing in a new block below the table. */
  onExitBelow: () => void;
  onFocus: () => void;
  onBlur?: () => void;
  blockRef: (el: HTMLElement | null) => void;
}) {
  const { t } = useTranslation("notes");
  const cellRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const pendingFocusRef = useRef<CellPosition | null>(null);
  const [active, setActive] = useState<CellPosition | null>(null);
  const [rowCount, columnCount] = [table.rows.length, table.align.length];

  function focusCell({ row, column }: CellPosition) {
    const el = cellRefs.current.get(`${row}:${column}`);
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }

  // Cells added by a change exist only after it is rendered
  useEffect(() => {
    if (pendingFocusRef.current) focusCell(pendingFocusRef.current);
    pendingFocusRef.current = null;
  }, [table]);

  function change(next: TableData, focus: CellPosition) {
    pendingFocusRef.current = {
      row: Math.min(focus.row, next.rows.length - 1),
      column: Math.min(focus.column, next.align.length - 1),
    };
    onChange(next);
  }

  function addRow() {
    const row = active ? active.row + 1 : rowCount;
    change(insertRow(table, row), { row, column: active?.column ?? 0 });
  }

  function addColumn() {
    const column = active ? active.column + 1 : columnCount;
    change(insertColumn(table, column), { row: active?.row ?? 0, column });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>, { row, column }: CellPosition) {
    const { selectionStart, selectionEnd, value } = event.currentTarget;
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (row + 1 < rowCount) focusCell({ row: row + 1, column });
      else onExitBelow();
    } else if (event.key === "Tab") {
      const next = row * columnCount + column + (event.shiftKey ? -1 : 1);
      // Shift+Tab in the first cell goes on to the buttons above the table
      if (next < 0) return;
      event.preventDefault();
      const target = { row: Math.floor(next / columnCount), column: next % columnCount };
      if (target.row < rowCount) focusCell(target);
      else change(insertRow(table, rowCount), target);
    } else if (event.key === "ArrowUp" && selectionStart === 0 && selectionEnd === 0) {
      event.preventDefault();
      if (row > 0) focusCell({ row: row - 1, column });
      else onLeave(-1);
    } else if (event.key === "ArrowDown" && selectionStart === value.length && selectionEnd === value.length) {
      event.preventDefault();
      if (row + 1 < rowCount) focusCell({ row: row + 1, column });
      else onLeave(1);
    }
  }

  return (
    <div className="my-2">
      <div role="toolbar" aria-label={t("table.toolbarAria")} className="mb-1 flex flex-wrap items-center gap-1">
        <TableButton icon={Plus} label={t("table.row")} onClick={addRow} />
        <TableButton icon={Plus} label={t("table.column")} onClick={addColumn} />
        <TableButton
          icon={Trash2}
          label={t("table.deleteRow")}
          disabled={!active || active.row === 0}
          onClick={() => active && change(deleteRow(table, active.row), active)}
        />
        <TableButton
          icon={Trash2}
          label={t("table.deleteColumn")}
          disabled={!active || columnCount === 1}
          onClick={() => active && change(deleteColumn(table, active.column), active)}
        />
      </div>
      <div ref={blockRef} className="overflow-x-auto">
        <table className="border-collapse">
          <tbody>
            {table.rows.map((cells, row) => (
              <tr key={row}>
                {cells.map((cell, column) => {
                  const Cell = row === 0 ? "th" : "td";
                  const textStyle = { textAlign: table.align[column] ?? ("start" as const) };
                  return (
                    <Cell
                      key={column}
                      scope={row === 0 ? "col" : undefined}
                      className={`${CELL_CLASS} focus-within:bg-indigo-500/10 ${row === 0 ? HEADER_CLASS : "text-fg"}`}
                    >
                      {/* The hidden copy of the text gives the cell its size, so the field never needs to scroll */}
                      <div className="grid min-w-24 max-w-80">
                        <span
                          aria-hidden="true"
                          dir="auto"
                          className="invisible col-start-1 row-start-1 whitespace-pre-wrap wrap-anywhere"
                        >
                          {`${cell} `}
                        </span>
                        <textarea
                          ref={(el) => {
                            if (el) cellRefs.current.set(`${row}:${column}`, el);
                            else cellRefs.current.delete(`${row}:${column}`);
                          }}
                          rows={1}
                          cols={1}
                          dir="auto"
                          aria-label={
                            row === 0
                              ? t("table.headerAria", { column: column + 1 })
                              : t("table.cellAria", {
                                  header: table.rows[0][column] || t("table.columnFallback", { column: column + 1 }),
                                  row,
                                })
                          }
                          value={cell}
                          style={textStyle}
                          onChange={(event) => onChange(setCell(table, row, column, event.target.value))}
                          onKeyDown={(event) => handleKeyDown(event, { row, column })}
                          onFocus={() => {
                            setActive({ row, column });
                            onFocus();
                          }}
                          onBlur={onBlur}
                          className="col-start-1 row-start-1 w-full min-w-0 resize-none overflow-hidden wrap-anywhere bg-transparent outline-none"
                        />
                      </div>
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
