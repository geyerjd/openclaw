import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGatewayHttpServer } from "./server-http.js";

const TOKEN = "synthetic-sanitizer-test";
const CSRF = "s".repeat(43);
const JOB = "j".repeat(43);
let origin = "";
let upstream: ReturnType<typeof vi.fn>;
let server: ReturnType<typeof createServer>;
const realFetch = globalThis.fetch;

beforeEach(async () => {
  upstream = vi.fn(
    async (_input: string | URL | Request, _init?: RequestInit) =>
      new Response(`<meta name="csrf-token" content="${CSRF}">`),
  );
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).startsWith("http://127.0.0.1:8765")) {
      return upstream(input, init);
    }
    return realFetch(input, init);
  });
  server = createGatewayHttpServer({
    clients: new Set(),
    controlUiEnabled: true,
    controlUiBasePath: "/claw",
    resolvedAuth: { mode: "token", token: TOKEN, allowTailscale: false },
    getRuntimeConfig: () => ({
      gateway: { auth: { mode: "token", token: TOKEN }, controlUi: { allowedOrigins: [origin] } },
    }),
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});
function get(path = "/session", headers: Record<string, string> = {}) {
  return realFetch(`${origin}/api/document-sanitizer${path}`, { headers });
}
function post(path = "/proxy/api/sanitize-text", extra: Record<string, string> = {}) {
  return realFetch(`${origin}/api/document-sanitizer${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Origin: origin,
      "Content-Type": "application/json",
      "X-CSRF-Token": CSRF,
      ...extra,
    },
    body: JSON.stringify({ text: "synthetic only", model: "local-approved", mode: "strict" }),
  });
}
const auth = { Authorization: `Bearer ${TOKEN}` };
describe("sanitizer authenticated HTTP boundary", () => {
  it("rejects absent and wrong credentials without upstream access", async () => {
    expect((await get()).status).toBe(401);
    expect((await get("/session", { Authorization: "Bearer wrong" })).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });
  it("rejects query credentials and noncanonical paths", async () => {
    for (const path of [
      `/session?token=${TOKEN}`,
      "/proxy//evil/api/models",
      "/proxy/api/%6dodels",
      "/proxy/api/models?x=1",
    ]) {
      expect((await get(path, auth)).status).toBeGreaterThanOrEqual(400);
    }
    expect(upstream).not.toHaveBeenCalled();
  });
  it("returns a session through standard bearer auth", async () => {
    const res = await get("/session", auth);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ csrfToken: CSRF });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
  it("requires origin and CSRF and limits methods", async () => {
    expect((await post(undefined, { Origin: "https://wrong.invalid" })).status).toBe(403);
    expect((await post(undefined, { "X-CSRF-Token": "" })).status).toBe(403);
    expect((await get("/proxy/api/sanitize-text", auth)).status).toBe(405);
    expect(upstream).not.toHaveBeenCalled();
  });
  it("preserves selected model, strict mode and upstream CSRF without credentials", async () => {
    upstream.mockResolvedValue(new Response('{"job_id":"synthetic"}', { status: 202 }));
    expect((await post()).status).toBe(202);
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:8765/api/sanitize-text");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      "x-csrf-token": CSRF,
      origin: "http://127.0.0.1:8765",
    });
    expect(JSON.parse(Buffer.from(init.body).toString())).toMatchObject({
      model: "local-approved",
      mode: "strict",
    });
  });
  it("preserves binary bytes and only safe response headers", async () => {
    const bytes = new Uint8Array([0, 255, 127, 13, 10]);
    upstream.mockResolvedValue(
      new Response(bytes, {
        headers: {
          "Content-Disposition": 'attachment; filename="safe.pdf"',
          "Set-Cookie": "never=forward",
          "Content-Type": "application/pdf",
        },
      }),
    );
    const res = await get(`/proxy/api/download/${JOB}/0`, auth);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="safe.pdf"');
    expect(res.headers.has("set-cookie")).toBe(false);
  });
  it("refuses redirects and oversized or malformed upstream responses", async () => {
    upstream.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { Location: "https://not-local.invalid" } }),
    );
    expect((await get("/proxy/api/models", auth)).status).toBe(502);
    upstream.mockResolvedValueOnce(new Response("not a session"));
    expect((await get("/session", auth)).status).toBe(503);
    upstream.mockResolvedValueOnce(new Response(new Uint8Array(1024 * 1024 + 1)));
    expect((await get("/session", auth)).status).toBe(502);
  });
  it("does not expose upstream transport errors", async () => {
    upstream.mockRejectedValueOnce(new Error("private upstream detail"));
    const res = await get("/session", auth);
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("private");
  });
  it("serves the configured Control UI base path", async () => {
    const res = await realFetch(`${origin}/claw/api/document-sanitizer/session`, { headers: auth });
    expect(res.status).toBe(200);
  });
  it("rejects oversized upload bodies before upstream access", async () => {
    const res = await realFetch(`${origin}/api/document-sanitizer/proxy/api/sanitize-file`, {
      method: "POST",
      headers: {
        ...auth,
        Origin: origin,
        "X-CSRF-Token": CSRF,
        "Content-Type": "multipart/form-data; boundary=synthetic",
      },
      body: new Uint8Array(25 * 1024 * 1024 + 65537),
    });
    expect(res.status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });
});
