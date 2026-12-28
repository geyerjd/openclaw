import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { setRuntimeConfigSnapshot } from "../config/runtime-snapshot.js";
import { approveDevicePairing } from "../infra/device-pairing-approval.js";
import { ensureDeviceToken, revokeDeviceToken } from "../infra/device-pairing-tokens.js";
import { requestDevicePairing } from "../infra/device-pairing.js";
import { withOpenClawTestState } from "../test-utils/openclaw-test-state.js";
import { isSanitizerRequest } from "./document-sanitizer-policy.js";
import { createGatewayHttpServer } from "./server-http.js";
import { resolveSharedGatewaySessionGeneration } from "./server/ws-shared-generation.js";

const TOKEN = "synthetic-sanitizer-test";
const CSRF = "s".repeat(43);
const JOB = "j".repeat(43);
let origin = "";
type Upstream = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
let upstream: Mock<Upstream>;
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
    handleHooksRequest: async () => false,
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
  vi.useRealTimers();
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
    const [url, maybeInit] = upstream.mock.calls[0]!;
    if (!maybeInit) {
      throw new Error("Expected upstream request init");
    }
    const init = maybeInit;
    expect(url).toBe("http://127.0.0.1:8765/api/sanitize-text");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      "x-csrf-token": CSRF,
      origin: "http://127.0.0.1:8765",
    });
    expect(JSON.parse(Buffer.from(init.body as Uint8Array).toString())).toMatchObject({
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
  it("preserves a valid-looking wrong CSRF refusal from the backend", async () => {
    upstream.mockImplementationOnce(async (_input, init) => {
      expect(init?.headers).toMatchObject({ "x-csrf-token": "w".repeat(43) });
      return new Response('{"error":"REQUEST_FORBIDDEN"}', { status: 403 });
    });
    const response = await post(undefined, { "X-CSRF-Token": "w".repeat(43) });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "REQUEST_FORBIDDEN" });
  });
  it("keeps concurrent bodies and responses separate", async () => {
    upstream.mockImplementation(async (_input, init) => {
      const data = JSON.parse(Buffer.from(init?.body as Uint8Array).toString());
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      return new Response(JSON.stringify({ model: data.model }));
    });
    const requests = ["first", "second", "third"].map(async (model) => {
      const response = await realFetch(`${origin}/api/document-sanitizer/proxy/api/sanitize-text`, {
        method: "POST",
        headers: {
          ...auth,
          Origin: origin,
          "Content-Type": "application/json",
          "X-CSRF-Token": CSRF,
        },
        body: JSON.stringify({ text: "synthetic", mode: "strict", model }),
      });
      expect(await response.json()).toEqual({ model });
    });
    await Promise.all(requests);
    expect(upstream).toHaveBeenCalledTimes(3);
  });
  it.each([false, true])("bounds upstream deadline (write=%s)", async (write) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    upstream.mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        }),
    );
    const pending = write ? post() : get("/session", auth);
    await vi.waitFor(() => expect(upstream).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(write ? 15 * 60_000 : 30_000);
    vi.useRealTimers();
    expect((await pending).status).toBe(502);
    expect(upstream.mock.calls[0]![1]!.signal!.aborted).toBe(true);
  });
  it("aborts upstream on browser disconnect", async () => {
    upstream.mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        }),
    );
    const abort = new AbortController();
    const pending = realFetch(`${origin}/api/document-sanitizer/session`, {
      headers: auth,
      signal: abort.signal,
    });
    const rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(upstream).toHaveBeenCalled());
    abort.abort();
    await rejected;
    await vi.waitFor(() => expect(upstream.mock.calls[0]![1]!.signal!.aborted).toBe(true));
  });
  it.each(["operator.read", "operator.write"])(
    "enforces paired %s and refuses fresh revoked requests",
    async (scope) => {
      await withOpenClawTestState(
        { scenario: "minimal", prepareProfileCatalog: true },
        async (state) => {
          const config = {
            gateway: {
              auth: { mode: "token" as const, token: TOKEN },
              controlUi: { allowedOrigins: [origin] },
            },
          };
          await state.writeConfig(config);
          setRuntimeConfigSnapshot(config);
          const identity = { deviceId: "sanitizer-browser", role: "operator", scopes: [scope] };
          const requested = await requestDevicePairing({
            ...identity,
            publicKey: "fixture-key",
            clientId: "openclaw-control-ui",
            clientMode: "webchat",
          });
          await approveDevicePairing(requested.request.requestId, { callerScopes: [scope] });
          const issued = await ensureDeviceToken({
            ...identity,
            issuer: {
              kind: "shared-gateway-auth",
              generation: resolveSharedGatewaySessionGeneration(
                { mode: "token", token: TOKEN, allowTailscale: false },
                [],
              )!,
            },
          });
          expect(issued).not.toBeNull();
          const headers = { Authorization: `Bearer ${issued!.token}` };
          const response = await get("/session", headers);
          expect(response.status).toBe(scope === "operator.write" ? 200 : 403);
          if (scope === "operator.read") {
            expect(upstream).not.toHaveBeenCalled();
          }
          await revokeDeviceToken({ deviceId: identity.deviceId, role: identity.role });
          expect((await get("/session", headers)).status).toBe(401);
        },
      );
    },
  );
  it("accepts bounded multipart and rejects invalid media types", async () => {
    upstream.mockResolvedValue(new Response(null, { status: 204 }));
    const multipart = new FormData();
    multipart.set("file", new File(["synthetic"], "fixture.txt"));
    multipart.set("options", JSON.stringify({ model: "local-approved", mode: "strict" }));
    const response = await realFetch(`${origin}/api/document-sanitizer/proxy/api/sanitize-file`, {
      method: "POST",
      headers: { ...auth, Origin: origin, "X-CSRF-Token": CSRF },
      body: multipart,
    });
    expect(response.status).toBe(204);
    expect((await post(undefined, { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await post("/proxy/api/sanitize-file")).status).toBe(415);
  });

  it("bounds a stalled upload body before upstream submission", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const pending = new Promise<void>((resolve) => {
      const request = httpRequest(`${origin}/api/document-sanitizer/proxy/api/sanitize-text`, {
        method: "POST",
        headers: {
          ...auth,
          Origin: origin,
          "Content-Type": "application/json",
          "Content-Length": "100",
          "X-CSRF-Token": CSRF,
        },
      });
      request.on("error", () => resolve());
      request.flushHeaders();
      request.write("{");
    });
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
    await vi.advanceTimersByTimeAsync(30_000);
    vi.useRealTimers();
    await pending;
    expect(upstream).not.toHaveBeenCalled();
  });
  it("rejects an oversized streamed download", async () => {
    upstream.mockResolvedValueOnce(new Response(new Uint8Array(64 * 1024 * 1024 + 1)));
    const response = await get(`/proxy/api/download/${JOB}/0`, auth);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "SANITIZER_TRANSPORT_FAILED" });
  });
  it("contains upstream stream cancellation failures", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024 + 1));
      },
      cancel() {
        throw new Error("synthetic cancel failure");
      },
    });
    upstream.mockResolvedValueOnce(new Response(body));
    const response = await get("/session", auth);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "SANITIZER_TRANSPORT_FAILED" });
  });

  it("keeps sanitizer admission disabled when Control UI is disabled", () => {
    expect(isSanitizerRequest("/api/document-sanitizer/session", false, "")).toBe(false);
    expect(isSanitizerRequest("/other", true, "/claw")).toBe(false);
  });
  it.each(["sanitize-text", "sanitize-directory", "review", "export-bundle"])(
    "forwards only the named POST operation %s",
    async (operation) => {
      upstream.mockResolvedValueOnce(new Response("{}", { status: 202 }));
      expect((await post(`/proxy/api/${operation}`)).status).toBe(202);
      expect(upstream.mock.calls[0]![0]).toBe(`http://127.0.0.1:8765/api/${operation}`);
      expect(upstream.mock.calls[0]![1]!.method).toBe("POST");
      expect(upstream.mock.calls[0]![1]!.redirect).toBe("manual");
    },
  );
  it.each(["models", `result/${JOB}`, `download/${JOB}/0`, `download/${JOB}/1`])(
    "forwards the named GET operation %s",
    async (operation) => {
      upstream.mockResolvedValueOnce(new Response("{}"));
      expect((await get(`/proxy/api/${operation}`, auth)).status).toBe(200);
      expect(upstream.mock.calls[0]![0]).toBe(`http://127.0.0.1:8765/api/${operation}`);
      expect(upstream.mock.calls[0]![1]!.method).toBe("GET");
      expect(upstream.mock.calls[0]![1]!.body).toBeUndefined();
    },
  );
  it.each(["PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"])(
    "rejects unsupported method %s",
    async (method) => {
      const response = await realFetch(`${origin}/api/document-sanitizer/session`, {
        method,
        headers: auth,
      });
      expect(response.status).toBe(405);
      expect(upstream).not.toHaveBeenCalled();
    },
  );
  it.each([
    "/unknown",
    "/proxy/api/unknown",
    `/proxy/api/download/${JOB}/2`,
    "/proxy/api/result/short",
  ])("refuses unregistered path %s", async (path) => {
    expect((await get(path, auth)).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});
