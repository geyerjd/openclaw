import type { IncomingMessage } from "node:http";
export const SANITIZER_UPSTREAM = "http://127.0.0.1:8765";
export const SANITIZER_UPLOAD_LIMIT = 25 * 1024 * 1024 + 65536;
const ROOT = "/api/document-sanitizer";
const JOB = "[A-Za-z0-9_-]{32,128}";
const READ_PATH = new RegExp(`^/api/(?:models|result/${JOB}|download/${JOB}/[01])$`);
const WRITE_PATH =
  /^\/api\/(?:sanitize-text|sanitize-file|sanitize-directory|review|export-bundle)$/;
export class SanitizerHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
function requestPath(requestUrl: string, base?: string) {
  if (base && requestUrl.startsWith(`${base}${ROOT}`)) {
    return requestUrl.slice(base.length);
  }
  return requestUrl;
}
function validatePath(raw: string) {
  for (const value of ["?", "#", "%", "\\", ".."]) {
    if (raw.includes(value)) {
      throw new SanitizerHttpError(400, "INVALID_PATH");
    }
  }
}
export function sanitizerRoute(req: IncomingMessage, base?: string) {
  if (req.url === undefined) {
    return null;
  }
  const raw = requestPath(req.url, base);
  if (!raw.startsWith(ROOT)) {
    return null;
  }
  validatePath(raw);
  if (raw === `${ROOT}/session`) {
    return { path: "/", session: true, write: false };
  }
  return proxyRoute(raw);
}
function proxyRoute(raw: string) {
  const path = raw.slice(`${ROOT}/proxy`.length);
  if (!raw.startsWith(`${ROOT}/proxy/`)) {
    throw new SanitizerHttpError(404, "NOT_FOUND");
  }
  if (READ_PATH.test(path)) {
    return { path, session: false, write: false };
  }
  if (WRITE_PATH.test(path)) {
    return { path, session: false, write: true };
  }
  throw new SanitizerHttpError(404, "NOT_FOUND");
}
export function validateSanitizerOrigin(req: IncomingMessage, write: boolean) {
  if (!write && !req.headers.origin) {
    return;
  }
  const origins = [`http://${req.headers.host}`, `https://${req.headers.host}`];
  if (!origins.some((origin) => origin === req.headers.origin)) {
    throw new SanitizerHttpError(403, "ORIGIN_REQUIRED");
  }
}
function validateLength(req: IncomingMessage) {
  const length = String(req.headers["content-length"]);
  if (req.headers["transfer-encoding"]) {
    throw new SanitizerHttpError(413, "INVALID_CONTENT_LENGTH");
  }
  if (!/^(0|[1-9][0-9]*)$/.test(length)) {
    throw new SanitizerHttpError(413, "INVALID_CONTENT_LENGTH");
  }
  if (Number(length) > SANITIZER_UPLOAD_LIMIT) {
    throw new SanitizerHttpError(413, "INVALID_CONTENT_LENGTH");
  }
}
function validateType(type: string, path: string) {
  if (path !== "/api/sanitize-file" && type === "application/json") {
    return;
  }
  if (
    path === "/api/sanitize-file" &&
    /^multipart\/form-data; boundary=[A-Za-z0-9'()+_,./:=?-]{1,70}$/.test(type)
  ) {
    return;
  }
  throw new SanitizerHttpError(415, "UNSUPPORTED_CONTENT_TYPE");
}
export function sanitizerPostHeaders(req: IncomingMessage, path: string) {
  validateLength(req);
  const type = String(req.headers["content-type"]);
  validateType(type, path);
  const csrf = req.headers["x-csrf-token"];
  if (typeof csrf !== "string" || !/^[A-Za-z0-9_-]{32,128}$/.test(csrf)) {
    throw new SanitizerHttpError(403, "CSRF_REQUIRED");
  }
  return { "content-type": type, "x-csrf-token": csrf, origin: SANITIZER_UPSTREAM };
}

export function isSanitizerRequest(path: string, enabled: boolean, base: string) {
  if (!enabled) {
    return false;
  }
  return path.startsWith(ROOT) || path.startsWith(`${base}${ROOT}`);
}
