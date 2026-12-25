"use client";

import { ImageOff } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { EditorBlock } from "./blocks";

const MIN_WIDTH = 80;
const KEYBOARD_STEP = 20;

/** The image itself, shared by the editor and the preview. Height follows width, so its shape never changes. */
export function NoteImage({ block, width = block.width }: { block: EditorBlock; width?: number }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (failedSrc === block.src) {
    return (
      <span className="flex items-center gap-2 rounded-lg border border-line bg-bg px-3 py-4 text-xs text-muted">
        <ImageOff className="size-4" aria-hidden="true" />
        Image not found
      </span>
    );
  }
  return (
    <img
      src={block.src}
      alt={block.text}
      draggable={false}
      onError={() => setFailedSrc(block.src ?? null)}
      style={width ? { width } : undefined}
      className="block h-auto max-w-full rounded-lg"
    />
  );
}

/** An image that can be selected, resized by its handle, and deleted from the keyboard. */
export function ImageBlock({
  block,
  onResize,
  onKeyDown,
  onFocus,
  onBlur,
  blockRef,
}: {
  block: EditorBlock;
  onResize: (width: number) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  onFocus: () => void;
  onBlur?: () => void;
  blockRef: (el: HTMLElement | null) => void;
}) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const [dragWidth, setDragWidth] = useState<number | null>(null);

  const currentWidth = () => frameRef.current?.offsetWidth ?? MIN_WIDTH;

  function clampWidth(width: number): number {
    const available = frameRef.current?.parentElement?.clientWidth ?? width;
    return Math.round(Math.max(MIN_WIDTH, Math.min(width, available)));
  }

  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: event.clientX, startWidth: currentWidth() };
  }

  function handlePointerMove(event: PointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (drag) setDragWidth(clampWidth(drag.startWidth + event.clientX - drag.startX));
  }

  function finishDrag(save: boolean) {
    if (save && dragRef.current && dragWidth !== null) onResize(dragWidth);
    dragRef.current = null;
    setDragWidth(null);
  }

  function handleResizeKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    onResize(clampWidth(currentWidth() + (event.key === "ArrowRight" ? KEYBOARD_STEP : -KEYBOARD_STEP)));
  }

  return (
    <div className="my-3">
      <div
        ref={(el) => {
          frameRef.current = el;
          blockRef(el);
        }}
        role="group"
        tabIndex={0}
        aria-label={`Image: ${block.text || "no description"}. Press Delete to remove it.`}
        onClick={() => frameRef.current?.focus()}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
        className="group/image relative w-fit max-w-full rounded-lg outline-none focus-within:ring-2 focus-within:ring-accent"
      >
        <NoteImage block={block} width={dragWidth ?? block.width} />
        <button
          type="button"
          aria-label="Resize image with the left and right arrow keys"
          title="Drag to resize"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={() => finishDrag(true)}
          onPointerCancel={() => finishDrag(false)}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={handleResizeKey}
          className="absolute -bottom-1.5 -end-1.5 size-4 cursor-nwse-resize touch-none rounded-full border-2 border-surface bg-accent opacity-0 group-focus-within/image:opacity-100 group-hover/image:opacity-100"
        />
      </div>
    </div>
  );
}
