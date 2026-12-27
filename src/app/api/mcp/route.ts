import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { OWNER_TENANT } from "@/db/schema";
import { hasMcpKey } from "@/lib/auth";
import { runAsTenant } from "@/lib/tenant";
import { getServerFallbackTimeZone, runWithTimeZone } from "@/lib/timezone";
import { createServer } from "../../../../mcp/create-server";

export const dynamic = "force-dynamic";

const JSON_RPC_ERROR = -32000;

function refuse(status: number, message: string, headers: Record<string, string>) {
  const body = { jsonrpc: "2.0", error: { code: JSON_RPC_ERROR, message }, id: null };
  return Response.json(body, { status, headers });
}

const unauthorized = () => refuse(401, "Unauthorized", { "WWW-Authenticate": "Bearer" });

/**
 * The same MCP server as mcp/server.ts, over HTTP. Each request gets its own server and no session,
 * because on Vercel the next request may reach another instance.
 */
export async function POST(request: Request): Promise<Response> {
  if (!hasMcpKey(request.headers.get("authorization"))) return unauthorized();

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const server = createServer();
  await server.connect(transport);
  try {
    // The key belongs to the owner, whatever cookies the request carries.
    return await runWithTimeZone(getServerFallbackTimeZone(), () =>
      runAsTenant(OWNER_TENANT, () => transport.handleRequest(request)),
    );
  } finally {
    await server.close();
  }
}

/** Without sessions there is no event stream to open and no session to end. */
function methodNotAllowed(request: Request): Response {
  if (!hasMcpKey(request.headers.get("authorization"))) return unauthorized();
  return refuse(405, "Method not allowed", { Allow: "POST" });
}

export { methodNotAllowed as DELETE, methodNotAllowed as GET };
