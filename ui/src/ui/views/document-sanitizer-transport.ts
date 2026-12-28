// The custom UI is an explicitly configured, independently built Control UI root.
// Use the same bearer-header transport as its bootstrap owner, never URL credentials.
export function escapeSanitizerHtml(value: unknown): string {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character]!,
  );
}

function sanitizerResourceUrl(basePath: string, path: string): URL {
  if (
    !/^\/api\/document-sanitizer\/(?:session|proxy\/api\/[A-Za-z0-9_/-]+)$/.test(path) ||
    path.includes("..")
  ) {
    throw new Error("INVALID_PATH");
  }
  const url = new URL(`${normalizedBase(basePath)}${path}`, window.location.origin);
  if (url.origin !== window.location.origin) {
    throw new Error("REQUEST_FORBIDDEN");
  }
  return url;
}
function normalizedBase(basePath: string): string {
  return basePath && basePath !== "/" ? basePath.replace(/\/$/, "") : "";
}
export function fetchSanitizerResource(
  basePath: string,
  token: string | null,
  path: string,
  init: RequestInit = {},
) {
  const url = sanitizerResourceUrl(basePath, path);
  if (!token) {
    throw new Error("REQUEST_FORBIDDEN");
  }
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return fetch(url.toString(), {
    ...init,
    headers,
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
  });
}

function committedReceipt(payload: Record<string, unknown>) {
  const receipt = payload.receipt as Record<string, unknown> | undefined;
  if (
    payload.status !== "complete" ||
    receipt?.commit_marker !== true ||
    receipt.authorization !== "NOT_ASSESSED"
  ) {
    return null;
  }
  return receipt;
}
function verifiedResult(payload: Record<string, unknown>, receipt: Record<string, unknown>) {
  return (
    receipt.status === "VERIFIED" &&
    receipt.verification_passed === true &&
    payload.verification === "Passed"
  );
}
function partialResult(payload: Record<string, unknown>, receipt: Record<string, unknown>) {
  return (
    receipt.mode === "partial" &&
    receipt.status === "PARTIAL" &&
    receipt.partial_success === true &&
    payload.verification === "Partial"
  );
}
export function sanitizerResultReady(payload: Record<string, unknown>): boolean {
  const receipt = committedReceipt(payload);
  if (!receipt) {
    return false;
  }
  return verifiedResult(payload, receipt) || partialResult(payload, receipt);
}
type ArtifactKey = "document" | "removal_and_verification";
function expectedArtifact(jobId: string | null, key: ArtifactKey) {
  if (!jobId || !/^[A-Za-z0-9_-]{32,128}$/.test(jobId)) {
    return null;
  }
  return `/api/download/${jobId}/${key === "document" ? 0 : 1}`;
}
function matchingArtifact(payload: Record<string, unknown>, key: ArtifactKey, expected: string) {
  const downloads = payload.downloads as Record<string, unknown> | undefined;
  return downloads?.[key] === expected ? `/api/document-sanitizer/proxy${expected}` : null;
}
export function sanitizerDownloadPath(
  payload: Record<string, unknown> | null,
  jobId: string | null,
  key: ArtifactKey,
): string | null {
  if (!payload) {
    return null;
  }
  if (!sanitizerResultReady(payload)) {
    return null;
  }
  const expected = expectedArtifact(jobId, key);
  return expected ? matchingArtifact(payload, key, expected) : null;
}
export function jsonSanitizerSubmission(
  endpoint: string,
  data: Record<string, unknown>,
  csrf: string,
) {
  return {
    path: `/api/document-sanitizer/proxy/api/${endpoint}`,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify(data),
    },
  };
}
export function fileSanitizerSubmission(
  file: File | undefined,
  options: Record<string, unknown>,
  csrf: string,
) {
  if (!file) {
    throw new Error("INVALID_SOURCE");
  }
  if (file.size > 25 * 1024 * 1024) {
    throw new Error("INVALID_SOURCE");
  }
  const body = new FormData();
  body.append("options", JSON.stringify(options));
  body.append("file", file, file.name);
  return {
    path: "/api/document-sanitizer/proxy/api/sanitize-file",
    init: { method: "POST", headers: { "X-CSRF-Token": csrf }, body },
  };
}
export function artifactFilename(response: Response, key: ArtifactKey) {
  const disposition = response.headers.get("content-disposition") ?? "";
  const filename = disposition.match(/filename="([^"\\/]+)"/)?.[1];
  if (!filename) {
    return key === "document" ? "sanitized-document" : "removal-and-verification.json";
  }
  return filename
    .split("")
    .filter((character) => character.charCodeAt(0) >= 32)
    .join("");
}
export function safeSanitizerText(value: unknown, fallback = "") {
  return escapeSanitizerHtml(value ?? fallback);
}

export const SANITIZER_PREVIEW_BYTES = 64 * 1024;
function previewChunk(decoder: TextDecoder, chunk: Uint8Array, remaining: number) {
  const bytes = chunk.subarray(0, remaining);
  return {
    text: decoder.decode(bytes, { stream: true }),
    bytes: bytes.byteLength,
    truncated: chunk.byteLength > bytes.byteLength,
  };
}
function finishPreview(decoder: TextDecoder, parts: string[], truncated: boolean) {
  return { text: parts.join("") + (truncated ? "" : decoder.decode()), truncated };
}
export async function readSanitizerPreview(response: Response) {
  if (!response.ok || !response.body) {
    throw new Error("PREVIEW_UNAVAILABLE");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parts: string[] = [];
  let received = 0;
  let truncated = false;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      const piece = previewChunk(decoder, chunk.value, SANITIZER_PREVIEW_BYTES - received);
      parts.push(piece.text);
      received += piece.bytes;
      if (piece.truncated) {
        truncated = true;
        break;
      }
    }
    return finishPreview(decoder, parts, truncated);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
