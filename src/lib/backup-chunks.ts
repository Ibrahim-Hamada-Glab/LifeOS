/** Leaves headroom below Vercel's 4.5 MB serverless request body cap. */
export const MAX_BACKUP_REQUEST_BYTES = 3_500_000;
/** Keeps each chunked lesson restore request well below Vercel's 4.5 MB cap. */
export const MAX_LESSON_CHUNK_BYTES = 2_500_000;

const encoder = new TextEncoder();

export const utf8ByteLength = (text: string): number => encoder.encode(text).length;

/**
 * Splits lesson rows into batches whose `{ lessons: [...] }` JSON fits within `maxBytes`.
 * A single row that exceeds `maxBytes` on its own is still emitted as a one-item batch.
 */
export function chunkBackupLessons<T>(lessons: readonly T[], maxBytes = MAX_LESSON_CHUNK_BYTES): T[][] {
  if (lessons.length === 0) return [];
  const wrapperBytes = utf8ByteLength('{"lessons":[]}');
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = wrapperBytes;

  for (const lesson of lessons) {
    const itemBytes = utf8ByteLength(JSON.stringify(lesson));
    const commaBytes = current.length > 0 ? 1 : 0;
    if (current.length > 0 && currentBytes + commaBytes + itemBytes > maxBytes) {
      chunks.push(current);
      current = [lesson];
      currentBytes = wrapperBytes + itemBytes;
    } else {
      current.push(lesson);
      currentBytes += commaBytes + itemBytes;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** Returns the first duplicate lesson slug across `lessons`, or null when all slugs are distinct. */
export function findDuplicateLessonSlug(lessons: readonly unknown[]): string | null {
  const seen = new Set<string>();
  for (const row of lessons) {
    if (!row || typeof row !== "object") continue;
    const slug = (row as { slug?: unknown }).slug;
    if (typeof slug !== "string") continue;
    if (seen.has(slug)) return slug;
    seen.add(slug);
  }
  return null;
}
