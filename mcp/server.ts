import path from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { getDb } from "@/db/client";
import { parseTimeZone, registerTimeZoneReader } from "@/lib/date";
import { createServer } from "./create-server";

async function main() {
  // Respect LIFEOS_TIMEZONE when configured for local stdio MCP, otherwise use the host machine timezone.
  const configuredTz = parseTimeZone(process.env.LIFEOS_TIMEZONE);
  if (configuredTz) registerTimeZoneReader(() => configuredTz);

  // Clients start this process from any folder, but the database and migrations are
  // found relative to the project root. The built server.mjs sits next to this file.
  process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
  await getDb(); // Fail at startup, not on the first tool call.
  await createServer().connect(new StdioServerTransport());
}

// Not a top-level await: tsx runs this file as CommonJS, which does not support it.
main().catch((error) => {
  // stdout carries the protocol, so errors go to stderr.
  console.error("LifeOS MCP server failed to start:", error);
  process.exit(1);
});
