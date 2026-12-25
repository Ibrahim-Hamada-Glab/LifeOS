import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { IMAGE_TYPES, IMAGE_TYPES_MESSAGE, MAX_IMAGE_BYTES, MAX_IMAGE_MESSAGE, type ImageType } from "@/lib/limits";
import { requireOwner } from "@/lib/tenant";
import { InvalidInputError, NotFoundError } from "./errors";

const EXTENSIONS: Record<ImageType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};
/** Only names made by saveImage, so a request can never reach another file. */
const NAME_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(png|jpg|gif|webp)$/;

const localPath = (name: string) => path.join(process.cwd(), "public", "uploads", name);
const blobPath = (name: string) => `uploads/${name}`;
const blobToken = () => process.env.BLOB_READ_WRITE_TOKEN || undefined;

/** Reads the type from the first bytes, because the type a client sends can be wrong. */
function detectImageType(bytes: Buffer): ImageType | undefined {
  const ascii = (start: number, end: number) => bytes.toString("latin1", start, end);
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (ascii(0, 3) === "\xff\xd8\xff") return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(ascii(0, 6))) return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return undefined;
}

/** Stores an image in private Vercel Blob storage when its token is set, otherwise on this computer. */
export async function saveImage(file: Blob): Promise<{ url: string }> {
  await requireOwner();
  if (file.size > MAX_IMAGE_BYTES) throw new InvalidInputError(MAX_IMAGE_MESSAGE, "imageTooLarge");
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = detectImageType(bytes);
  if (!type) throw new InvalidInputError(IMAGE_TYPES_MESSAGE, "imageType");

  const name = `${randomUUID()}.${EXTENSIONS[type]}`;
  const token = blobToken();
  if (token) {
    const { put } = await import("@vercel/blob");
    await put(blobPath(name), bytes, { access: "private", contentType: type, token });
  } else if (process.env.VERCEL) {
    throw new InvalidInputError("Set BLOB_READ_WRITE_TOKEN to add images: files are not kept on Vercel", "blobTokenMissing");
  } else {
    const target = localPath(name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  return { url: `/uploads/${name}` };
}

/** Looks on this computer first, so images saved before Blob storage was set up keep working. */
export async function readImage(name: string): Promise<{ body: BodyInit; type: ImageType }> {
  await requireOwner();
  const extension = NAME_PATTERN.exec(name)?.[1];
  const type = IMAGE_TYPES.find((candidate) => EXTENSIONS[candidate] === extension);
  if (!type) throw new NotFoundError("Image");

  try {
    return { body: new Uint8Array(await readFile(localPath(name))), type };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const token = blobToken();
  if (token) {
    const { get } = await import("@vercel/blob");
    const blob = await get(blobPath(name), { access: "private", token });
    if (blob?.statusCode === 200) return { body: blob.stream, type };
  }
  throw new NotFoundError("Image");
}
