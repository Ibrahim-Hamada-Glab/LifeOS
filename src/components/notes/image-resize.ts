export const MIN_IMAGE_WIDTH = 80;

/**
 * The width after moving the resize handle by `delta` pixels to the right.
 * The handle is on the left in right-to-left layouts, so moving right makes the image smaller there.
 */
export function resizedWidth(start: number, delta: number, available: number, rightToLeft: boolean): number {
  const width = start + (rightToLeft ? -delta : delta);
  return Math.round(Math.max(MIN_IMAGE_WIDTH, Math.min(width, available)));
}
