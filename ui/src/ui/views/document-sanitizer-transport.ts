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

export function fetchSanitizerResource(
  basePath: string,
  token: string | null,
  path: string,
  init: RequestInit = {},
) {
  if (
    !/^\/api\/document-sanitizer\/(?:session|proxy\/api\/[A-Za-z0-9_/-]+)$/.test(path) ||
    path.includes("..")
  ) {
    throw new Error("INVALID_PATH");
  }
  const base = basePath && basePath !== "/" ? basePath.replace(/\/$/, "") : "";
  const url = new URL(`${base}${path}`, window.location.origin);
  if (url.origin !== window.location.origin || !token) {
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

export function sanitizerResultReady(payload: Record<string, unknown>): boolean {
  const receipt = payload.receipt as Record<string, unknown> | undefined;
  if (
    payload.status !== "complete" ||
    receipt?.commit_marker !== true ||
    receipt.authorization !== "NOT_ASSESSED"
  ) {
    return false;
  }
  if (receipt.status === "VERIFIED") {
    return receipt.verification_passed === true && payload.verification === "Passed";
  }
  return (
    receipt.mode === "partial" &&
    receipt.status === "PARTIAL" &&
    receipt.partial_success === true &&
    payload.verification === "Partial"
  );
}

export function sanitizerDownloadPath(
  payload: Record<string, unknown> | null,
  jobId: string | null,
  key: "document" | "removal_and_verification",
): string | null {
  if (
    !payload ||
    !sanitizerResultReady(payload) ||
    !jobId ||
    !/^[A-Za-z0-9_-]{32,128}$/.test(jobId)
  ) {
    return null;
  }
  const downloads = payload.downloads as Record<string, unknown> | undefined;
  const index = key === "document" ? 0 : 1;
  const expected = `/api/download/${jobId}/${index}`;
  return downloads?.[key] === expected ? `/api/document-sanitizer/proxy${expected}` : null;
}
