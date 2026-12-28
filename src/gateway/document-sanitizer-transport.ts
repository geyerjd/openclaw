import { Buffer } from "node:buffer";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  SANITIZER_UPLOAD_LIMIT,
  SANITIZER_UPSTREAM,
  SanitizerHttpError,
} from "./document-sanitizer-policy.js";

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
    if (size > SANITIZER_UPLOAD_LIMIT) {
      throw new Error("REQUEST_LIMIT");
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

function sessionResponse(response: Response, bytes: Buffer): Buffer {
  const csrfToken = bytes
    .toString("utf8")
    .match(/<meta\s+name="csrf-token"\s+content="([A-Za-z0-9_-]{32,128})"/)?.[1];
  if (!response.ok || !csrfToken) {
    throw new SanitizerHttpError(503, "INVALID_UPSTREAM_SESSION");
  }
  return Buffer.from(JSON.stringify({ csrfToken }));
}
function forwardResponse(res: ServerResponse, response: Response, bytes: Buffer, session: boolean) {
  if (response.status >= 300 && response.status < 400) {
    throw new SanitizerHttpError(502, "UPSTREAM_REDIRECT_REFUSED");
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
  if (session) {
    res.setHeader("Content-Type", "application/json");
  }
  res.end(bytes);
}
function upstreamInit(
  write: boolean,
  body: Buffer | undefined,
  headers: Record<string, string>,
  signal: AbortSignal,
): RequestInit {
  return {
    method: write ? "POST" : "GET",
    headers,
    body: body ? new Uint8Array(body) : undefined,
    signal,
    redirect: "manual",
  };
}
async function fetchResult(
  req: IncomingMessage,
  res: ServerResponse,
  route: { path: string; session: boolean; write: boolean },
  headers: Record<string, string>,
  abort: AbortController,
  reset: (ms: number) => void,
) {
  const body = route.write ? await requestBody(req) : undefined;
  reset(route.write ? 15 * 60_000 : 30_000);
  abort.signal.throwIfAborted();
  const response = await fetch(
    `${SANITIZER_UPSTREAM}${route.path}`,
    upstreamInit(route.write, body, headers, abort.signal),
  );
  const bytes = await boundedResponse(response, route.session ? 1024 * 1024 : 64 * 1024 * 1024);
  forwardResponse(
    res,
    response,
    route.session ? sessionResponse(response, bytes) : bytes,
    route.session,
  );
}
export async function forwardSanitizerRequest(
  req: IncomingMessage,
  res: ServerResponse,
  route: { path: string; session: boolean; write: boolean },
  headers: Record<string, string>,
) {
  const abort = new AbortController();
  let timer = setTimeout(() => {
    abort.abort();
    req.destroy();
  }, 30_000);
  const reset = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), ms);
  };
  const disconnected = () => {
    if (!res.writableFinished) {
      abort.abort();
    }
  };
  res.on("close", disconnected);
  try {
    await fetchResult(req, res, route, headers, abort, reset);
  } finally {
    clearTimeout(timer);
    res.off("close", disconnected);
  }
}
