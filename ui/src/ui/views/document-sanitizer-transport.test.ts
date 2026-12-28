/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  escapeSanitizerHtml,
  fetchSanitizerResource,
  sanitizerDownloadPath,
  sanitizerResultReady,
  readSanitizerPreview,
  SANITIZER_PREVIEW_BYTES,
} from "./document-sanitizer-transport.ts";
const job = "a".repeat(48);
const ready = {
  status: "complete",
  verification: "Passed",
  receipt: {
    status: "VERIFIED",
    authorization: "NOT_ASSESSED",
    commit_marker: true,
    verification_passed: true,
  },
  downloads: {
    document: `/api/download/${job}/0`,
    removal_and_verification: `/api/download/${job}/1`,
  },
};
afterEach(() => vi.unstubAllGlobals());
describe("sanitizer transport", () => {
  it("escapes every markup delimiter without discarding text", () =>
    expect(escapeSanitizerHtml(`<b x="'">&`)).toBe("&lt;b x=&quot;&#39;&quot;&gt;&amp;"));
  it("never sends credentials to an external or malformed path", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    for (const path of [
      "https://outside.invalid",
      "/api/document-sanitizer/proxy/../secret",
      "/api/document-sanitizer/session?token=x",
      "/api/document-sanitizer/proxy/api/models#bad",
    ]) {
      expect(() => fetchSanitizerResource("", "token", path)).toThrow();
    }
    expect(() =>
      fetchSanitizerResource("https://outside.invalid", "token", "/api/document-sanitizer/session"),
    ).toThrow();
    expect(() => fetchSanitizerResource("", null, "/api/document-sanitizer/session")).toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("uses a same-origin bearer request with the CSRF header intact", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetch);
    await fetchSanitizerResource("/control/", "token", "/api/document-sanitizer/proxy/api/review", {
      method: "POST",
      headers: { "X-CSRF-Token": "csrf" },
      body: "{}",
    });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${window.location.origin}/control/api/document-sanitizer/proxy/api/review`);
    expect(init.headers.get("Authorization")).toBe("Bearer token");
    expect(init.headers.get("X-CSRF-Token")).toBe("csrf");
    expect(init.credentials).toBe("same-origin");
    expect(init.redirect).toBe("error");
    expect(init.cache).toBe("no-store");
  });
  it("requires committed receipt and exact job-bound artifact paths", () => {
    expect(sanitizerResultReady(ready)).toBe(true);
    expect(sanitizerDownloadPath(ready, job, "document")).toBe(
      `/api/document-sanitizer/proxy/api/download/${job}/0`,
    );
    expect(sanitizerDownloadPath(ready, job, "removal_and_verification")).toBe(
      `/api/document-sanitizer/proxy/api/download/${job}/1`,
    );
    for (const change of [
      { status: "pending" },
      { verification: "Failed" },
      { receipt: { ...ready.receipt, commit_marker: false } },
      { receipt: { ...ready.receipt, authorization: "APPROVED" } },
      { receipt: { ...ready.receipt, verification_passed: false } },
    ]) {
      expect(sanitizerResultReady({ ...ready, ...change })).toBe(false);
    }
    expect(
      sanitizerDownloadPath(
        { ...ready, downloads: { document: "https://outside.invalid" } },
        job,
        "document",
      ),
    ).toBeNull();
    expect(sanitizerDownloadPath(ready, "other", "document")).toBeNull();
  });
  it("retains explicitly marked partial-mode results without calling them verified", () => {
    const partial = {
      ...ready,
      verification: "Partial",
      receipt: {
        ...ready.receipt,
        mode: "partial",
        status: "PARTIAL",
        verification_passed: false,
        partial_success: true,
      },
    };
    expect(sanitizerResultReady(partial)).toBe(true);
    expect(
      sanitizerResultReady({ ...partial, receipt: { ...partial.receipt, mode: "strict" } }),
    ).toBe(false);
    expect(
      sanitizerResultReady({ ...partial, receipt: { ...partial.receipt, partial_success: false } }),
    ).toBe(false);
  });
});

describe("bounded sanitized output preview", () => {
  it("decodes complete UTF-8 text, including exact-limit and empty bodies", async () => {
    expect(SANITIZER_PREVIEW_BYTES).toBe(65536);
    for (const text of ["", "<b>Safe 🌱 text</b>", "a".repeat(SANITIZER_PREVIEW_BYTES)]) {
      expect(await readSanitizerPreview(new Response(text))).toEqual({ text, truncated: false });
    }
  });
  it("caps bytes without flushing a cut UTF-8 character and cancels the stream", async () => {
    const cancel = vi.fn();
    const prefix = "a".repeat(SANITIZER_PREVIEW_BYTES - 1);
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(prefix + "🌱 trailing"));
        c.enqueue(new TextEncoder().encode("unread tail"));
        c.close();
      },
      cancel,
    });
    expect(await readSanitizerPreview(new Response(stream))).toEqual({
      text: prefix,
      truncated: true,
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it("continues across chunks and stops at the exact byte cap", async () => {
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(SANITIZER_PREVIEW_BYTES).fill(97));
        c.enqueue(new TextEncoder().encode("more"));
        c.close();
      },
    });
    expect(await readSanitizerPreview(new Response(stream))).toEqual({
      text: "a".repeat(SANITIZER_PREVIEW_BYTES),
      truncated: true,
    });
  });
  it("rejects unavailable bodies, HTTP failure and invalid UTF-8", async () => {
    await expect(readSanitizerPreview(new Response(null))).rejects.toThrow("PREVIEW_UNAVAILABLE");
    await expect(readSanitizerPreview(new Response("denied", { status: 403 }))).rejects.toThrow(
      "PREVIEW_UNAVAILABLE",
    );
    await expect(readSanitizerPreview(new Response(new Uint8Array([255])))).rejects.toThrow();
  });
  it("preserves read failures and tolerates cancellation failure", async () => {
    const broken = new ReadableStream({
      start(c) {
        c.error(new Error("synthetic-read-failure"));
      },
    });
    await expect(readSanitizerPreview(new Response(broken))).rejects.toThrow(
      "synthetic-read-failure",
    );
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(SANITIZER_PREVIEW_BYTES + 1).fill(97));
        c.enqueue(new TextEncoder().encode("unread tail"));
        c.close();
      },
      cancel() {
        return Promise.reject(new Error("synthetic-cancel-failure"));
      },
    });
    expect((await readSanitizerPreview(new Response(stream))).truncated).toBe(true);
  });
});
