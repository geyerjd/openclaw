/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderDocumentSanitizerView } from "./document-sanitizer.ts";

const baseStyles = readFileSync(new NodeURL("../../styles/base.css", import.meta.url), "utf8");

function snapshotMarkup(root: ShadowRoot | null | undefined) {
  return root?.innerHTML.replace(/[ \t]+$/gm, "");
}

function flush() {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

describe("renderDocumentSanitizerView", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    document.body.innerHTML = "";
    fetchMock.mockReset();
    globalThis.fetch = fetchMock as typeof fetch;
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  const response = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status });
  const catalog = { models: [{ id: "ollama/test-local", provider: "ollama" }] };

  it("bootstraps when credentials arrive after mount and preserves drafts", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: null }), container);
    await flush();
    const element = container.querySelector("openclaw-document-sanitizer")!;
    const root = element.shadowRoot!;
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic draft";
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock
      .mockResolvedValueOnce(response({ csrfToken: "late-csrf" }))
      .mockResolvedValueOnce(response(catalog));
    element.setAttribute("auth-token", "late-token");
    await flush();
    await flush();
    expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      "/api/document-sanitizer/session",
      "/api/document-sanitizer/proxy/api/models",
    ]);
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get("Authorization")).toBe(
      "Bearer late-token",
    );
    chooseModel(root);
    expect(root.querySelector<HTMLTextAreaElement>("#source-text")!.value).toBe("Synthetic draft");
    expect(root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled).toBe(false);
  });

  it("ignores an old session response after a base-path change", async () => {
    let resolveOld!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveOld = resolve;
        }),
    );
    const container = document.createElement("div");
    document.body.append(container);
    render(
      renderDocumentSanitizerView({ basePath: "/old", authToken: "operator-token" }),
      container,
    );
    const element = container.querySelector("openclaw-document-sanitizer")!;
    const root = element.shadowRoot!;
    fetchMock
      .mockResolvedValueOnce(response({ csrfToken: "current-csrf" }))
      .mockResolvedValueOnce(response(catalog));
    element.setAttribute("base-path", "/current");
    await flush();
    await flush();
    resolveOld(response({ csrfToken: "obsolete-csrf" }));
    await flush();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic draft";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(response({ error: "TEST_STOP" }, 422));
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    const [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(new URL(String(url)).pathname).toBe(
      "/current/api/document-sanitizer/proxy/api/sanitize-text",
    );
    expect(new Headers(init.headers).get("X-CSRF-Token")).toBe("current-csrf");
  });

  async function mountReview() {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic draft";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(
      response({
        status: "review",
        job_id: "a".repeat(48),
        findings: [{ id: "one", text: "Synthetic" }],
      }),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    root.querySelector<HTMLInputElement>(".review-choice")!.checked = false;
    return root;
  }
  it("locks review controls and refuses a duplicate apply while committing", async () => {
    const root = await mountReview();
    let resolveReview!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveReview = resolve;
        }),
    );
    root.querySelector<HTMLButtonElement>("#apply-review")!.click();
    const pending = root.querySelector<HTMLButtonElement>("#apply-review")!;
    expect(pending.disabled).toBe(true);
    for (const selector of [".review-choice", "#select-all-findings", "#deselect-all-findings"]) {
      expect(root.querySelector<HTMLInputElement>(selector)!.disabled).toBe(true);
    }
    pending.dispatchEvent(new Event("click"));
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/api/review")),
    ).toHaveLength(1);
    resolveReview(response({ error: "TEST_STOP" }, 422));
    await flush();
    await flush();
    expect(root.querySelector<HTMLButtonElement>("#apply-review")!.disabled).toBe(false);
    expect(root.querySelector<HTMLInputElement>(".review-choice")!.checked).toBe(false);
  });

  it("retires an old review explicitly on auth change instead of resetting Keep", async () => {
    const root = await mountReview();
    fetchMock
      .mockResolvedValueOnce(response({ csrfToken: "new-csrf" }))
      .mockResolvedValueOnce(response(catalog));
    root.host.setAttribute("auth-token", "new-token");
    await flush();
    await flush();
    expect(root.querySelector(".review-choice")).toBeNull();
    expect(root.textContent).toContain("Previous results were retired");
    expect(root.querySelector<HTMLTextAreaElement>("#source-text")!.value).toBe("Synthetic draft");
  });

  it("rejects the prior model response after the same element disconnects and reconnects", async () => {
    let resolveOld!: (value: Response) => void;
    fetchMock.mockResolvedValueOnce(response({ csrfToken: "old-csrf" }));
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveOld = resolve;
        }),
    );
    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: "operator-token" }), container);
    await flush();
    await flush();
    const element = container.querySelector("openclaw-document-sanitizer")!;
    const root = element.shadowRoot!;
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Reconnect draft";
    element.remove();
    fetchMock.mockResolvedValueOnce(response({ csrfToken: "new-csrf" }));
    fetchMock.mockResolvedValueOnce(
      response({ models: [{ id: "ollama/current-local", provider: "ollama" }] }),
    );
    container.append(element);
    await flush();
    await flush();
    expect(root.querySelector(".status-title")!.textContent).toBe("Validated local models loaded.");
    const currentStatus = root.querySelector("#sanitizer-status")!.textContent;
    resolveOld(response({ models: [{ id: "ollama/obsolete", provider: "ollama" }] }));
    await flush();
    await flush();
    expect(root.querySelector('#model-select option[value="ollama/current-local"]')).not.toBeNull();
    expect(root.querySelector('#model-select option[value="ollama/obsolete"]')).toBeNull();
    expect(root.querySelector("#sanitizer-status")!.textContent).toBe(currentStatus);
    expect(root.querySelector<HTMLTextAreaElement>("#source-text")!.value).toBe("Reconnect draft");
    const requests = fetchMock.mock.calls.length;
    element.setAttribute("auth-token", "operator-token");
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(requests);
  });

  it("does not replace current status with an obsolete rejected request", async () => {
    const root = await mountReady();
    let rejectOld!: (reason: Error) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((_resolve, reject) => {
          rejectOld = reject;
        }),
    );
    root.querySelector<HTMLButtonElement>("#reload-models-button")!.click();
    fetchMock.mockResolvedValueOnce(response({ csrfToken: "new-csrf" }));
    fetchMock.mockResolvedValueOnce(response(catalog));
    root.host.setAttribute("auth-token", "new-token");
    await flush();
    await flush();
    const status = root.querySelector("#sanitizer-status")!.textContent;
    rejectOld(new Error("Synthetic old connection failure"));
    await flush();
    await flush();
    expect(root.querySelector("#sanitizer-status")!.textContent).toBe(status);
    expect(root.querySelector(".status")!.classList.contains("failure")).toBe(false);
  });

  it.each([false, true])(
    "retains the Upload source when auth changes (review: %s)",
    async (review) => {
      const root = await mountReady();
      root.querySelector<HTMLButtonElement>("#upload-tab")!.click();
      chooseModel(root);
      const input = root.querySelector<HTMLInputElement>("#source-file")!;
      const file = new File(["Synthetic retained upload"], "retained.txt");
      Object.defineProperty(input, "files", { value: [file] });
      input.dispatchEvent(new Event("change"));
      if (review) {
        root.querySelector<HTMLInputElement>('input[name="mode"][value="review"]')!.checked = true;
        fetchMock.mockResolvedValueOnce(
          response({
            status: "review",
            job_id: "f".repeat(48),
            findings: [{ id: "retained", text: "Synthetic" }],
          }),
        );
        root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
        await flush();
        await flush();
        expect(root.querySelector(".review-choice")).not.toBeNull();
      }
      fetchMock.mockResolvedValueOnce(response({ csrfToken: "changed-csrf" }));
      fetchMock.mockResolvedValueOnce(response(catalog));
      root.host.setAttribute("auth-token", "changed-token");
      await flush();
      await flush();
      expect(root.querySelector("#upload-tab")!.getAttribute("aria-pressed")).toBe("true");
      expect(root.querySelector("#paste-tab")!.getAttribute("aria-pressed")).toBe("false");
      expect(
        root.querySelector("#source-file")!.closest(".source-panel")!.classList.contains("hidden"),
      ).toBe(false);
      expect(
        root.querySelector("#source-file")!.closest(".card")!.classList.contains("hidden"),
      ).toBe(false);
      expect(root.querySelector("#source-file")).toBe(input);
      expect(input.files![0]).toBe(file);
      expect(root.querySelector(".review-choice")).toBeNull();
    },
  );

  it("keeps model controls idle when mounting without credentials", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: null }), container);
    await flush();
    const root = container.querySelector("openclaw-document-sanitizer")!.shadowRoot!;
    expect(root.querySelector("#reload-models-button")!.textContent).toBe("Load validated models");
    expect(root.querySelector("#model-select option")!.textContent).toBe(
      "Load validated models to continue",
    );
    expect(root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tolerates a focused result control disappearing during auth retirement", async () => {
    const root = await mountReady();
    await completePreviewFixture(root, "f".repeat(48));
    root.querySelector<HTMLButtonElement>("#new-source")!.focus();
    expect(root.activeElement?.id).toBe("new-source");
    fetchMock.mockResolvedValueOnce(response({ csrfToken: "changed-csrf" }));
    fetchMock.mockResolvedValueOnce(response(catalog));
    root.host.setAttribute("auth-token", "changed-token");
    await flush();
    await flush();
    expect(root.querySelector("#new-source")).toBeNull();
    expect(root.querySelector("#download-document")).toBeNull();
    expect(root.querySelector(".status-title")!.textContent).toBe(
      "Session changed. Previous results were retired. Source draft preserved; sanitize again.",
    );
    expect(root.querySelector<HTMLTextAreaElement>("#source-text")!.value).toBe("Synthetic source");
  });

  it.each(["models", "submission", "result", "review"])(
    "ignores obsolete %s after auth changes",
    async (phase) => {
      const root = phase === "review" ? await mountReview() : await mountReady();
      chooseModel(root);
      root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic draft";
      root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
      let resolveOld!: (value: Response) => void;
      if (phase === "result") {
        fetchMock.mockResolvedValueOnce(response({ job_id: "a".repeat(48) }));
      }
      fetchMock.mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveOld = resolve;
          }),
      );
      const action =
        phase === "models"
          ? "#reload-models-button"
          : phase === "review"
            ? "#apply-review"
            : "#sanitize-button";
      root.querySelector<HTMLButtonElement>(action)!.click();
      await flush();
      fetchMock
        .mockResolvedValueOnce(response({ csrfToken: "new-csrf" }))
        .mockResolvedValueOnce(response(catalog));
      root.host.setAttribute("auth-token", "new-token");
      await flush();
      await flush();
      const requestCount = fetchMock.mock.calls.length;
      const currentStatus = root.querySelector("#sanitizer-status")!.textContent;
      resolveOld(
        response(
          phase === "models"
            ? { models: [{ id: "ollama/obsolete" }] }
            : phase === "result"
              ? {
                  status: "complete",
                  verification: "Passed",
                  receipt: {
                    status: "VERIFIED",
                    commit_marker: true,
                    verification_passed: true,
                    authorization: "NOT_ASSESSED",
                  },
                  downloads: { document: `/api/download/${"a".repeat(48)}/0` },
                }
              : {
                  status: "review",
                  job_id: "b".repeat(48),
                  findings: [{ id: "obsolete", text: "Obsolete" }],
                },
        ),
      );
      await flush();
      await flush();
      expect(fetchMock).toHaveBeenCalledTimes(requestCount);
      expect(root.querySelector("#sanitizer-status")!.textContent).toBe(currentStatus);
      expect(root.querySelector(".review-choice")).toBeNull();
      expect(root.querySelector("#download-document")).toBeNull();
      expect(root.querySelector('#model-select option[value="ollama/obsolete"]')).toBeNull();
      expect(root.querySelector<HTMLTextAreaElement>("#source-text")!.value).toBe(
        "Synthetic draft",
      );
      expect(root.querySelector("#sanitizer-status")?.textContent).not.toContain(
        "could not be reached",
      );
    },
  );

  it("keeps unsubmitted Keep choices across an ordinary model redraw", async () => {
    const root = await mountReview();
    fetchMock.mockResolvedValueOnce(response(catalog));
    root.querySelector<HTMLButtonElement>("#reload-models-button")!.click();
    await flush();
    await flush();
    expect(root.querySelector<HTMLInputElement>(".review-choice")!.checked).toBe(false);
  });

  it("renders the native control-ui workflow instead of depending on proxied ui assets", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ csrfToken: "csrf-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          models: [
            {
              id: "ollama/gemma4:26b",
              provider: "ollama",
              endpoint: "http://127.0.0.1:11434",
              validation: "Passed",
              fallback: "None",
            },
          ],
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );

    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: "operator-token" }), container);
    await flush();
    await flush();

    const element = container.querySelector("openclaw-document-sanitizer");
    expect(element).not.toBeNull();
    const root = element?.shadowRoot;
    expect(root?.activeElement?.id).not.toBe("sanitizer-status");
    expect(root?.querySelector('[role="group"][aria-label="Source type"]')).not.toBeNull();
    expect(root?.querySelector('[role="tablist"]')).toBeNull();
    expect(root?.querySelector("#paste-tab")?.getAttribute("aria-pressed")).toBe("true");
    expect(root?.querySelector("#upload-tab")?.getAttribute("aria-pressed")).toBe("false");
    expect(root?.querySelector("#source-text")?.getAttribute("data-enable-grammarly")).toBe(
      "false",
    );
    expect(root?.querySelector("#protected-terms")?.getAttribute("spellcheck")).toBe("false");
    expect(
      root?.querySelector<HTMLInputElement>('input[name="mode"][value="strict"]')?.checked,
    ).toBe(true);
    expect(
      root?.querySelector<HTMLInputElement>(
        'input[name="failure-policy"][value="continue_on_failure"]',
      )?.checked,
    ).toBe(true);
    const text = root?.querySelector<HTMLTextAreaElement>("#source-text");
    text!.value = "Unsaved synthetic draft";
    root?.querySelector<HTMLButtonElement>("#upload-tab")?.click();
    expect(root?.querySelector("#upload-tab")?.getAttribute("aria-pressed")).toBe("true");
    expect(root?.querySelector<HTMLTextAreaElement>("#source-text")?.value).toBe(
      "Unsaved synthetic draft",
    );
    root?.querySelector<HTMLButtonElement>("#paste-tab")?.click();
    expect(root?.querySelector<HTMLTextAreaElement>("#source-text")?.value).toBe(
      "Unsaved synthetic draft",
    );
    expect(snapshotMarkup(root)).toMatchSnapshot("source-paste-initial");
    expect(root?.textContent).toContain("Drafts stay in memory only.");
    expect(root?.textContent).toContain("Drop one file here");
    expect(root?.textContent).toContain("Private keys, API keys, credit cards");
    expect(root?.textContent).toContain("Exact model ID");
    expect(root?.textContent).toContain("Numeric endpoint");
    expect(root?.textContent).toContain("Fallback");
    expect(root?.querySelector("#review-file-nav")).not.toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringContaining("/api/document-sanitizer/session"),
      expect.stringContaining("/api/document-sanitizer/proxy/api/models"),
    ]);
  });

  it("maps sanitizer error codes to readable operator copy", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ csrfToken: "csrf-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          models: [
            {
              id: "ollama/qwen3:8b",
              provider: "ollama",
              endpoint: "http://127.0.0.1:11556",
              validation: "Passed",
              fallback: "None",
            },
          ],
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "PDF_TEXT_NOT_EXTRACTABLE" }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: "operator-token" }), container);
    await flush();
    await flush();

    const element = container.querySelector("openclaw-document-sanitizer");
    const root = element?.shadowRoot;
    const modelSelect = root?.querySelector<HTMLSelectElement>("#model-select");
    const sourceText = root?.querySelector<HTMLTextAreaElement>("#source-text");
    const sanitizeButton = root?.querySelector<HTMLButtonElement>("#sanitize-button");
    modelSelect!.value = "ollama/qwen3:8b";
    modelSelect!.dispatchEvent(new Event("change", { bubbles: true }));
    sourceText!.value = "Top secret budget.";
    sourceText!.dispatchEvent(new Event("input", { bubbles: true }));

    sanitizeButton!.click();
    await flush();
    await flush();

    expect(root?.querySelector(".status")?.textContent).toContain(
      "This PDF does not contain extractable text.",
    );
    expect(root?.querySelector(".status-code")?.textContent).toBe("PDF_TEXT_NOT_EXTRACTABLE");
    expect(snapshotMarkup(root)).toMatchSnapshot("source-error-pdf");
  });

  it("does not fail the whole page when validated models are unavailable during bootstrap", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ csrfToken: "csrf-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "REQUEST_FAILED" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: "operator-token" }), container);
    await flush();
    await flush();

    const element = container.querySelector("openclaw-document-sanitizer");
    const root = element?.shadowRoot;
    expect(root?.querySelector(".status")?.className).toContain("muted");
    expect(root?.querySelector(".status")?.textContent).toContain(
      "Validated models could not be loaded yet.",
    );
    expect(root?.querySelector(".status-code")).toBeNull();
    expect(snapshotMarkup(root)).toMatchSnapshot("source-model-unavailable");
    expect(root?.querySelector("#reload-models-button")?.textContent).toContain(
      "Load validated models",
    );
  });

  it("reloads validated models on demand after bootstrap fallback", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ csrfToken: "csrf-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "REQUEST_FAILED" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          models: [
            {
              id: "ollama/qwen3:8b",
              provider: "ollama",
              endpoint: "http://127.0.0.1:11556",
              validation: "Passed",
              fallback: "None",
            },
          ],
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );

    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: "operator-token" }), container);
    await flush();
    await flush();

    const element = container.querySelector("openclaw-document-sanitizer");
    const root = element?.shadowRoot;
    root?.querySelector<HTMLButtonElement>("#reload-models-button")?.click();
    await flush();
    await flush();

    expect(root?.querySelector(".status")?.className).toContain("success");
    expect(root?.querySelector(".status")?.textContent).toContain("Validated local models loaded.");
    expect(root?.querySelector<HTMLSelectElement>("#model-select")?.textContent).toContain(
      "ollama/qwen3:8b",
    );
  });

  it("surfaces backend failure detail when the upstream only returns a generic error code", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ csrfToken: "csrf-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          models: [
            {
              id: "ollama/qwen3:8b",
              provider: "ollama",
              endpoint: "http://127.0.0.1:11556",
              validation: "Passed",
              fallback: "None",
            },
          ],
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: "REQUEST_FAILED",
          message: "The local sanitizer could not complete this file.",
          detail: "The selected PDF triggered a backend parsing failure.",
          progress: { first_failed_source: "transcription.pdf", phase: "extract_text" },
        }),
        {
          status: 500,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );

    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: "operator-token" }), container);
    await flush();
    await flush();

    const element = container.querySelector("openclaw-document-sanitizer");
    const root = element?.shadowRoot;
    const modelSelect = root?.querySelector<HTMLSelectElement>("#model-select");
    const sourceText = root?.querySelector<HTMLTextAreaElement>("#source-text");
    const sanitizeButton = root?.querySelector<HTMLButtonElement>("#sanitize-button");
    modelSelect!.value = "ollama/qwen3:8b";
    modelSelect!.dispatchEvent(new Event("change", { bubbles: true }));
    sourceText!.value = "Top secret budget.";
    sourceText!.dispatchEvent(new Event("input", { bubbles: true }));

    sanitizeButton!.click();
    await flush();
    await flush();

    expect(root?.querySelector(".status-title")?.textContent).toContain(
      "The local sanitizer could not complete this file.",
    );
    expect(root?.querySelector(".status-detail")?.textContent).toContain(
      "The selected PDF triggered a backend parsing failure.",
    );
    expect(root?.querySelector(".status-detail")?.textContent).toContain("file transcription.pdf");
    expect(root?.querySelector(".status-code")?.textContent).toBe("REQUEST_FAILED");
  });

  it("uses theme-aware card surfaces instead of hard-coded dark panels", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ csrfToken: "csrf-token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ models: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: "operator-token" }), container);
    await flush();
    await flush();

    const element = container.querySelector("openclaw-document-sanitizer");
    const styles = element?.shadowRoot?.querySelector("style")?.textContent ?? "";
    expect(styles).not.toContain("var(--panel-2,#0f131a)");
    expect(styles).toContain("var(--bg-elevated");
  });
  it("sends bearer credentials without putting them in any URL", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: "c".repeat(48) })));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ models: [] })));
    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: "operator-token" }), container);
    await flush();
    await flush();
    for (const [url, init] of fetchMock.mock.calls) {
      expect(String(url)).not.toContain("operator-token");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer operator-token");
      expect(init?.redirect).toBe("error");
    }
  });

  it("captures source and chosen model before rendering progress", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: "c".repeat(48) })));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ models: [{ id: "ollama/test-local", provider: "ollama" }] })),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "TEST_STOP" }), { status: 422 }),
    );
    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: "operator-token" }), container);
    await flush();
    await flush();
    const root = container.querySelector("openclaw-document-sanitizer")!.shadowRoot!;
    const model = root.querySelector<HTMLSelectElement>("#model-select")!;
    model.value = "ollama/test-local";
    model.dispatchEvent(new Event("change"));
    const source = root.querySelector<HTMLTextAreaElement>("#source-text")!;
    source.value = "Synthetic source email@example.invalid";
    source.dispatchEvent(new Event("input"));
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/sanitize-text"));
    expect(call).toBeDefined();
    const body = JSON.parse(String(call![1].body));
    expect(body.model).toBe("ollama/test-local");
    expect(body.text).toBe("Synthetic source email@example.invalid");
    expect(body.mode).toBe("strict");
  });

  it("renders backend error details as text rather than markup", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: "c".repeat(48) })));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ models: [] })));
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: "TEST_STOP", message: '<img src=x onerror="globalThis.bad=1">' }),
        { status: 422 },
      ),
    );
    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: "operator-token" }), container);
    await flush();
    await flush();
    const root = container.querySelector("openclaw-document-sanitizer")!.shadowRoot!;
    root.querySelector<HTMLButtonElement>("#reload-models-button")!.click();
    await flush();
    await flush();
    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).toContain("<img src=x");
  });

  async function mountReady() {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: "c".repeat(48) })));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ models: [{ id: "ollama/test-local", provider: "ollama" }] })),
    );
    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: "operator-token" }), container);
    await flush();
    await flush();
    return container.querySelector("openclaw-document-sanitizer")!.shadowRoot!;
  }
  function chooseModel(root: ShadowRoot) {
    const model = root.querySelector<HTMLSelectElement>("#model-select")!;
    model.value = "ollama/test-local";
    model.dispatchEvent(new Event("change"));
  }
  it("retains the chosen file and partial-mode options during upload", async () => {
    const root = await mountReady();
    root.querySelector<HTMLButtonElement>("#upload-tab")!.click();
    chooseModel(root);
    const input = root.querySelector<HTMLInputElement>("#source-file")!;
    const file = new File(["Synthetic only"], "synthetic.txt", { type: "text/plain" });
    Object.defineProperty(input, "files", { value: [file] });
    root.querySelector<HTMLInputElement>('input[name="mode"][value="partial"]')!.checked = true;
    input.dispatchEvent(new Event("change"));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "TEST_STOP" }), { status: 422 }),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    const [, init] = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/sanitize-file"))!;
    expect(init.body.get("file").name).toBe("synthetic.txt");
    expect(JSON.parse(init.body.get("options"))).toMatchObject({
      model: "ollama/test-local",
      mode: "partial",
    });
  });
  it("retains directory, protected terms and category choices", async () => {
    const root = await mountReady();
    root.querySelector<HTMLButtonElement>("#directory-tab")!.click();
    chooseModel(root);
    const input = root.querySelector<HTMLInputElement>("#source-directory")!;
    input.value = "  /private/tmp/synthetic-only  ";
    root.querySelector<HTMLTextAreaElement>("#protected-terms")!.value = "Synthetic Company";
    const category = root.querySelector<HTMLInputElement>(".category-input")!;
    category.checked = false;
    root.querySelector<HTMLInputElement>(
      'input[name="failure-policy"][value="fail_fast"]',
    )!.checked = true;
    const selectedCategories = [
      ...root.querySelectorAll<HTMLInputElement>(".category-input:checked"),
    ].map((node) => node.value);
    input.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "TEST_STOP" }), { status: 422 }),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    const [, init] = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/sanitize-directory"),
    )!;
    const body = JSON.parse(init.body);
    expect(body.path).toBe("/private/tmp/synthetic-only");
    expect(body.protected_terms).toEqual(["Synthetic Company"]);
    expect(body.categories).toEqual(selectedCategories);
    expect(body.failure_policy).toBe("fail_fast");
    expect(root.querySelector<HTMLInputElement>("#source-directory")!.value).toBe(
      "  /private/tmp/synthetic-only  ",
    );
  });

  it("restores ordinary keyboard focus without scrolling or refocusing the prior error", async () => {
    const root = await mountReady();
    chooseModel(root);
    const text = root.querySelector<HTMLTextAreaElement>("#source-text")!;
    text.value = "Synthetic focus fixture";
    text.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(response({ error: "TEST_STOP" }, 422));
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    expect(root.activeElement?.id).toBe("sanitizer-status");
    const tab = root.querySelector<HTMLButtonElement>("#upload-tab")!;
    tab.focus();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    try {
      tab.click();
      expect(root.activeElement?.id).toBe("upload-tab");
      expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
      expect(root.querySelector<HTMLTextAreaElement>("#source-text")!.value).toBe(
        "Synthetic focus fixture",
      );
    } finally {
      focus.mockRestore();
    }
  });
  it("preserves a keep decision and renders document-derived findings as text", async () => {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic only";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "review",
          job_id: "a".repeat(48),
          findings: [{ id: "one", text: "<img src=x>", source: "<b>Synthetic</b>" }],
        }),
      ),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).toContain("<img src=x>");
    root.querySelector<HTMLInputElement>(".review-choice")!.checked = false;
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "TEST_STOP" }), { status: 422 }),
    );
    root.querySelector<HTMLButtonElement>("#apply-review")!.click();
    await flush();
    await flush();
    const [, init] = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/api/review"))!;
    expect(JSON.parse(init.body).decisions).toEqual({ one: "keep" });
    expect(root.querySelector<HTMLInputElement>(".review-choice")!.checked).toBe(false);
    expect(snapshotMarkup(root)).toMatchSnapshot("review-findings");
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "TEST_STOP" }), { status: 422 }),
    );
    root.querySelector<HTMLButtonElement>("#apply-review")!.click();
    await flush();
    await flush();
    const calls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/api/review"));
    expect(JSON.parse(calls[1][1].body).decisions).toEqual({ one: "keep" });
  });
  it("downloads both committed artifacts with bearer requests, never credential links", async () => {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic only";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    const job = "a".repeat(48);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ job_id: job })));
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "complete",
          verification: "Passed",
          receipt: {
            status: "VERIFIED",
            commit_marker: true,
            authorization: "NOT_ASSESSED",
            verification_passed: true,
          },
          downloads: {
            document: `/api/download/${job}/0`,
            removal_and_verification: `/api/download/${job}/1`,
          },
        }),
      ),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    const create = vi.fn().mockReturnValue("blob:synthetic");
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = create;
        static revokeObjectURL = vi.fn();
      },
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    for (const key of ["document", "removal_and_verification"]) {
      fetchMock.mockResolvedValueOnce(
        new Response("Synthetic artifact", {
          headers: { "content-disposition": 'attachment; filename="synthetic.txt"' },
        }),
      );
      root.querySelector<HTMLButtonElement>(`#download-${key}`)!.click();
      await flush();
    }
    expect(create).toHaveBeenCalledTimes(2);
    expect(click).toHaveBeenCalledTimes(2);
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/download/")),
    ).toHaveLength(2);
    expect(root.querySelector('a[href*="token="]')).toBeNull();
    click.mockRestore();
    vi.unstubAllGlobals();
  });
  it("labels partial results honestly and can start a new document", async () => {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic only";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    const job = "a".repeat(48);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ job_id: job })));
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "complete",
          verification: "Partial",
          receipt: {
            mode: "partial",
            status: "PARTIAL",
            partial_success: true,
            commit_marker: true,
            authorization: "NOT_ASSESSED",
            verification_passed: false,
            warnings: [],
          },
          downloads: {
            document: `/api/download/${job}/0`,
            removal_and_verification: `/api/download/${job}/1`,
          },
        }),
      ),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    expect(root.querySelector(".status")?.textContent).toContain("Partial sanitization complete");
    expect(root.querySelector(".status")?.textContent).not.toContain("Verified outputs");
    expect(root.querySelector("#download-document")).not.toBeNull();
    expect(snapshotMarkup(root)).toMatchSnapshot("partial-completed-result");
    for (const id of ["source-directory", "protected-terms"]) {
      root.querySelector<HTMLInputElement>(`#${id}`)!.value = "Synthetic retained field";
    }
    root.querySelector<HTMLButtonElement>("#new-source")!.click();
    for (const id of ["source-text", "source-file", "source-directory", "protected-terms"]) {
      expect(root.querySelector<HTMLInputElement>(`#${id}`)!.value).toBe("");
    }
    expect(snapshotMarkup(root)).toMatchSnapshot("new-source-cleared");
    expect(root.querySelector("#download-document")).toBeNull();
    expect(root.querySelector("#source-text")?.closest(".card")?.classList.contains("hidden")).toBe(
      false,
    );
  });
  it("handles file drop feedback and bulk review choices", async () => {
    const root = await mountReady();
    root.querySelector<HTMLButtonElement>("#upload-tab")!.click();
    chooseModel(root);
    const zone = root.querySelector<HTMLElement>("#drop-zone")!;
    zone.dispatchEvent(new Event("dragover", { cancelable: true }));
    expect(zone.classList.contains("dragging")).toBe(true);
    const leave = new Event("dragleave");
    Object.defineProperty(leave, "relatedTarget", { value: document.createElement("div") });
    zone.dispatchEvent(leave);
    expect(zone.classList.contains("dragging")).toBe(false);
    const input = root.querySelector<HTMLInputElement>("#source-file")!;
    Object.defineProperty(input, "files", { value: [], writable: true });
    zone.dispatchEvent(new Event("drop", { cancelable: true }));
    const file = new File(["Synthetic only"], "synthetic.txt");
    const drop = new Event("drop", { cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { files: [file] } });
    zone.dispatchEvent(drop);
    expect(input.files?.[0].name).toBe("synthetic.txt");
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "review",
          job_id: "a".repeat(48),
          findings: [{ id: "one", text: "Synthetic" }],
        }),
      ),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    root.querySelector<HTMLButtonElement>("#deselect-all-findings")!.click();
    expect(root.querySelector<HTMLInputElement>(".review-choice")!.checked).toBe(false);
    root.querySelector<HTMLButtonElement>("#select-all-findings")!.click();
    expect(root.querySelector<HTMLInputElement>(".review-choice")!.checked).toBe(true);
  });
  it("retries a pending committed result and can copy its receipt", async () => {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ job_id: "a".repeat(48) })));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "RESULT_NOT_READY" }), { status: 409 }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "complete",
          verification: "Passed",
          receipt: {
            status: "VERIFIED",
            commit_marker: true,
            authorization: "NOT_ASSESSED",
            verification_passed: true,
            warnings: ["Synthetic warning"],
            counts: { PERSONAL_PRIVATE: 1 },
          },
        }),
      ),
    );
    vi.useFakeTimers();
    try {
      root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
      await vi.advanceTimersByTimeAsync(300);
      expect(root.querySelector(".status")?.textContent).toContain("1 warning");
      expect(snapshotMarkup(root)).toMatchSnapshot("verified-result-one-warning");
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
      root.querySelector<HTMLButtonElement>("#copy-receipt")!.click();
      await vi.advanceTimersByTimeAsync(1);
      expect(writeText).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("refuses invalid or missing completed results", async () => {
    for (const job of [null, "a".repeat(48)]) {
      const root = await mountReady();
      chooseModel(root);
      root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic";
      root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ job_id: job })));
      if (job) {
        fetchMock.mockResolvedValueOnce(
          new Response(JSON.stringify({ status: "complete", receipt: { commit_marker: false } })),
        );
      }
      root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
      await flush();
      await flush();
      expect(root.querySelector(".status")?.classList.contains("failure")).toBe(true);
      expect(root.querySelector(".status-code")!.textContent).toBe(
        job ? "SANITIZATION_FAILED" : "RESULT_NOT_READY",
      );
      expect(root.querySelector("#download-document")).toBeNull();
    }
  });
  it("bounds pending-result polling and reports exhaustion", async () => {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ job_id: "a".repeat(48) })));
    fetchMock.mockImplementation(
      async () => new Response(JSON.stringify({ error: "RESULT_NOT_READY" }), { status: 409 }),
    );
    vi.useFakeTimers();
    try {
      root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
      await vi.advanceTimersByTimeAsync(16_000);
      const polls = fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/result/"));
      expect(polls).toHaveLength(60);
      expect(root.querySelector(".status-code")?.textContent).toBe("RESULT_NOT_READY");
    } finally {
      vi.useRealTimers();
    }
  });
  async function completePreviewFixture(
    root: ShadowRoot,
    job: string,
    source: "paste" | "upload" = "paste",
  ) {
    if (source === "upload") {
      root.querySelector<HTMLButtonElement>("#upload-tab")!.click();
      const input = root.querySelector<HTMLInputElement>("#source-file")!;
      Object.defineProperty(input, "files", {
        value: [new File(["Synthetic source"], "source.txt", { type: "text/plain" })],
        configurable: true,
      });
      input.dispatchEvent(new Event("change"));
    } else {
      root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic source";
      root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    }
    chooseModel(root);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ job_id: job })));
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "complete",
          verification: "Passed",
          receipt: {
            status: "VERIFIED",
            commit_marker: true,
            authorization: "NOT_ASSESSED",
            verification_passed: true,
          },
          downloads: {
            document: `/api/download/${job}/0`,
            removal_and_verification: `/api/download/${job}/1`,
          },
        }),
      ),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await vi.waitFor(() => expect(root.querySelector("#download-document")).not.toBeNull());
  }
  function previewDownloadStubs() {
    const create = vi.fn().mockReturnValue("blob:preview-synthetic");
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = create;
        static revokeObjectURL = vi.fn();
      },
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    return { create, click };
  }
  it("previews the downloaded text as text and never replaces it with the receipt", async () => {
    const root = await mountReady();
    await completePreviewFixture(root, "a".repeat(48));
    const { create, click } = previewDownloadStubs();
    expect(root.textContent).toContain(
      "Download the sanitized document to show its text preview here.",
    );
    try {
      const text = '<img src=x onerror="alert(1)"> Safe output';
      fetchMock.mockResolvedValueOnce(new Response(text));
      root.querySelector<HTMLButtonElement>("#download-document")!.click();
      await vi.waitFor(() =>
        expect(root.querySelector("#sanitized-preview")?.textContent).toBe(text),
      );
      expect(root.querySelector("#sanitized-preview")!.previousElementSibling!.textContent).toBe(
        "Sanitized text preview.",
      );
      expect(root.querySelector("#sanitized-preview img")).toBeNull();
      fetchMock.mockResolvedValueOnce(new Response("Receipt bytes"));
      root.querySelector<HTMLButtonElement>("#download-removal_and_verification")!.click();
      await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(2));
      expect(root.querySelector("#sanitized-preview")?.textContent).toBe(text);
      expect(
        fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/download/")),
      ).toHaveLength(2);
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });
  it("ignores a late preview after starting another document", async () => {
    const root = await mountReady();
    await completePreviewFixture(root, "a".repeat(48));
    const { create, click } = previewDownloadStubs();
    let controller: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
    });
    try {
      fetchMock.mockResolvedValueOnce(new Response(stream));
      root.querySelector<HTMLButtonElement>("#download-document")!.click();
      await flush();
      root.querySelector<HTMLButtonElement>("#new-source")!.click();
      controller!.enqueue(new TextEncoder().encode("Prior document output"));
      controller!.close();
      await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      await flush();
      await completePreviewFixture(root, "b".repeat(48));
      expect(root.querySelector("#sanitized-preview")).toBeNull();
      expect(root.textContent).toContain(
        "Download the sanitized document to show its text preview here.",
      );
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });
  it("does not treat an uploaded document download as a pasted-text preview", async () => {
    const root = await mountReady();
    await completePreviewFixture(root, "a".repeat(48), "upload");
    const { create, click } = previewDownloadStubs();
    const artifact = new Response("Uploaded artifact");
    const clone = vi.spyOn(artifact, "clone");
    try {
      fetchMock.mockResolvedValueOnce(artifact);
      root.querySelector<HTMLButtonElement>("#download-document")!.click();
      await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      expect(root.querySelector("#sanitized-preview")).toBeNull();
      expect(root.textContent).not.toContain("Preview unavailable");
      expect(clone).not.toHaveBeenCalled();
    } finally {
      clone.mockRestore();
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it.each(["oversized", "invalid-utf8"])(
    "keeps verified downloads separate from an %s preview",
    async (kind) => {
      const root = await mountReady();
      await completePreviewFixture(root, "d".repeat(48));
      const { create, click } = previewDownloadStubs();
      try {
        fetchMock.mockResolvedValueOnce(
          new Response(kind === "oversized" ? "x".repeat(65_537) : new Uint8Array([255])),
        );
        root.querySelector<HTMLButtonElement>("#download-document")!.click();
        await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
        if (kind === "oversized") {
          await vi.waitFor(() =>
            expect(root.querySelector("#sanitized-preview")?.textContent?.length).toBe(65_536),
          );
          expect(
            root.querySelector("#sanitized-preview")!.previousElementSibling!.textContent,
          ).toBe(
            "Sanitized text preview. Preview is limited to 64 KiB. Download for the complete text.",
          );
        } else {
          await vi.waitFor(() =>
            expect(root.textContent).toContain(
              "Preview unavailable. Download the sanitized document to inspect it.",
            ),
          );
          expect(root.querySelector("#sanitized-preview")).toBeNull();
        }
        expect(root.querySelector(".status-title")!.textContent).toBe(
          "Sanitization complete. Verified outputs are ready.",
        );
        expect(root.querySelector("#download-document")).not.toBeNull();
        expect(root.querySelector("#download-removal_and_verification")).not.toBeNull();
      } finally {
        click.mockRestore();
        vi.unstubAllGlobals();
      }
    },
  );

  it("does not save or preview an unauthorized artifact response", async () => {
    const root = await mountReady();
    await completePreviewFixture(root, "d".repeat(48));
    const { create, click } = previewDownloadStubs();
    try {
      fetchMock.mockResolvedValueOnce(new Response("Denied", { status: 403 }));
      root.querySelector<HTMLButtonElement>("#download-document")!.click();
      await flush();
      await flush();
      expect(create).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
      expect(root.querySelector("#sanitized-preview")).toBeNull();
      expect(root.querySelector(".status-code")!.textContent).toBe("REQUEST_FAILED");
      expect(root.activeElement?.id).toBe("sanitizer-status");
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });
  it("focuses an actionable error summary and keeps the entered directory", async () => {
    const root = await mountReady();
    root.querySelector<HTMLButtonElement>("#directory-tab")!.click();
    chooseModel(root);
    const input = root.querySelector<HTMLInputElement>("#source-directory")!;
    input.value = "/synthetic/not-present";
    input.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "INVALID_DIRECTORY_SOURCE" }), { status: 422 }),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await vi.waitFor(() => expect(root.activeElement?.id).toBe("sanitizer-status"));
    expect(root.querySelector("[role=alert]")?.textContent).toContain(
      "Enter an existing directory on the Mac mini.",
    );
    expect(root.querySelector<HTMLInputElement>("#source-directory")?.value).toBe(
      "/synthetic/not-present",
    );
    expect(root.querySelector("#sanitizer-status")?.getAttribute("aria-live")).toBe("assertive");
    expect(snapshotMarkup(root)).toMatchSnapshot("directory-error-focused");
  });
  it("retains only trimmed safe server copy and no empty status fragments", async () => {
    const root = await mountReady();
    chooseModel(root);
    const text = root.querySelector<HTMLTextAreaElement>("#source-text")!;
    text.value = "Synthetic";
    text.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message: "  Synthetic safe message  ",
          detail: "  Synthetic detail  ",
          progress: {},
        }),
        { status: 422 },
      ),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    expect(root.querySelector(".status-title")?.textContent).toBe("Synthetic safe message");
    expect(root.querySelector(".status-detail")?.textContent).toBe("Synthetic detail");
    expect(root.querySelector(".status-code")?.textContent).toBe("REQUEST_FAILED");
    expect(snapshotMarkup(root)).toMatchSnapshot("trimmed-error-copy");
  });
  it("keeps source navigation, pressed state and action eligibility consistent", async () => {
    const root = await mountReady();
    const enabled = () => !root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled;
    expect(enabled()).toBe(false);
    chooseModel(root);
    expect(enabled()).toBe(false);
    const text = root.querySelector<HTMLTextAreaElement>("#source-text")!;
    text.value = "  ";
    text.dispatchEvent(new Event("input"));
    expect(enabled()).toBe(false);
    text.value = "Synthetic";
    text.dispatchEvent(new Event("input"));
    expect(enabled()).toBe(true);
    for (const kind of ["upload", "directory", "paste"] as const) {
      root.querySelector<HTMLButtonElement>(`#${kind}-tab`)!.click();
      for (const sibling of ["upload", "directory", "paste"]) {
        const button = root.querySelector<HTMLButtonElement>(`#${sibling}-tab`)!;
        expect(button.getAttribute("aria-pressed")).toBe(String(kind === sibling));
        expect(button.classList.contains("active")).toBe(kind === sibling);
      }
      expect(enabled()).toBe(kind === "paste");
      expect(snapshotMarkup(root)).toMatchSnapshot(`source-kind-${kind}`);
    }
  });
  it("keeps actionable copy for every safe backend rejection code", async () => {
    const root = await mountReady();
    chooseModel(root);
    const text = root.querySelector<HTMLTextAreaElement>("#source-text")!;
    text.value = "Synthetic";
    text.dispatchEvent(new Event("input"));
    const codes = [
      "INVALID_FINDING",
      "INVALID_RESPONSE_SCHEMA",
      "MALFORMED_SEMANTIC_RESPONSE",
      "AGENT_TIMEOUT",
      "SCAN_BUSY",
      "IMAGE_CONTENT_PRESENT",
      "PDF_TEXT_NOT_EXTRACTABLE",
      "EMAIL_ATTACHMENT_PRESENT",
      "ENCRYPTED_OR_SIGNED_CONTENT",
      "PDF_REPLACEMENT_DOES_NOT_FIT",
      "SEMANTIC_PASS_BUDGET_EXHAUSTED",
      "SEMANTIC_RESIDUAL_FINDINGS",
      "REVIEW_RESCAN_FINDINGS_UNRESOLVED",
      "UNSAFE_RECONSTRUCTION",
      "LOCAL_SERVER_UNREACHABLE",
      "BAD_SERVER_RESPONSE",
      "REQUEST_FAILED",
      "REQUEST_FORBIDDEN",
      "RESULT_NOT_READY",
      "BUNDLE_EXPORT_NOT_AVAILABLE",
      "INVALID_SOURCE",
      "INVALID_DIRECTORY_SOURCE",
      "MODEL_NOT_FOUND",
      "SANITIZATION_FAILED",
    ];
    const copy = [];
    for (const code of codes) {
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: code }), { status: 422 }),
      );
      root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
      await flush();
      await flush();
      expect(root.querySelector(".status-code")?.textContent).toBe(code);
      expect(root.querySelector(".status-detail")).toBeNull();
      expect(root.querySelector("#sanitizer-status")?.getAttribute("role")).toBe("alert");
      expect(root.querySelector("#sanitizer-status")?.getAttribute("aria-live")).toBe("assertive");
      copy.push([code, root.querySelector(".status-title")?.textContent]);
    }
    expect(copy).toMatchSnapshot("safe-error-help-copy");
  });
  it("exports a committed directory bundle with the exact job and session guard", async () => {
    const root = await mountReady();
    root.querySelector<HTMLButtonElement>("#directory-tab")!.click();
    chooseModel(root);
    const input = root.querySelector<HTMLInputElement>("#source-directory")!;
    input.value = "  /synthetic/source  ";
    input.dispatchEvent(new Event("input"));
    const job = "b".repeat(48);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ job_id: job })));
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "complete",
          verification: "Passed",
          bundle_exportable: true,
          receipt: {
            status: "VERIFIED",
            commit_marker: true,
            verification_passed: true,
            authorization: "NOT_ASSESSED",
            warnings: ["one", "two"],
            counts: { PERSONAL_PRIVATE: 2, CLIENT_CONFIDENTIAL: 3 },
            selected_model: "ollama/test-local",
            selected_endpoint: "http://127.0.0.1:11556",
          },
          downloads: {
            document: `/api/download/${job}/0`,
            removal_and_verification: `/api/download/${job}/1`,
          },
        }),
      ),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    const submission = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/sanitize-directory"),
    );
    expect(JSON.parse(submission![1].body).path).toBe("/synthetic/source");
    expect(root.querySelector(".status-title")?.textContent).toBe(
      "Sanitization complete with 2 warnings.",
    );
    expect(root.querySelector("#sanitized-preview")).toBeNull();
    expect(snapshotMarkup(root)).toMatchSnapshot("directory-verified-bundle");
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ bundle_root: "/synthetic/export" })),
    );
    root.querySelector<HTMLButtonElement>("#export-bundle")!.click();
    await flush();
    await flush();
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/export-bundle"));
    expect(call![1].method).toBe("POST");
    expect(JSON.parse(call![1].body)).toEqual({ job_id: job });
    expect(new Headers(call![1].headers).get("X-CSRF-Token")).toBe("c".repeat(48));
    expect(root.querySelector(".status-title")?.textContent).toBe(
      "Sanitized bundle exported to /synthetic/export.",
    );
    expect(root.querySelector(".status")!.classList.contains("success")).toBe(true);
    fetchMock.mockResolvedValueOnce(new Response("{}"));
    root.querySelector<HTMLButtonElement>("#export-bundle")!.click();
    await flush();
    await flush();
    expect(root.querySelector(".status-title")?.textContent).toBe(
      "Sanitized bundle exported to the configured output path.",
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "BUNDLE_EXPORT_NOT_AVAILABLE" }), { status: 422 }),
    );
    root.querySelector<HTMLButtonElement>("#export-bundle")!.click();
    await flush();
    await flush();
    expect(root.querySelector(".status-code")?.textContent).toBe("BUNDLE_EXPORT_NOT_AVAILABLE");
  });
  it("clears a selected upload when starting another document", async () => {
    const root = await mountReady();
    root.querySelector<HTMLButtonElement>("#upload-tab")!.click();
    chooseModel(root);
    const input = root.querySelector<HTMLInputElement>("#source-file")!;
    let selected = [new File(["Synthetic only"], "selected.txt")];
    const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
    // jsdom has no file-picker UI. Model the platform's standard empty-value
    // setter clearing FileList; the browser acceptance repeats this with a picker.
    Object.defineProperty(input, "files", { get: () => selected });
    Object.defineProperty(input, "value", {
      get: () => nativeValue.get!.call(input),
      set: (value: string) => {
        nativeValue.set!.call(input, value);
        if (value === "") {
          selected = [];
        }
      },
    });
    input.dispatchEvent(new Event("change"));
    expect(input.files!.length).toBe(1);
    const job = "c".repeat(48);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ job_id: job })));
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "complete",
          verification: "Passed",
          receipt: {
            status: "VERIFIED",
            commit_marker: true,
            verification_passed: true,
            authorization: "NOT_ASSESSED",
          },
        }),
      ),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    expect(root.querySelector("#source-file")).toBe(input);
    expect(input.files!.length).toBe(1);
    root.querySelector<HTMLButtonElement>("#new-source")!.click();
    expect(root.querySelector<HTMLInputElement>("#source-file")!.files!.length).toBe(0);
    expect(root.querySelector<HTMLInputElement>("#source-file")!.value).toBe("");
  });
  it.each([1, 2])(
    "commits %i reviewed findings and exposes only the verified result",
    async (count) => {
      const root = await mountReady();
      chooseModel(root);
      const source = root.querySelector<HTMLTextAreaElement>("#source-text")!;
      source.value = "Synthetic review source";
      source.dispatchEvent(new Event("input"));
      root.querySelector<HTMLInputElement>('input[name="mode"][value="review"]')!.checked = true;
      const job = "e".repeat(48);
      const findings = Array.from({ length: count }, (_, index) => ({
        id: `finding-${index}`,
        source: `synthetic-${index}.txt`,
        category: "CLIENT_CONFIDENTIAL",
        text: `Synthetic passage ${index}`,
        context_before: "Before ",
        context_after: " after",
        replacement: "[CLIENT]",
        reason: "Synthetic confidentiality finding",
        confidence: 0.91,
      }));
      fetchMock.mockResolvedValueOnce(response({ status: "review", job_id: job, findings }));
      root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
      await flush();
      await flush();
      expect(root.querySelector(".status-title")!.textContent).toBe(
        `${count} finding${count === 1 ? "" : "s"} ready for review.`,
      );
      expect(root.querySelector(".status")!.classList.contains("success")).toBe(true);
      expect(root.querySelector("#download-document")).toBeNull();
      expect(
        root.querySelector("#source-text")!.closest(".card")!.classList.contains("hidden"),
      ).toBe(true);
      const choices = [...root.querySelectorAll<HTMLInputElement>(".review-choice")];
      expect(choices).toHaveLength(count);
      expect(choices.every((input) => input.checked)).toBe(true);
      expect(root.querySelector("#review-file-nav")!.classList.contains("hidden")).toBe(
        count === 1,
      );
      findings.forEach((finding, index) => {
        const group = root.querySelector(`#review-group-${index + 1}`)!;
        expect(group.querySelector("h3")!.textContent).toBe(finding.source);
        expect(group.querySelector("strong")!.textContent).toBe("CLIENT CONFIDENTIAL");
        expect(group.querySelector("blockquote")!.textContent).toBe(`Before ${finding.text} after`);
        expect(group.querySelector("code")!.textContent).toBe("[CLIENT]");
        expect(group.querySelector("details p")!.textContent).toBe(
          "Synthetic confidentiality finding Confidence: 91%.",
        );
      });
      choices[0].checked = false;
      fetchMock.mockResolvedValueOnce(response(catalog));
      root.querySelector<HTMLButtonElement>("#reload-models-button")!.click();
      await flush();
      await flush();
      expect(root.querySelector(".status-title")!.textContent).toBe(
        "Validated local models loaded.",
      );
      expect(
        [...root.querySelectorAll<HTMLInputElement>(".review-choice")].map(
          (input) => input.checked,
        ),
      ).toEqual(findings.map((_, index) => index !== 0));
      let commit!: (value: Response) => void;
      fetchMock.mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            commit = resolve;
          }),
      );
      const warnings = count === 1 ? [] : ["First synthetic warning", "Second synthetic warning"];
      fetchMock.mockResolvedValueOnce(
        response({
          status: "complete",
          verification: "Passed",
          receipt: {
            status: "VERIFIED",
            commit_marker: true,
            verification_passed: true,
            authorization: "NOT_ASSESSED",
            warnings,
            counts: { CLIENT_CONFIDENTIAL: 3, INTERNAL_STRATEGY: 2 },
            executed_model: "ollama/test-local",
            validated_endpoint: "http://127.0.0.1:11556",
          },
          downloads: {
            document: `/api/download/${job}/0`,
            removal_and_verification: `/api/download/${job}/1`,
          },
        }),
      );
      root.querySelector<HTMLButtonElement>("#apply-review")!.click();
      expect(root.querySelector(".status-title")!.textContent).toBe(
        "Applying review decisions locally…",
      );
      expect(root.querySelector<HTMLButtonElement>("#apply-review")!.disabled).toBe(true);
      expect(
        [...root.querySelectorAll<HTMLInputElement>(".review-choice")].every(
          (input) => input.disabled,
        ),
      ).toBe(true);
      const reviewCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/api/review"))!;
      expect(JSON.parse(reviewCall[1].body)).toEqual({
        job_id: job,
        decisions: Object.fromEntries(
          findings.map((finding, index) => [finding.id, index ? "replace" : "keep"]),
        ),
      });
      commit(response({}));
      await flush();
      await flush();
      expect(root.querySelector(".status-title")!.textContent).toBe(
        count === 1
          ? "Sanitization complete. Verified outputs are ready."
          : "Sanitization complete with 2 warnings.",
      );
      expect(root.querySelector(".status")!.classList.contains("success")).toBe(true);
      expect(root.querySelector(".review-choice")).toBeNull();
      expect(
        [...root.querySelectorAll(".stat-card strong")].map((node) => node.textContent),
      ).toEqual(["5", "ollama/test-local", "http://127.0.0.1:11556"]);
      expect(
        [...root.querySelectorAll(".category-card.static span")].map((node) => node.textContent),
      ).toEqual(["client confidential", "internal strategy"]);
      expect(root.querySelector("#download-document")).not.toBeNull();
      expect(root.querySelector("#download-removal_and_verification")).not.toBeNull();
      expect(root.querySelector("#export-bundle")).toBeNull();
      expect(root.textContent).toContain(
        "Download the sanitized document to show its text preview here.",
      );
    },
  );

  it.each(["reload", "sanitize"])("keeps Sanitize disabled during a pending %s", async (phase) => {
    const root = await mountReady();
    chooseModel(root);
    const source = root.querySelector<HTMLTextAreaElement>("#source-text")!;
    source.value = "Synthetic pending source";
    source.dispatchEvent(new Event("input"));
    let settle!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          settle = resolve;
        }),
    );
    root
      .querySelector<HTMLButtonElement>(
        phase === "reload" ? "#reload-models-button" : "#sanitize-button",
      )!
      .click();
    expect(root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled).toBe(true);
    expect(root.querySelector<HTMLSelectElement>("#model-select")!.value).toBe("ollama/test-local");
    expect(root.querySelector<HTMLTextAreaElement>("#source-text")!.value).toBe(
      "Synthetic pending source",
    );
    expect(root.querySelector(".status-title")!.textContent).toBe(
      phase === "reload"
        ? "Loading validated local models…"
        : "Sanitizing locally on the Mac mini…",
    );
    expect(root.querySelector(".status")!.classList.contains("processing")).toBe(true);
    if (phase === "reload") {
      expect(root.querySelector("#reload-models-button")!.textContent).toBe("Loading models…");
      expect(root.querySelector('#model-select option[value=""]')!.textContent).toBe(
        "Loading validated models…",
      );
    }
    settle(response({ error: "TEST_STOP" }, 422));
    await flush();
    await flush();
    expect(root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled).toBe(false);
  });

  it("does not let an obsolete model completion finish a newer pending load", async () => {
    const root = await mountReady();
    let oldModels!: (value: Response) => void;
    let newModels!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          oldModels = resolve;
        }),
    );
    root.querySelector<HTMLButtonElement>("#reload-models-button")!.click();
    fetchMock.mockResolvedValueOnce(response({ csrfToken: "new-session-csrf" }));
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          newModels = resolve;
        }),
    );
    root.host.setAttribute("auth-token", "new-token");
    await flush();
    await flush();
    oldModels(response(catalog));
    await flush();
    await flush();
    expect(root.querySelector("#reload-models-button")!.textContent).toBe("Loading models…");
    expect(root.querySelector('#model-select option[value=""]')!.textContent).toBe(
      "Loading validated models…",
    );
    expect(root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled).toBe(true);
    newModels(response(catalog));
    await flush();
    await flush();
    expect(root.querySelector(".status-title")!.textContent).toBe("Validated local models loaded.");
  });

  it("updates eligibility when the model is chosen last and rejects blank directory paths", async () => {
    const root = await mountReady();
    const source = root.querySelector<HTMLTextAreaElement>("#source-text")!;
    source.value = "Synthetic eligibility fixture";
    source.dispatchEvent(new Event("input"));
    expect(root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled).toBe(true);
    expect(root.querySelector('#model-select option[value=""]')!.textContent).toBe(
      "Select a validated local model",
    );
    chooseModel(root);
    expect(root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled).toBe(false);
    expect(root.querySelector("#trust-id")!.textContent).toBe("ollama/test-local");
    root.querySelector<HTMLButtonElement>("#directory-tab")!.click();
    const directory = root.querySelector<HTMLInputElement>("#source-directory")!;
    directory.value = "   ";
    directory.dispatchEvent(new Event("input"));
    expect(root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled).toBe(true);
    directory.value = "/private/tmp/synthetic";
    directory.dispatchEvent(new Event("input"));
    expect(root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled).toBe(false);
    const review = root.querySelector<HTMLInputElement>('input[name="mode"][value="review"]')!;
    review.checked = true;
    review.dispatchEvent(new Event("change"));
    expect(root.querySelector<HTMLElement>("#directory-mode-note")!.hidden).toBe(false);
  });

  it.each([{}, { models: null }, { models: [] }])(
    "fails closed on an empty model response %j",
    async (payload) => {
      const root = await mountReady();
      fetchMock.mockResolvedValueOnce(response(payload));
      root.querySelector<HTMLButtonElement>("#reload-models-button")!.click();
      await flush();
      await flush();
      expect(root.querySelector(".status-title")!.textContent).toBe(
        "No validated local models are available.",
      );
      expect(root.querySelector(".status")!.classList.contains("failure")).toBe(true);
      expect(root.querySelectorAll("#model-select option")).toHaveLength(1);
      expect(root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled).toBe(true);
    },
  );

  it("revokes a saved artifact object URL after sixty seconds", async () => {
    const root = await mountReady();
    await completePreviewFixture(root, "d".repeat(48));
    const { create, click } = previewDownloadStubs();
    vi.useFakeTimers();
    try {
      fetchMock.mockResolvedValueOnce(new Response("Synthetic receipt bytes"));
      root.querySelector<HTMLButtonElement>("#download-removal_and_verification")!.click();
      await vi.advanceTimersByTimeAsync(1);
      expect(create).toHaveBeenCalledTimes(1);
      expect(URL.revokeObjectURL).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(59_998);
      expect(URL.revokeObjectURL).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2);
      expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:preview-synthetic");
    } finally {
      vi.useRealTimers();
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it.each([
    { label: "null container", counts: null, total: "0", cards: 0 },
    { label: "primitive container", counts: "not-a-count-map", total: "0", cards: 0 },
    { label: "mixed value types", counts: { VALID: 2, INVALID: "9" }, total: "2", cards: 2 },
  ])(
    "keeps malformed receipt counts from corrupting totals: $label",
    async ({ counts, total, cards }) => {
      const root = await mountReady();
      chooseModel(root);
      const source = root.querySelector<HTMLTextAreaElement>("#source-text")!;
      source.value = "Synthetic malformed-upstream fixture";
      source.dispatchEvent(new Event("input"));
      fetchMock.mockResolvedValueOnce(response({ job_id: "d".repeat(48) }));
      fetchMock.mockResolvedValueOnce(
        response({
          status: "complete",
          verification: "Passed",
          receipt: {
            status: "VERIFIED",
            commit_marker: true,
            verification_passed: true,
            authorization: "NOT_ASSESSED",
            counts,
          },
        }),
      );
      root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
      await flush();
      await flush();
      expect(root.querySelector(".stat-card strong")!.textContent).toBe(total);
      expect(root.querySelectorAll(".category-card.static")).toHaveLength(cards);
      expect(root.querySelector(".status-title")!.textContent).toBe(
        "Sanitization complete. Verified outputs are ready.",
      );
    },
  );

  it("does not invent text for missing optional model or finding fields", async () => {
    const root = await mountReview();
    expect(root.querySelector(".review-card code")!.textContent).toBe("");
    expect(root.querySelector(".review-card blockquote")!.textContent).toBe("Synthetic");
    expect(root.querySelector(".review-card details p")!.textContent).toBe(" Confidence: 0%.");
    fetchMock.mockResolvedValueOnce(response({ models: [{ id: "ollama/identifier-only" }] }));
    root.querySelector<HTMLButtonElement>("#reload-models-button")!.click();
    await flush();
    await flush();
    const select = root.querySelector<HTMLSelectElement>("#model-select")!;
    expect(select.querySelector('option[value="ollama/identifier-only"]')!.textContent).toBe(
      "ollama/identifier-only — ",
    );
    select.value = "ollama/identifier-only";
    select.dispatchEvent(new Event("change"));
    expect(root.querySelector("#trust-provider")!.textContent).toBe("—");
  });

  it.each([false, undefined])(
    "does not offer or invent a non-exportable directory bundle (%s)",
    async (exportable) => {
      const root = await mountReady();
      root.querySelector<HTMLButtonElement>("#directory-tab")!.click();
      chooseModel(root);
      const directory = root.querySelector<HTMLInputElement>("#source-directory")!;
      directory.value = "/private/tmp/synthetic-only";
      directory.dispatchEvent(new Event("input"));
      const job = "d".repeat(48);
      fetchMock.mockResolvedValueOnce(response({ job_id: job }));
      fetchMock.mockResolvedValueOnce(
        response({
          status: "complete",
          verification: "Passed",
          bundle_exportable: exportable,
          receipt: {
            status: "VERIFIED",
            commit_marker: true,
            verification_passed: true,
            authorization: "NOT_ASSESSED",
          },
          downloads: {
            document: `/api/download/${job}/0`,
            removal_and_verification: `/api/download/${job}/1`,
          },
        }),
      );
      root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
      await flush();
      await flush();
      expect(root.querySelector("#export-bundle")).toBeNull();
      expect(root.querySelector("#download-document")!.parentElement!.textContent).toBe(
        "Download sanitized documentDownload removal and verification",
      );
    },
  );

  it("normalizes non-breaking edge whitespace before appending progress detail", async () => {
    const root = await mountReady();
    chooseModel(root);
    const source = root.querySelector<HTMLTextAreaElement>("#source-text")!;
    source.value = "Synthetic whitespace fixture";
    source.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(
      response(
        { error: "TEST_STOP", detail: "  Synthetic detail\u00a0", progress: { phase: "scan" } },
        422,
      ),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    expect(root.querySelector(".status-detail")!.textContent!.replace(/ +/g, " ")).toBe(
      "Synthetic detail Details: phase scan.",
    );
  });

  it.each([{}, { csrfToken: "" }])("reports a failed CSRF bootstrap (%j)", async (payload) => {
    fetchMock.mockResolvedValueOnce(response(payload));
    const container = document.createElement("div");
    document.body.append(container);
    render(renderDocumentSanitizerView({ basePath: "", authToken: "operator-token" }), container);
    await flush();
    await flush();
    const root = container.querySelector("openclaw-document-sanitizer")!.shadowRoot!;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".status-code")!.textContent).toBe("INVALID_UPSTREAM_SESSION");
    expect(root.querySelector(".status")!.classList.contains("failure")).toBe(true);
    expect(root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled).toBe(true);
  });

  it("rejects a synthetic stale-control submit event while the first source submission is pending", async () => {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic source";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    let finish!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const original = root.querySelector<HTMLButtonElement>("#sanitize-button")!;
    original.click();
    original.dispatchEvent(new Event("click"));
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/sanitize-text")),
    ).toHaveLength(1);
    finish(response({ error: "TEST_STOP" }, 422));
    await flush();
    await flush();
  });

  it("keeps a new submission pending when an obsolete submission finishes", async () => {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic source";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    let finishOld!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finishOld = resolve;
        }),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    fetchMock
      .mockResolvedValueOnce(response({ csrfToken: "new-csrf" }))
      .mockResolvedValueOnce(response(catalog));
    root.host.setAttribute("auth-token", "new-token");
    await flush();
    await flush();
    chooseModel(root);
    let finishNew!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finishNew = resolve;
        }),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    const status = root.querySelector("#sanitizer-status")!.textContent;
    finishOld(response({ error: "TEST_STOP" }, 422));
    await flush();
    await flush();
    expect(root.querySelector<HTMLButtonElement>("#sanitize-button")!.disabled).toBe(true);
    expect(root.querySelector("#sanitizer-status")!.textContent).toBe(status);
    finishNew(response({ error: "TEST_STOP" }, 422));
    await flush();
    await flush();
  });

  it("does not repoll a new job when an obsolete review acknowledgement arrives", async () => {
    const root = await mountReview();
    let finishOld!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finishOld = resolve;
        }),
    );
    root.querySelector<HTMLButtonElement>("#apply-review")!.click();
    fetchMock
      .mockResolvedValueOnce(response({ csrfToken: "new-csrf" }))
      .mockResolvedValueOnce(response(catalog));
    root.host.setAttribute("auth-token", "new-token");
    await flush();
    await flush();
    await completePreviewFixture(root, "b".repeat(48));
    const calls = fetchMock.mock.calls.length;
    const status = root.querySelector("#sanitizer-status")!.textContent;
    finishOld(response({ status: "complete" }));
    await flush();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(calls);
    expect(root.querySelector("#sanitizer-status")!.textContent).toBe(status);
    expect(root.querySelector("#download-document")).not.toBeNull();
  });

  it("cancels an obsolete result retry after auth changes during the polling delay", async () => {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic source";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(response({ job_id: "a".repeat(48) }));
    fetchMock.mockResolvedValueOnce(response({ error: "RESULT_NOT_READY" }, 409));
    vi.useFakeTimers();
    try {
      root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(
        fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/result/")),
      ).toHaveLength(1);
      fetchMock
        .mockResolvedValueOnce(response({ csrfToken: "new-csrf" }))
        .mockResolvedValueOnce(response(catalog));
      root.host.setAttribute("auth-token", "new-token");
      await vi.advanceTimersByTimeAsync(0);
      const status = root.querySelector("#sanitizer-status")!.textContent;
      const calls = fetchMock.mock.calls.length;
      fetchMock.mockResolvedValueOnce(response({ error: "TEST_STOP" }, 422));
      await vi.advanceTimersByTimeAsync(251);
      expect(fetchMock).toHaveBeenCalledTimes(calls);
      expect(root.querySelector("#sanitizer-status")!.textContent).toBe(status);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not save a retired artifact whose body finishes after credentials change", async () => {
    const root = await mountReady();
    await completePreviewFixture(root, "a".repeat(48));
    const { create, click } = previewDownloadStubs();
    let finishBlob!: (value: Blob) => void;
    const body = new Promise<Blob>((resolve) => {
      finishBlob = resolve;
    });
    const artifact = new Response("Synthetic retired artifact", {
      headers: { "Content-Disposition": 'attachment; filename="synthetic.sanitized.txt"' },
    });
    vi.spyOn(artifact, "blob").mockReturnValue(body);
    fetchMock.mockResolvedValueOnce(artifact);
    try {
      root.querySelector<HTMLButtonElement>("#download-document")!.click();
      await flush();
      fetchMock
        .mockResolvedValueOnce(response({ csrfToken: "new-csrf" }))
        .mockResolvedValueOnce(response(catalog));
      root.host.setAttribute("auth-token", "new-token");
      await flush();
      await flush();
      const status = root.querySelector("#sanitizer-status")!.textContent;
      finishBlob(new Blob(["Synthetic retired artifact"], { type: "text/plain" }));
      await flush();
      await flush();
      expect(create).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
      expect(root.querySelector("#sanitized-preview")).toBeNull();
      expect(root.querySelector("#sanitizer-status")!.textContent).toBe(status);
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("does not announce an obsolete bundle export after credentials change", async () => {
    const root = await mountReady();
    root.querySelector<HTMLButtonElement>("#directory-tab")!.click();
    chooseModel(root);
    root.querySelector<HTMLInputElement>("#source-directory")!.value = "/synthetic/source";
    root.querySelector<HTMLInputElement>("#source-directory")!.dispatchEvent(new Event("input"));
    const job = "b".repeat(48);
    fetchMock.mockResolvedValueOnce(response({ job_id: job })).mockResolvedValueOnce(
      response({
        status: "complete",
        verification: "Passed",
        bundle_exportable: true,
        receipt: {
          status: "VERIFIED",
          commit_marker: true,
          verification_passed: true,
          authorization: "NOT_ASSESSED",
        },
        downloads: {
          document: `/api/download/${job}/0`,
          removal_and_verification: `/api/download/${job}/1`,
        },
      }),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    let finishOld!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finishOld = resolve;
        }),
    );
    root.querySelector<HTMLButtonElement>("#export-bundle")!.click();
    fetchMock
      .mockResolvedValueOnce(response({ csrfToken: "new-csrf" }))
      .mockResolvedValueOnce(response(catalog));
    root.host.setAttribute("auth-token", "new-token");
    await flush();
    await flush();
    const status = root.querySelector("#sanitizer-status")!.textContent;
    finishOld(response({ bundle_root: "/synthetic/obsolete-export" }));
    await flush();
    await flush();
    expect(root.querySelector("#sanitizer-status")!.textContent).toBe(status);
    expect(root.textContent).not.toContain("/synthetic/obsolete-export");
  });

  it("renders an omitted optional finding text as empty rather than invented content", async () => {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic source";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(
      response({ status: "review", job_id: "a".repeat(48), findings: [{ id: "one" }] }),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    expect(root.querySelector(".review-card mark")!.textContent).toBe("");
    expect(root.querySelector(".review-card blockquote")!.textContent).toBe("");
  });

  it("rejects a non-string upstream job ID before making a result request", async () => {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic source";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    fetchMock.mockResolvedValueOnce(response({ job_id: 123 }));
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/result/")),
    ).toHaveLength(0);
    expect(root.querySelector(".status-code")!.textContent).toBe("RESULT_NOT_READY");
  });

  it("polls completion instead of inventing Review from extra upstream findings", async () => {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic source";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    const job = "a".repeat(48);
    fetchMock.mockResolvedValueOnce(response({ status: "complete", job_id: job, findings: [] }));
    fetchMock.mockResolvedValueOnce(response({ error: "TEST_STOP" }, 422));
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith(`/api/result/${job}`)),
    ).toHaveLength(1);
    expect(root.querySelector(".status-code")!.textContent).toBe("TEST_STOP");
    expect(
      root.querySelector("#apply-review")!.closest("section")!.classList.contains("hidden"),
    ).toBe(true);
  });

  it("never offers a directory export for a pasted result even if upstream advertises one", async () => {
    const root = await mountReady();
    chooseModel(root);
    root.querySelector<HTMLTextAreaElement>("#source-text")!.value = "Synthetic source";
    root.querySelector<HTMLTextAreaElement>("#source-text")!.dispatchEvent(new Event("input"));
    const job = "a".repeat(48);
    fetchMock.mockResolvedValueOnce(response({ job_id: job }));
    fetchMock.mockResolvedValueOnce(
      response({
        status: "complete",
        verification: "Passed",
        bundle_exportable: true,
        receipt: {
          status: "VERIFIED",
          commit_marker: true,
          verification_passed: true,
          authorization: "NOT_ASSESSED",
        },
        downloads: {
          document: `/api/download/${job}/0`,
          removal_and_verification: `/api/download/${job}/1`,
        },
      }),
    );
    root.querySelector<HTMLButtonElement>("#sanitize-button")!.click();
    await flush();
    await flush();
    expect(root.querySelector("#download-document")).not.toBeNull();
    expect(root.querySelector("#export-bundle")).toBeNull();
  });

  it("erases retired review metadata from memory when credentials change", async () => {
    const root = await mountReview();
    // This white-box assertion checks the explicit in-memory erasure contract.
    // Hiding the retired Review markup alone is insufficient evidence of erasure.
    const decisions = () => Reflect.get(root.host, "reviewDecisions") as Map<string, string>;
    expect(decisions().size).toBe(1);
    fetchMock
      .mockResolvedValueOnce(response({ csrfToken: "new-csrf" }))
      .mockResolvedValueOnce(response(catalog));
    root.host.setAttribute("auth-token", "new-token");
    expect(decisions().size).toBe(0);
    await flush();
    await flush();
    expect(decisions().size).toBe(0);
    expect(root.querySelector(".review-choice")).toBeNull();
  });

  it("erases the prior review metadata when starting another document", async () => {
    const root = await mountReview();
    const job = "a".repeat(48);
    fetchMock.mockResolvedValueOnce(response({ status: "complete" }));
    fetchMock.mockResolvedValueOnce(
      response({
        status: "complete",
        verification: "Passed",
        receipt: {
          status: "VERIFIED",
          commit_marker: true,
          verification_passed: true,
          authorization: "NOT_ASSESSED",
        },
        downloads: {
          document: `/api/download/${job}/0`,
          removal_and_verification: `/api/download/${job}/1`,
        },
      }),
    );
    root.querySelector<HTMLButtonElement>("#apply-review")!.click();
    await flush();
    await flush();
    const decisions = () => Reflect.get(root.host, "reviewDecisions") as Map<string, string>;
    expect(decisions().size).toBe(1);
    root.querySelector<HTMLButtonElement>("#new-source")!.click();
    expect(decisions().size).toBe(0);
    expect(root.querySelector(".review-choice")).toBeNull();
  });

  it("uses a WebKit-compatible host-scoped claw-dark foreground override", async () => {
    const root = await mountReady();
    const css = root.querySelector("style")!.textContent!;
    expect(css).not.toContain(":host-context");
    expect(css).toContain("color:var(--sanitizer-primary-foreground,var(--primary-foreground))");
    expect(baseStyles).toMatch(
      /:root\[data-theme="dark"\] openclaw-document-sanitizer \{\s*--sanitizer-primary-foreground: var\(--bg\);\s*\}/,
    );
  });
});
