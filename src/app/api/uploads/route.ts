import { handle } from "@/lib/api";
import { MAX_IMAGE_BYTES, MAX_IMAGE_MESSAGE } from "@/lib/limits";
import { InvalidInputError } from "@/services/errors";
import { saveImage } from "@/services/uploads";

/** Room for the multipart boundaries and headers around the image. */
const FORM_OVERHEAD_BYTES = 10_000;

/** Browsers let any website post a form here, and always say which site it came from. */
function isFromAnotherSite(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  return !URL.canParse(origin) || new URL(origin).host !== request.headers.get("host");
}

export const POST = handle(async (request) => {
  if (isFromAnotherSite(request)) {
    return Response.json({ error: "Uploads from other websites are not allowed", code: "crossSiteUpload" }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) {
    throw new InvalidInputError("Send the image as multipart/form-data");
  }
  // Checked before the body is read into memory.
  if (Number(request.headers.get("content-length")) > MAX_IMAGE_BYTES + FORM_OVERHEAD_BYTES) {
    throw new InvalidInputError(MAX_IMAGE_MESSAGE, "imageTooLarge");
  }
  const file = (await request.formData()).get("file");
  if (!(file instanceof Blob)) throw new InvalidInputError("Add the image in a field named file");
  return saveImage(file);
}, 201);
