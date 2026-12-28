import { handle, readBody } from "@/lib/api";
import { backupSchema, clearAllData, exportBackup, importBackup } from "./backup";

export const dynamic = "force-dynamic";

const STREAM_CHUNK_BYTES = 64 * 1024;

/** Streams the JSON export so large lesson libraries stay under Vercel's 4.5 MB buffered response cap. */
export const GET = handle(async () => {
  const bytes = new TextEncoder().encode(JSON.stringify(await exportBackup()));
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += STREAM_CHUNK_BYTES) {
        controller.enqueue(bytes.subarray(offset, offset + STREAM_CHUNK_BYTES));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
});

export const POST = handle(async (request) => {
  await importBackup(await readBody(request, backupSchema));
  return { ok: true };
});
export const DELETE = handle(async () => {
  await clearAllData();
  return { ok: true };
});
