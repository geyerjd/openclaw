import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleDocumentSanitizerHttpRequest } from "./document-sanitizer-http.js";
import {
  sanitizerPostHeaders,
  sanitizerRoute,
  isSanitizerRequest,
  SANITIZER_UPLOAD_LIMIT,
} from "./document-sanitizer-policy.js";
import { forwardSanitizerRequest } from "./document-sanitizer-transport.js";
const mock = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("./http-auth-utils.js", () => ({ authorizeControlUiReadRequestOrReply: mock.auth }));
const csrf = "s".repeat(43);
const upstream = vi.fn();
const active: Array<{ req: IncomingMessage; res: ServerResponse }> = [];
const options = {
  auth: { mode: "token" as const, token: "synthetic-unit", allowTailscale: false },
};
function fixture(
  path = "/api/document-sanitizer/session",
  method = "GET",
  body: string | Buffer = "{}",
) {
  const req = new IncomingMessage(new Socket());
  req.url = path;
  req.method = method;
  req.headers = {
    host: "gateway.test",
    origin: "http://gateway.test",
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(body)),
    "x-csrf-token": csrf,
  };
  req.on("error", () => undefined);
  req.push(body);
  req.push(null);
  const res = new ServerResponse(req);
  active.push({ req, res });
  return { req, res, end: vi.spyOn(res, "end"), head: vi.spyOn(res, "writeHead") };
}
function json(end: ReturnType<typeof vi.spyOn>) {
  return JSON.parse(String(end.mock.calls.at(-1)?.[0]));
}
beforeEach(() => {
  active.length = 0;
  mock.auth
    .mockReset()
    .mockResolvedValue({ authMethod: "device-token", operatorScopes: ["operator.write"] });
  upstream
    .mockReset()
    .mockImplementation(async () => new Response(`<meta name="csrf-token" content="${csrf}">`));
  vi.stubGlobal("fetch", upstream);
});
afterEach(() => {
  for (const f of active) {
    f.res.emit("close");
    f.req.destroy();
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("sanitizer owner contracts", () => {
  it("declines non-sanitizer and absent paths without authentication", async () => {
    const f = fixture("/outside");
    expect(await handleDocumentSanitizerHttpRequest(f.req, f.res, options)).toBe(false);
    f.req.url = undefined;
    expect(sanitizerRoute(f.req)).toBeNull();
    expect(mock.auth).not.toHaveBeenCalled();
  });
  it.each(["?query=1", "#fragment", "%2f", "\\bad", ".."])(
    "rejects raw noncanonical marker %s with an exact error",
    async (suffix) => {
      const f = fixture(`/api/document-sanitizer/session${suffix}`);
      await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
      expect(f.res.statusCode).toBe(400);
      expect(json(f.end)).toEqual({ error: "INVALID_PATH" });
      expect(f.head).toHaveBeenCalledWith(400, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
    },
  );
  it("does not write after response destruction or completion", async () => {
    for (const state of ["destroyed", "writableEnded"]) {
      const f = fixture("/api/document-sanitizer/session?bad");
      Object.defineProperty(f.res, state, { value: true });
      await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
      expect(f.end).not.toHaveBeenCalled();
    }
  });
  it.each([undefined, "https://elsewhere.test"])("requires POST origin %s", async (origin) => {
    const f = fixture("/api/document-sanitizer/proxy/api/sanitize-text", "POST");
    f.req.headers.origin = origin;
    await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
    expect(f.res.statusCode).toBe(403);
    expect(json(f.end)).toEqual({ error: "ORIGIN_REQUIRED" });
    expect(upstream).not.toHaveBeenCalled();
  });
  it.each(["http://gateway.test", "https://gateway.test"])(
    "accepts the exact same-host origin %s",
    async (origin) => {
      const f = fixture("/api/document-sanitizer/proxy/api/sanitize-text", "POST");
      f.req.headers.origin = origin;
      upstream.mockResolvedValueOnce(new Response("{}", { status: 202 }));
      await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
      expect(f.res.statusCode).toBe(202);
    },
  );
  it.each([undefined, "", "00", "x1", "1x", "-1", "1.2", String(SANITIZER_UPLOAD_LIMIT + 1)])(
    "refuses length %s",
    (length) => {
      const f = fixture();
      f.req.headers["content-length"] = length;
      expect(() => sanitizerPostHeaders(f.req, "/api/sanitize-text")).toThrow(
        "INVALID_CONTENT_LENGTH",
      );
    },
  );
  it("accepts the precise framing limit and rejects chunked framing", () => {
    const f = fixture();
    f.req.headers["content-length"] = String(SANITIZER_UPLOAD_LIMIT);
    expect(sanitizerPostHeaders(f.req, "/api/sanitize-text")).toMatchObject({
      "x-csrf-token": csrf,
    });
    f.req.headers["transfer-encoding"] = "chunked";
    expect(() => sanitizerPostHeaders(f.req, "/api/sanitize-text")).toThrow(
      "INVALID_CONTENT_LENGTH",
    );
  });
  it.each([undefined, "", "text/plain", "xapplication/json", "application/jsonx"])(
    "refuses content type %s",
    (type) => {
      const f = fixture();
      f.req.headers["content-type"] = type;
      expect(() => sanitizerPostHeaders(f.req, "/api/sanitize-text")).toThrow(
        "UNSUPPORTED_CONTENT_TYPE",
      );
    },
  );
  it.each([undefined, "", "!".repeat(43), "s".repeat(31), "s".repeat(129), `!${csrf}`, `${csrf}!`])(
    "refuses malformed CSRF %s",
    (token) => {
      const f = fixture();
      f.req.headers["x-csrf-token"] = token;
      expect(() => sanitizerPostHeaders(f.req, "/api/sanitize-text")).toThrow("CSRF_REQUIRED");
    },
  );
  it("normalizes session MIME and whitespace without omitting the token", async () => {
    upstream.mockResolvedValueOnce(
      new Response(`<meta   name="csrf-token"   content="${csrf}">`, {
        headers: { "content-type": "text/html" },
      }),
    );
    const f = fixture();
    await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
    expect(json(f.end)).toEqual({ csrfToken: csrf });
    expect(f.res.getHeader("content-type")).toBe("application/json");
    expect(f.res.getHeader("cache-control")).toBe("no-store");
    expect(f.res.getHeader("x-content-type-options")).toBe("nosniff");
  });
  it.each([300, 399])("refuses redirect status %s", async (status) => {
    upstream.mockResolvedValueOnce(new Response(null, { status }));
    const f = fixture("/api/document-sanitizer/proxy/api/models");
    await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
    expect(json(f.end)).toEqual({ error: "UPSTREAM_REDIRECT_REFUSED" });
    expect(f.res.statusCode).toBe(502);
  });
  it("releases timers and close listeners after completion", async () => {
    vi.useFakeTimers();
    upstream.mockResolvedValueOnce(new Response("{}"));
    const f = fixture("/api/document-sanitizer/proxy/api/sanitize-text", "POST");
    await forwardSanitizerRequest(
      f.req,
      f.res,
      { path: "/api/sanitize-text", write: true, session: false },
      {},
    );
    expect(f.res.listenerCount("close")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(upstream.mock.calls[0]![1].signal.aborted).toBe(false);
  });
  it("bounds request bytes even for an internal non-HTTP stream", async () => {
    const f = fixture(
      "/api/document-sanitizer/proxy/api/sanitize-text",
      "POST",
      "x".repeat(SANITIZER_UPLOAD_LIMIT + 1),
    );
    await expect(
      forwardSanitizerRequest(
        f.req,
        f.res,
        { path: "/api/sanitize-text", write: true, session: false },
        {},
      ),
    ).rejects.toThrow("REQUEST_LIMIT");
    expect(upstream).not.toHaveBeenCalled();
  });
  it("requires write scope and passes the explicit no-query auth contract", async () => {
    mock.auth.mockResolvedValueOnce({
      authMethod: "device-token",
      operatorScopes: ["operator.read"],
    });
    const f = fixture();
    expect(await handleDocumentSanitizerHttpRequest(f.req, f.res, options)).toBe(true);
    expect(json(f.end)).toEqual({ error: "WRITE_SCOPE_REQUIRED" });
    expect(f.res.statusCode).toBe(403);
    expect(mock.auth).toHaveBeenCalledWith({
      ...options,
      req: f.req,
      res: f.res,
      allowQueryToken: false,
    });
    expect(upstream).not.toHaveBeenCalled();
  });
  it("retains an auth owner's completed rejection", async () => {
    const f = fixture();
    mock.auth.mockImplementationOnce(async () => {
      f.res.writeHead(401);
      f.res.end("unauthorized");
      return null;
    });
    expect(await handleDocumentSanitizerHttpRequest(f.req, f.res, options)).toBe(true);
    expect(f.end).toHaveBeenCalledTimes(1);
    expect(f.res.statusCode).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });
  it("preserves the auth owner's supported silent rejection", async () => {
    // The separate real-owner regression proves this supported silent-rejection contract.
    mock.auth.mockResolvedValueOnce(null);
    const f = fixture();
    f.req.headers.authorization = "Bearer wrong-synthetic-token";
    expect(
      await handleDocumentSanitizerHttpRequest(f.req, f.res, {
        ...options,
        cfg: { gateway: { auth: { mode: "token", token: "synthetic-unit" } } },
        replyOnFailure: false,
      }),
    ).toBe(true);
    expect(f.res.writableEnded).toBe(false);
    expect(f.end).not.toHaveBeenCalled();
    expect(f.head).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
  });
  it("rejects method mismatch before auth or IO", async () => {
    const f = fixture(undefined, "POST");
    expect(await handleDocumentSanitizerHttpRequest(f.req, f.res, options)).toBe(true);
    expect(f.res.statusCode).toBe(405);
    expect(json(f.end)).toEqual({ error: "METHOD_NOT_ALLOWED" });
    expect(mock.auth).not.toHaveBeenCalled();
  });
  it("distinguishes GET without Origin from a foreign GET Origin", async () => {
    const f = fixture();
    delete f.req.headers.origin;
    await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
    expect(json(f.end)).toEqual({ csrfToken: csrf });
    const foreign = fixture();
    foreign.req.headers.origin = "http://foreign.test";
    await handleDocumentSanitizerHttpRequest(foreign.req, foreign.res, options);
    expect(json(foreign.end)).toEqual({ error: "ORIGIN_REQUIRED" });
  });
  it("matches only registered exact operation paths", () => {
    for (const operation of [
      "sanitize-text",
      "sanitize-file",
      "sanitize-directory",
      "review",
      "export-bundle",
    ]) {
      expect(sanitizerRoute(fixture(`/api/document-sanitizer/proxy/api/${operation}`).req)).toEqual(
        { path: `/api/${operation}`, write: true, session: false },
      );
    }
    for (const path of [
      "/api/document-sanitizer/xxxxx/api/models",
      "/api/document-sanitizer/proxy/xx/api/sanitize-text",
      "/api/document-sanitizer/proxy/api/sanitize-text/extra",
    ]) {
      expect(() => sanitizerRoute(fixture(path).req)).toThrow("NOT_FOUND");
    }
    expect(sanitizerRoute(fixture("/claw/api/document-sanitizer/session").req, "/claw")).toEqual({
      path: "/",
      write: false,
      session: true,
    });
  });
  it("accepts only the exact multipart header grammar", () => {
    for (const boundary of ["s", "s".repeat(70)]) {
      const f = fixture();
      f.req.headers["content-type"] = `multipart/form-data; boundary=${boundary}`;
      expect(sanitizerPostHeaders(f.req, "/api/sanitize-file")["content-type"]).toBe(
        f.req.headers["content-type"],
      );
    }
    for (const type of [
      "xmultipart/form-data; boundary=safe",
      "multipart/form-data; boundary=safe; charset=UTF-8",
      "multipart/form-data; boundary=",
      `multipart/form-data; boundary=${"s".repeat(71)}`,
    ]) {
      const f = fixture();
      f.req.headers["content-type"] = type;
      expect(() => sanitizerPostHeaders(f.req, "/api/sanitize-file")).toThrow(
        "UNSUPPORTED_CONTENT_TYPE",
      );
    }
  });
  it.each([200, 299, 400, 500])(
    "preserves non-redirect status %s and success headers",
    async (status) => {
      upstream.mockResolvedValueOnce(
        new Response('{"value":"synthetic"}', {
          status,
          headers: {
            "Content-Type": "application/json",
            "Content-Disposition": 'attachment; filename="safe.json"',
          },
        }),
      );
      const f = fixture("/api/document-sanitizer/proxy/api/models");
      await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
      expect(f.res.statusCode).toBe(status);
      expect(json(f.end)).toEqual({ value: "synthetic" });
      expect(f.res.getHeader("content-disposition")).toBe('attachment; filename="safe.json"');
      expect(f.res.getHeader("cache-control")).toBe("no-store");
      expect(f.res.getHeader("x-content-type-options")).toBe("nosniff");
    },
  );
  it("handles exact session response limit and a normal large binary body", async () => {
    const prefix = `<meta name="csrf-token" content="${csrf}">`;
    upstream.mockResolvedValueOnce(new Response(prefix + " ".repeat(1024 * 1024 - prefix.length)));
    const f = fixture();
    await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
    expect(json(f.end)).toEqual({ csrfToken: csrf });
    const bytes = new Uint8Array(65536).fill(255);
    upstream.mockResolvedValueOnce(new Response(bytes));
    const binary = fixture("/api/document-sanitizer/proxy/api/models");
    await handleDocumentSanitizerHttpRequest(binary.req, binary.res, options);
    expect(binary.end).toHaveBeenCalledWith(Buffer.from(bytes));
  });
  it("preserves the full request byte limit", async () => {
    upstream.mockResolvedValueOnce(new Response("{}"));
    const f = fixture(undefined, "POST", "x".repeat(SANITIZER_UPLOAD_LIMIT));
    await forwardSanitizerRequest(
      f.req,
      f.res,
      { path: "/api/sanitize-text", write: true, session: false },
      {},
    );
    expect(upstream.mock.calls[0]![1].body.byteLength).toBe(SANITIZER_UPLOAD_LIMIT);
  });
  it.each([false, true])(
    "enforces exact upstream deadline write=%s without hanging",
    async (write) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      upstream.mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener("abort", () => reject(new Error("aborted")), {
              once: true,
            });
          }),
      );
      const f = fixture(undefined, write ? "POST" : "GET");
      const pending = forwardSanitizerRequest(
        f.req,
        f.res,
        { path: "/api/models", session: false, write },
        {},
      ).catch((error) => error);
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      expect(upstream).toHaveBeenCalledTimes(1);
      const signal = upstream.mock.calls[0]![1].signal;
      await vi.advanceTimersByTimeAsync((write ? 15 * 60_000 : 30_000) - 1);
      expect(signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(signal.aborted).toBe(true);
      expect(await pending).toBeInstanceOf(Error);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it("enforces the body deadline without waiting on a broken implementation", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const req = new IncomingMessage(new Socket());
    req.on("error", () => undefined);
    const res = new ServerResponse(req);
    active.push({ req, res });
    const pending = forwardSanitizerRequest(
      req,
      res,
      { path: "/api/sanitize-text", session: false, write: true },
      {},
    ).catch((error) => error);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(req.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(req.destroyed).toBe(true);
    expect(await pending).toBeInstanceOf(Error);
    expect(upstream).not.toHaveBeenCalled();
  });
  it("aborts on disconnect and makes no fetch call when disconnected before submission", async () => {
    const early = fixture(undefined, "POST");
    const rejected = forwardSanitizerRequest(
      early.req,
      early.res,
      { path: "/api/sanitize-text", session: false, write: true },
      {},
    ).catch((error) => error);
    early.res.emit("close");
    expect(await rejected).toBeInstanceOf(Error);
    expect(upstream).not.toHaveBeenCalled();
    upstream.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        }),
    );
    const f = fixture();
    const pending = forwardSanitizerRequest(
      f.req,
      f.res,
      { path: "/api/models", session: false, write: false },
      {},
    ).catch((error) => error);
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    const signal = upstream.mock.calls[0]![1].signal;
    f.res.emit("close");
    expect(signal.aborted).toBe(true);
    expect(await pending).toBeInstanceOf(Error);
  });
  it.each([200, 500])("contains an invalid upstream session at status %s", async (status) => {
    upstream.mockResolvedValueOnce(new Response("no token", { status }));
    const f = fixture();
    await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
    expect(f.res.statusCode).toBe(503);
    expect(json(f.end)).toEqual({ error: "INVALID_UPSTREAM_SESSION" });
  });
  it("contains response overflow and cancel failures", async () => {
    upstream.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(1024 * 1024 + 1));
          },
          cancel() {
            throw new Error("synthetic cleanup");
          },
        }),
      ),
    );
    const f = fixture();
    await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
    expect(f.res.statusCode).toBe(502);
    expect(json(f.end)).toEqual({ error: "SANITIZER_TRANSPORT_FAILED" });
  });
  it("preserves an empty upstream response", async () => {
    upstream.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const f = fixture("/api/document-sanitizer/proxy/api/models");
    await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
    expect(f.res.statusCode).toBe(204);
    expect(f.end).toHaveBeenCalledWith(Buffer.alloc(0));
  });
  it("forwards multipart bytes without changing file data or framing", async () => {
    const bytes = Buffer.concat([
      Buffer.from(
        '--safe\r\nContent-Disposition: form-data; name="options"\r\n\r\n{"model":"local-approved","mode":"strict"}\r\n--safe\r\nContent-Disposition: form-data; name="file"; filename="fixture.bin"\r\nContent-Type: application/octet-stream\r\n\r\n',
      ),
      Buffer.from([0, 255, 13, 10, 127]),
      Buffer.from("\r\n--safe--\r\n"),
    ]);
    const f = fixture("/api/document-sanitizer/proxy/api/sanitize-file", "POST", bytes);
    f.req.headers["content-type"] = "multipart/form-data; boundary=safe";
    upstream.mockResolvedValueOnce(new Response("{}", { status: 201 }));
    await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
    expect(f.res.statusCode).toBe(201);
    expect(Buffer.from(upstream.mock.calls[0]![1].body)).toEqual(bytes);
  });
  it("pins numeric loopback, request method, redirect policy and the independent size contract", async () => {
    expect(SANITIZER_UPLOAD_LIMIT).toBe(25 * 1024 * 1024 + 65536);
    for (const write of [false, true]) {
      const f = fixture(
        write
          ? "/api/document-sanitizer/proxy/api/sanitize-text"
          : "/api/document-sanitizer/proxy/api/models",
        write ? "POST" : "GET",
      );
      upstream.mockResolvedValueOnce(new Response("{}"));
      await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
      const [url, init] = upstream.mock.calls.at(-1)!;
      expect(url).toBe(`http://127.0.0.1:8765/api/${write ? "sanitize-text" : "models"}`);
      expect(init.method).toBe(write ? "POST" : "GET");
      expect(init.redirect).toBe("manual");
      expect(init.headers).toEqual(
        write
          ? {
              "content-type": "application/json",
              "x-csrf-token": csrf,
              origin: "http://127.0.0.1:8765",
            }
          : {},
      );
    }
  });
  it("covers the exact dispatcher admission predicate", () => {
    for (const base of ["", "/claw"]) {
      for (const route of [
        "/api/document-sanitizer/session",
        `${base}/api/document-sanitizer/proxy/api/models`,
      ]) {
        expect(isSanitizerRequest(route, true, base)).toBe(true);
        expect(isSanitizerRequest(route, false, base)).toBe(false);
      }
      expect(isSanitizerRequest("/other", true, base)).toBe(false);
    }
    expect(isSanitizerRequest("/api/document-sanitizer/session", true, "/claw")).toBe(true);
    expect(isSanitizerRequest("/claw/api/document-sanitizer/session", true, "/claw")).toBe(true);
  });
  it("covers global and base-prefixed read route contracts with full job-id grammar", () => {
    expect(sanitizerRoute(fixture().req, "/claw")).toEqual({
      path: "/",
      session: true,
      write: false,
    });
    for (const id of ["A".repeat(32), "_".repeat(128), "-".repeat(43), "0".repeat(43)]) {
      for (const path of [`/api/result/${id}`, `/api/download/${id}/0`, `/api/download/${id}/1`]) {
        expect(sanitizerRoute(fixture(`/api/document-sanitizer/proxy${path}`).req)).toEqual({
          path,
          write: false,
          session: false,
        });
      }
    }
    for (const id of ["x".repeat(31), "x".repeat(129), "!".repeat(43)]) {
      expect(() =>
        sanitizerRoute(fixture(`/api/document-sanitizer/proxy/api/result/${id}`).req),
      ).toThrow("NOT_FOUND");
    }
  });
  it("does not interchange JSON and multipart operation contracts or coerce CSRF arrays", () => {
    const f = fixture();
    expect(() => sanitizerPostHeaders(f.req, "/api/sanitize-file")).toThrow(
      "UNSUPPORTED_CONTENT_TYPE",
    );
    f.req.headers["content-type"] = "multipart/form-data; boundary=safe";
    expect(() => sanitizerPostHeaders(f.req, "/api/sanitize-text")).toThrow(
      "UNSUPPORTED_CONTENT_TYPE",
    );
    f.req.headers["content-type"] = "application/json";
    f.req.headers["x-csrf-token"] = [csrf];
    expect(() => sanitizerPostHeaders(f.req, "/api/sanitize-text")).toThrow("CSRF_REQUIRED");
  });
  it("cancels an overflowing upstream reader and preserves non-JSON MIME", async () => {
    const cancel = vi.fn();
    upstream.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(1024 * 1024 + 1));
          },
          cancel,
        }),
      ),
    );
    const f = fixture();
    await handleDocumentSanitizerHttpRequest(f.req, f.res, options);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(f.res.statusCode).toBe(502);
    const bytes = new Uint8Array([0, 255]);
    upstream.mockResolvedValueOnce(
      new Response(bytes, { headers: { "Content-Type": "application/pdf" } }),
    );
    const binary = fixture("/api/document-sanitizer/proxy/api/models");
    await handleDocumentSanitizerHttpRequest(binary.req, binary.res, options);
    expect(binary.res.getHeader("content-type")).toBe("application/pdf");
    expect(binary.end).toHaveBeenCalledWith(Buffer.from(bytes));
  });
  it.each(["destroyed", "writableEnded"])(
    "does not submit after response is already %s",
    async (state) => {
      const f = fixture();
      Object.defineProperty(f.res, state, { value: true });
      await forwardSanitizerRequest(
        f.req,
        f.res,
        { path: "/api/models", session: false, write: false },
        {},
      );
      expect(upstream).not.toHaveBeenCalled();
    },
  );
});
