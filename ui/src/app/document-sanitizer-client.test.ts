import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchControlUiResource } from "./browser-http.ts";
import { createDocumentSanitizerClient } from "./document-sanitizer-client.ts";
vi.mock("./browser-http.ts", () => ({ fetchControlUiResource: vi.fn() }));
const send = vi.mocked(fetchControlUiResource);
afterEach(() => vi.resetAllMocks());
describe("sanitizer browser HTTP client", () => {
  it("keeps model and strict mode in multipart HTTP, not RPC", async () => {
    send.mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: "s".repeat(43) })));
    send.mockResolvedValueOnce(new Response(JSON.stringify({ job_id: "j".repeat(43) })));
    const client = createDocumentSanitizerClient("/claw", new AbortController().signal);
    await client.connect();
    await client.upload(new File(["synthetic only"], "fixture.txt"), "approved-local", "strict");
    const [url, init] = send.mock.calls[1];
    expect(url).toBe("/claw/api/document-sanitizer/proxy/api/sanitize-file");
    expect(init?.body).toBeInstanceOf(FormData);
    expect(JSON.parse((init!.body as FormData).get("options") as string)).toEqual({
      model: "approved-local",
      mode: "strict",
    });
    expect(new Headers(init?.headers).get("X-CSRF-Token")).toBe("s".repeat(43));
  });
  it("rejects oversize uploads before HTTP", async () => {
    const client = createDocumentSanitizerClient("", new AbortController().signal);
    await expect(
      client.upload(
        new File([new Uint8Array(25 * 1024 * 1024 + 1)], "large.txt"),
        "local",
        "strict",
      ),
    ).rejects.toThrow("25 MiB");
    expect(send).not.toHaveBeenCalled();
  });
  it("downloads binary bytes without putting credentials in a URL", async () => {
    const bytes = new Uint8Array([0, 255, 32]);
    send.mockResolvedValueOnce(new Response(bytes));
    const client = createDocumentSanitizerClient("", new AbortController().signal);
    const blob = await client.download("j".repeat(43), 0);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
    expect(send.mock.calls[0][0]).not.toContain("token");
    await expect(client.download("../other", 0)).rejects.toThrow("Invalid job");
  });
});
