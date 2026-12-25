import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as route from "./route";

const URL_ = "http://localhost/api/mcp";
const KEY = "test-mcp-key";

beforeEach(() => {
  vi.stubEnv("LIFEOS_DB_PATH", path.join(mkdtempSync(path.join(tmpdir(), "lifeos-http-")), "test.db"));
  vi.stubEnv("MCP_API_KEY", KEY);
});
afterEach(() => vi.unstubAllEnvs());

const send = (method: "GET" | "POST" | "DELETE", authorization?: string) =>
  route[method](new Request(URL_, { method, headers: authorization ? { authorization } : {} }));

it("answers 401 without the right key, for every method", async () => {
  for (const method of ["GET", "POST", "DELETE"] as const) {
    for (const header of [undefined, "Bearer wrong", KEY, "Bearer "]) {
      expect((await send(method, header)).status).toBe(401);
    }
  }
  expect((await send("GET", `Bearer ${KEY}`)).status).toBe(405);
});

it("answers 401 to everything when no key is configured", async () => {
  vi.stubEnv("MCP_API_KEY", "");
  expect((await send("POST", "Bearer ")).status).toBe(401);
  expect((await send("POST", "Bearer undefined")).status).toBe(401);
});

it("serves tools and resources to a real client", async () => {
  const client = new Client({ name: "test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(URL_), {
    requestInit: { headers: { Authorization: `Bearer ${KEY}` } },
    fetch: async (url, init) => {
      const request = new Request(url, init);
      return route[request.method as "GET" | "POST"](request);
    },
  });
  await client.connect(transport);
  expect((await client.listTools()).tools).toHaveLength(20);
  const result = await client.callTool({ name: "create_note", arguments: { title: "From afar" } });
  expect(result.isError).toBeFalsy();
  const { resources } = await client.listResources();
  expect(resources.map((resource) => resource.name)).toContain("From afar");
  await client.close();
});
