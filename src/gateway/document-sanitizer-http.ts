import { Buffer } from "node:buffer";
import type { IncomingMessage, ServerResponse } from "node:http";
import { operatorScopeSatisfied } from "../shared/operator-scope-compat.js";
import { authorizeControlUiReadRequestOrReply } from "./http-auth-utils.js";

const ROOT = "/api/document-sanitizer";
const UPSTREAM = "http://127.0.0.1:8765";
const UPLOAD_LIMIT = 25 * 1024 * 1024 + 65536;
const RESPONSE_LIMIT = 64 * 1024 * 1024;
const JOB = "[A-Za-z0-9_-]{32,128}";
const READ_PATH = new RegExp(`^/api/(?:models|result/${JOB}|download/${JOB}/[01])$`);
const WRITE_PATH =
  /^\/api\/(?:sanitize-text|sanitize-file|sanitize-directory|review|export-bundle)$/;
type AuthOptions = Omit<Parameters<typeof authorizeControlUiReadRequestOrReply>[0], "req" | "res">;

function reply(res: ServerResponse, status: number, error: string) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify({ error }));
}

async function boundedResponse(response: Response, limit: number): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) {
    return Buffer.alloc(0);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return Buffer.concat(chunks);
      }
      size += value.byteLength;
      if (size > limit) {
        throw new Error("RESPONSE_LIMIT");
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function requestBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > UPLOAD_LIMIT) {
      throw new Error("REQUEST_LIMIT");
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

function allowedOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  return origin === `http://${req.headers.host}` || origin === `https://${req.headers.host}`;
}

export async function handleDocumentSanitizerHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  opts: AuthOptions & { basePath?: string },
): Promise<boolean> {
  const requestUrl = req.url ?? "";
  const base = opts.basePath ?? "";
  const raw =
    base && requestUrl.startsWith(`${base}${ROOT}`) ? requestUrl.slice(base.length) : requestUrl;
  if (!raw.startsWith(ROOT)) {
    return false;
  }
  const url = new URL(raw, "http://localhost");
  if (url.search || raw.includes("%") || raw.includes("\\") || raw.includes("..")) {
    reply(res, 400, "INVALID_PATH");
    return true;
  }
  const session = url.pathname === `${ROOT}/session`;
  const path = url.pathname.slice(`${ROOT}/proxy`.length);
  const read = session || (url.pathname.startsWith(`${ROOT}/proxy/`) && READ_PATH.test(path));
  const write = url.pathname.startsWith(`${ROOT}/proxy/`) && WRITE_PATH.test(path);
  if (!read && !write) {
    reply(res, 404, "NOT_FOUND");
    return true;
  }
  if (req.method !== (read ? "GET" : "POST")) {
    reply(res, 405, "METHOD_NOT_ALLOWED");
    return true;
  }
  const auth = await authorizeControlUiReadRequestOrReply({
    ...opts,
    req,
    res,
    allowQueryToken: false,
  });
  if (!auth) {
    return true;
  }
  if (!operatorScopeSatisfied("operator.write", auth.operatorScopes)) {
    reply(res, 403, "WRITE_SCOPE_REQUIRED");
    return true;
  }
  if ((write || req.headers.origin) && !allowedOrigin(req)) {
    reply(res, 403, "ORIGIN_REQUIRED");
    return true;
  }
  const headers: Record<string, string> = {};
  if (write) {
    const length = req.headers["content-length"];
    const type = req.headers["content-type"] ?? "";
    if (
      req.headers["transfer-encoding"] ||
      !length ||
      !/^(0|[1-9][0-9]*)$/.test(length) ||
      Number(length) > UPLOAD_LIMIT
    ) {
      reply(res, 413, "INVALID_CONTENT_LENGTH");
      return true;
    }
    if (
      !(
        type === "application/json" ||
        (path === "/api/sanitize-file" &&
          /^multipart\/form-data; boundary=[A-Za-z0-9'()+_,./:=? -]{1,200}$/.test(type))
      )
    ) {
      reply(res, 415, "UNSUPPORTED_CONTENT_TYPE");
      return true;
    }
    const csrf = req.headers["x-csrf-token"];
    if (typeof csrf !== "string" || !/^[A-Za-z0-9_-]{32,128}$/.test(csrf)) {
      reply(res, 403, "CSRF_REQUIRED");
      return true;
    }
    headers["content-type"] = type;
    headers["x-csrf-token"] = csrf;
    headers.origin = UPSTREAM;
  }
  const abort = new AbortController();
  let timer = setTimeout(() => {
    abort.abort();
    req.destroy();
  }, 30_000);
  const disconnected = () => {
    if (!res.writableFinished) {
      abort.abort();
    }
  };
  res.on("close", disconnected);
  try {
    const body = write ? await requestBody(req) : undefined;
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), write ? 15 * 60_000 : 30_000);
    abort.signal.throwIfAborted();
    const response = await fetch(`${UPSTREAM}${session ? "/" : path}`, {
      method: read ? "GET" : "POST",
      headers,
      body: body ? new Uint8Array(body) : undefined,
      signal: abort.signal,
      redirect: "manual",
    });
    const bytes = await boundedResponse(response, session ? 1024 * 1024 : RESPONSE_LIMIT);
    if (session) {
      const csrfToken = bytes
        .toString("utf8")
        .match(/<meta\s+name="csrf-token"\s+content="([A-Za-z0-9_-]{32,128})"/)?.[1];
      if (!response.ok || !csrfToken) {
        reply(res, 503, "INVALID_UPSTREAM_SESSION");
      } else {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ csrfToken }));
      }
      return true;
    }
    if (response.status >= 300 && response.status < 400) {
      reply(res, 502, "UPSTREAM_REDIRECT_REFUSED");
      return true;
    }
    res.statusCode = response.status;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    for (const name of ["content-type", "content-disposition"]) {
      const value = response.headers.get(name);
      if (value) {
        res.setHeader(name, value);
      }
    }
    res.end(bytes);
  } catch {
    if (!res.destroyed && !res.writableEnded) {
      reply(res, 502, "SANITIZER_TRANSPORT_FAILED");
    }
  } finally {
    clearTimeout(timer);
    res.off("close", disconnected);
  }
  return true;
}
