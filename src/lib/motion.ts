import { useLayoutEffect, useRef, type RefObject } from "react";

/** Keep in step with --ease-stop in globals.css. */
const EASE_STOP = "cubic-bezier(0.3, 0, 0.1, 1)";
const CAPTURE_MS = 320;
const MOVE_MS = 260;

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The Inbox symbol on screen: the sidebar's when it shows, otherwise the top bar's. */
function visibleInbox(): Element | undefined {
  return [...document.querySelectorAll("[data-inbox-target]")].find((element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.right > 0 && box.left < window.innerWidth;
  });
}

/**
 * The capture: shrinks a copy of the saved text from where it was written into the Inbox symbol.
 * It is only a picture. The note is already saved and counted when this runs.
 */
export function flyToInbox(text: string, from: DOMRect) {
  const target = visibleInbox();
  if (!target || reducedMotion()) return;
  const to = target.getBoundingClientRect();
  const note = document.createElement("div");
  note.className = "capture-note";
  note.setAttribute("aria-hidden", "true");
  note.dir = "auto";
  note.textContent = text.slice(0, 80);
  Object.assign(note.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px` });
  document.body.append(note);
  const box = note.getBoundingClientRect();
  const x = to.left + to.width / 2 - (box.left + box.width / 2);
  const y = to.top + to.height / 2 - (box.top + box.height / 2);
  const flight = note.animate(
    [{ transform: "none" }, { transform: `translate(${x}px, ${y}px) scale(${to.width / box.width})` }],
    { duration: CAPTURE_MS, easing: EASE_STOP },
  );
  flight.onfinish = flight.oncancel = () => note.remove();
}

/**
 * The move: when `order` changes, the list's rows slide from their old places to their new ones.
 * The rows need an opaque background and `position: relative`, because they pass over each other.
 */
export function useSlidingRows(listRef: RefObject<HTMLElement | null>, order: string) {
  const places = useRef(new WeakMap<Element, number>());
  const lastOrder = useRef(order);

  // Runs after every render, so the places are up to date when the order changes.
  useLayoutEffect(() => {
    const orderChanged = lastOrder.current !== order;
    lastOrder.current = order;
    const rows = [...(listRef.current?.children ?? [])] as HTMLElement[];
    const slide = orderChanged && !reducedMotion();
    for (const row of rows) {
      const before = places.current.get(row);
      places.current.set(row, row.offsetTop);
      const distance = before === undefined ? 0 : before - row.offsetTop;
      if (!slide || distance === 0) continue;
      // A row going down passes under the ones that close the gap.
      const zIndex = distance < 0 ? 0 : 1;
      row.animate([{ transform: `translateY(${distance}px)`, zIndex }, { transform: "none", zIndex }], {
        duration: MOVE_MS,
        easing: EASE_STOP,
      });
    }
  });
}
