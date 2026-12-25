import { z } from "zod";
import { InvalidInputError, NotFoundError } from "@/services/errors";

class UnsupportedMediaTypeError extends Error {}

type Context<P> = { params: Promise<P> };
type Handler<P> = (request: Request, params: P) => unknown;

/** Reads and validates a JSON body. */
export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  // Requiring JSON stops other websites from posting to this local API with a plain form.
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    throw new UnsupportedMediaTypeError("Send the body as application/json");
  }
  return schema.parse(await request.json());
}

export function readQuery<T>(request: Request, schema: z.ZodType<T>): T {
  return schema.parse(Object.fromEntries(new URL(request.url).searchParams));
}

function sqliteCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  return sqliteCode(error.cause);
}

function toErrorResponse(error: unknown): Response {
  const fail = (status: number, message: string) => Response.json({ error: message }, { status });

  if (error instanceof z.ZodError) return fail(400, z.prettifyError(error));
  if (error instanceof SyntaxError) return fail(400, "The body is not valid JSON");
  if (error instanceof InvalidInputError) return fail(400, error.message);
  if (error instanceof NotFoundError) return fail(404, error.message);
  if (error instanceof UnsupportedMediaTypeError) return fail(415, error.message);

  const code = sqliteCode(error);
  if (code === "SQLITE_CONSTRAINT_FOREIGNKEY") return fail(400, "A linked item does not exist");
  if (code === "SQLITE_CONSTRAINT_UNIQUE") return fail(409, "An item with this value already exists");

  console.error(error);
  return fail(500, "Something went wrong");
}

/** Wraps a service call as a route handler: JSON result, or 204 when there is none. */
export function handle<P = Record<string, never>>(handler: Handler<P>, status = 200) {
  return async (request: Request, context: Context<P>): Promise<Response> => {
    try {
      const result = await handler(request, await context.params);
      return result === undefined ? new Response(null, { status: 204 }) : Response.json(result, { status });
    } catch (error) {
      return toErrorResponse(error);
    }
  };
}
