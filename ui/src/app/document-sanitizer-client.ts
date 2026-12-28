import { fetchControlUiResource } from "./browser-http.ts";

export function createDocumentSanitizerClient(basePath: string, signal: AbortSignal) {
  const root = `${basePath}/api/document-sanitizer`;
  let csrfToken = "";
  async function request(path: string, init: RequestInit = {}) {
    const response = await fetchControlUiResource(`${root}${path}`, {
      ...init,
      signal,
      redirect: "error",
    });
    if (!response.ok) {
      throw new Error(`Sanitizer request failed (${response.status})`);
    }
    return response;
  }
  return {
    async connect() {
      const data: unknown = await (await request("/session")).json();
      if (
        !data ||
        typeof data !== "object" ||
        !("csrfToken" in data) ||
        typeof data.csrfToken !== "string"
      ) {
        throw new Error("Invalid sanitizer session");
      }
      csrfToken = data.csrfToken;
    },
    async models() {
      return (await request("/proxy/api/models")).json() as Promise<unknown>;
    },
    async upload(file: File, model: string, mode: "strict" | "partial" | "review") {
      if (file.size > 25 * 1024 * 1024) {
        throw new Error("Upload exceeds 25 MiB");
      }
      if (!csrfToken) {
        throw new Error("Connect sanitizer first");
      }
      const body = new FormData();
      body.set("file", file);
      body.set("options", JSON.stringify({ model, mode }));
      return (
        await request("/proxy/api/sanitize-file", {
          method: "POST",
          headers: { "X-CSRF-Token": csrfToken },
          body,
        })
      ).json() as Promise<unknown>;
    },
    async result(job: string) {
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(job)) {
        throw new Error("Invalid job");
      }
      return (await request(`/proxy/api/result/${job}`)).json() as Promise<unknown>;
    },
    async download(job: string, index: 0 | 1) {
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(job)) {
        throw new Error("Invalid job");
      }
      return (await request(`/proxy/api/download/${job}/${index}`)).blob();
    },
  };
}
