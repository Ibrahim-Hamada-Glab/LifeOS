import { z } from "zod";
import { brokenConstraint } from "@/db/errors";
import { MAX_GUEST_BODY_CHARS } from "@/lib/limits";
import { isGuest } from "@/lib/tenant";
import {
  GuestLimitError,
  GuestNotAllowedError,
  InvalidInputError,
  NotFoundError,
  NotLoggedInError,
} from "@/services/errors";

class UnsupportedMediaTypeError extends Error {}

type Context<P> = { params: Promise<P> };
type Handler<P> = (request: Request, params: P) => unknown;

/** Reads and validates a JSON body. */
export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  // Requiring JSON stops other websites from posting to this API with a plain form.
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    throw new UnsupportedMediaTypeError("Send the body as application/json");
  }
  const text = await request.text();
  if (text.length > MAX_GUEST_BODY_CHARS && (await isGuest())) {
    throw new InvalidInputError("This is too long for a guest user");
  }
  return schema.parse(JSON.parse(text));
}

export function readQuery<T>(request: Request, schema: z.ZodType<T>): T {
  return schema.parse(Object.fromEntries(new URL(request.url).searchParams));
}

function toErrorResponse(error: unknown): Response {
  const fail = (status: number, message: string) => Response.json({ error: message }, { status });

  if (error instanceof z.ZodError) return fail(400, z.prettifyError(error));
  if (error instanceof SyntaxError) return fail(400, "The body is not valid JSON");
  if (error instanceof InvalidInputError) return fail(400, error.message);
  if (error instanceof NotLoggedInError) return fail(401, error.message);
  if (error instanceof GuestNotAllowedError) return fail(403, error.message);
  if (error instanceof GuestLimitError) return fail(429, error.message);
  if (error instanceof NotFoundError) return fail(404, error.message);
  if (error instanceof UnsupportedMediaTypeError) return fail(415, error.message);

  const broken = brokenConstraint(error);
  if (broken === "foreign key") return fail(400, "A linked item does not exist");
  if (broken === "unique") return fail(409, "An item with this value already exists");

  console.error(error);
  return fail(500, "Something went wrong");
}

/** Wraps a service call as a route handler: JSON result, 204 when there is none, or its own Response. */
export function handle<P = Record<string, never>>(handler: Handler<P>, status = 200) {
  return async (request: Request, context: Context<P>): Promise<Response> => {
    try {
      const result = await handler(request, await context.params);
      if (result instanceof Response) return result;
      return result === undefined ? new Response(null, { status: 204 }) : Response.json(result, { status });
    } catch (error) {
      return toErrorResponse(error);
    }
  };
}
