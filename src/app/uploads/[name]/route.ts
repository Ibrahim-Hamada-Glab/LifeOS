import { handle } from "@/lib/api";
import { readImage } from "@/services/uploads";

/** Serves note images. src/proxy.ts puts them behind the login, like every other page. */
export const GET = handle<{ name: string }>(async (_request, { name }) => {
  const { body, type } = await readImage(name);
  return new Response(body, {
    headers: {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      // Names are unique and files never change. "private" keeps them out of shared caches.
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
});
