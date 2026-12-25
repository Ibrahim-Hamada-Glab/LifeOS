import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/uploads/route";
import { GET } from "@/app/uploads/[name]/route";
import { MAX_IMAGE_BYTES } from "@/lib/limits";

const blob = vi.hoisted(() => ({ put: vi.fn(), get: vi.fn() }));
vi.mock("@vercel/blob", () => blob);

const HOST = "localhost:3000";
const PNG = Buffer.from("89504e470d0a1a0a00000000", "hex");
let folder: string;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "lifeos-uploads-"));
  vi.spyOn(process, "cwd").mockReturnValue(folder);
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
  vi.stubEnv("VERCEL", "");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  blob.put.mockReset();
  blob.get.mockReset();
});

function upload(bytes: Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) {
  const body = new FormData();
  body.append("file", new File([bytes], "../../shot.png", { type: "image/png" }));
  const request = new Request(`http://${HOST}/api/uploads`, { method: "POST", headers: { host: HOST, ...headers }, body });
  return POST(request, { params: Promise.resolve({}) });
}
const read = (name: string) => GET(new Request(`http://${HOST}/uploads/x`), { params: Promise.resolve({ name }) });

describe("image uploads", () => {
  it("saves an image on this computer and serves it again", async () => {
    const response = await upload(new Uint8Array(PNG), { origin: `http://${HOST}` });
    expect(response.status).toBe(201);
    const { url } = await response.json();
    expect(url).toMatch(/^\/uploads\/[0-9a-f-]{36}\.png$/);
    expect(readdirSync(path.join(folder, "public", "uploads"))).toEqual([path.basename(url)]);

    const image = await read(path.basename(url));
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await image.arrayBuffer())).toEqual(PNG);
  });

  it("rejects files that are not images, whatever type they claim, and large ones", async () => {
    expect((await upload(new Uint8Array(Buffer.from("<svg onload=alert(1)>")))).status).toBe(400);
    const large = new Uint8Array(MAX_IMAGE_BYTES + 1);
    large.set(PNG);
    expect((await upload(large)).status).toBe(400);
  });

  it.each(["https://evil.example", "null"])("rejects a form posted by %s", async (origin) => {
    expect((await upload(new Uint8Array(PNG), { origin })).status).toBe(403);
  });

  it.each(["../../package.json", "a.png", "..%2Fx.png"])("does not serve %s", async (name) => {
    expect((await read(name)).status).toBe(404);
  });

  it("uses private Blob storage when its token is set", async () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "test-token");
    const { url } = await (await upload(new Uint8Array(PNG))).json();
    const options = { access: "private", token: "test-token" };
    expect(blob.put).toHaveBeenCalledWith(url.slice(1), PNG, { ...options, contentType: "image/png" });

    blob.get.mockResolvedValue({ statusCode: 200, stream: new Blob([new Uint8Array(PNG)]).stream() });
    expect((await read(path.basename(url))).status).toBe(200);
    expect(blob.get).toHaveBeenCalledWith(url.slice(1), options);
    blob.get.mockResolvedValue(null);
    expect((await read(path.basename(url))).status).toBe(404);
  });

  it("explains what is missing on Vercel without Blob storage", async () => {
    vi.stubEnv("VERCEL", "1");
    const response = await upload(new Uint8Array(PNG));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("BLOB_READ_WRITE_TOKEN");
  });
});
