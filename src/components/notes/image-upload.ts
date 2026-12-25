import { ApiError, apiFetch } from "@/lib/client-api";
import { IMAGE_TYPES, IMAGE_TYPES_MESSAGE, MAX_IMAGE_BYTES, MAX_IMAGE_MESSAGE } from "@/lib/limits";
import { createImageBlock, type EditorBlock } from "./blocks";

async function uploadImage(file: File): Promise<EditorBlock> {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) throw new ApiError(IMAGE_TYPES_MESSAGE, 400);
  if (file.size > MAX_IMAGE_BYTES) throw new ApiError(MAX_IMAGE_MESSAGE, 400);
  const body = new FormData();
  body.append("file", file);
  const { url } = await apiFetch<{ url: string }>("/api/uploads", { method: "POST", body });
  return createImageBlock(url, file.name.replace(/\.[^.]+$/, ""));
}

/** Uploads every file. One failure does not lose the others. */
export async function uploadImages(files: File[]): Promise<{ images: EditorBlock[]; error: string | null }> {
  const results = await Promise.allSettled(files.map(uploadImage));
  const failure = results.find((result) => result.status === "rejected");
  return {
    images: results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : [])),
    error: failure
      ? failure.reason instanceof ApiError
        ? failure.reason.message
        : "Could not upload the image. Check your connection and try again."
      : null,
  };
}
