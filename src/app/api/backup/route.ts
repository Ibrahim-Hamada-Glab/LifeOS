import { createGunzip } from "node:zlib";
import { handle, readBody } from "@/lib/api";
import { requireOwner } from "@/lib/tenant";
import { InvalidInputError } from "@/services/errors";
import { backupSchema, clearAllData, exportBackup, importBackup, type Backup } from "./backup";

export const dynamic = "force-dynamic";

const STREAM_CHUNK_BYTES = 64 * 1024;
/** Guards against gzip bombs while allowing large lesson libraries to restore atomically. */
const MAX_DECOMPRESSED_BACKUP_BYTES = 50 * 1024 * 1024;
/** Node's code for compressed data that stops before its end. */
const GZIP_ENDED_EARLY = "Z_BUF_ERROR";

function gunzipWithLimit(compressed: Uint8Array, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const gunzip = createGunzip();
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      gunzip.destroy();
      reject(error);
    };
    gunzip.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        fail(new InvalidInputError("The backup file is too large", "backupTooLarge"));
        return;
      }
      chunks.push(chunk);
    });
    gunzip.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total).toString("utf8"));
    });
    gunzip.on("error", (error: NodeJS.ErrnoException) => {
      // Next.js cuts bodies off at 10 MB when the app has a proxy, so a larger upload ends too early.
      if (error.code === GZIP_ENDED_EARLY) fail(new InvalidInputError("The backup upload is too large", "backupTooLarge"));
      else fail(new InvalidInputError("The backup file is not valid gzip", "backupInvalid"));
    });
    gunzip.end(compressed);
  });
}

async function readBackupBody(request: Request): Promise<Backup | Response> {
  const encoding = request.headers.get("content-encoding")?.trim().toLowerCase();
  if (!encoding) return readBody(request, backupSchema);
  if (encoding !== "gzip") {
    throw new InvalidInputError("Unsupported Content-Encoding", "backupInvalid");
  }
  // Same CSRF guard as readBody: require application/json so plain HTML forms cannot post here.
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Send the body as application/json", code: "wrongMediaType" }, { status: 415 });
  }
  await requireOwner();
  const text = await gunzipWithLimit(new Uint8Array(await request.arrayBuffer()), MAX_DECOMPRESSED_BACKUP_BYTES);
  return backupSchema.parse(JSON.parse(text));
}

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
  const parsed = await readBackupBody(request);
  if (parsed instanceof Response) return parsed;
  await importBackup(parsed);
  return { ok: true };
});
export const DELETE = handle(async () => {
  await clearAllData();
  return { ok: true };
});
