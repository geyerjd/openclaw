import { html } from "lit";
import { t } from "../../i18n/index.ts";
import {
  escapeSanitizerHtml as escapeHtml,
  fetchSanitizerResource,
  sanitizerDownloadPath,
  sanitizerResultReady,
  jsonSanitizerSubmission,
  fileSanitizerSubmission,
  artifactFilename,
  safeSanitizerText as safeText,
  readSanitizerPreview,
} from "./document-sanitizer-transport.ts";

export type DocumentSanitizerViewProps = {
  basePath: string;
  authToken: string | null;
};

type SourceKind = "paste" | "upload" | "directory" | "review";
type DraftControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type DraftState = { control: DraftControl; value: string; checked: boolean };
type StatusTone = "muted" | "success" | "failure" | "processing";
type ModelRow = {
  id: string;
  name?: string;
  provider?: string;
  endpoint?: string;
  validation?: string;
  fallback?: string;
};
type ReviewItem = {
  id?: string;
  source?: string;
  category?: string;
  text?: string;
  replacement?: string;
  context_before?: string;
  context_after?: string;
  reason?: string;
  confidence?: number;
};
type SanitizerError = Error & {
  code?: string;
  detail?: string;
  displayMessage?: string;
};

const ACCEPT_LABEL = ".txt, .md, .csv, .xlsx, .docx, .eml, .pdf";
const ACCEPT_VALUE =
  ".txt,.md,.csv,.xlsx,.docx,.eml,.pdf,text/plain,text/markdown,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document,message/rfc822,application/pdf";
const ERROR_HELP: Record<string, string> = {
  INVALID_FINDING:
    "The local model returned an invalid finding. Try again or choose another validated local model.",
  INVALID_RESPONSE_SCHEMA: "The local model response did not match the required format.",
  MALFORMED_SEMANTIC_RESPONSE:
    "The local model returned invalid finding positions or malformed data.",
  AGENT_TIMEOUT: "The local model did not finish in time.",
  SCAN_BUSY: "Another local scan is already running. Retry after it finishes.",
  IMAGE_CONTENT_PRESENT:
    "This file contains an image or scanned page. Only text-extractable documents are supported for automatic sanitization.",
  PDF_TEXT_NOT_EXTRACTABLE: "This PDF does not contain extractable text.",
  EMAIL_ATTACHMENT_PRESENT:
    "This email includes inline or embedded content that needs human review.",
  ENCRYPTED_OR_SIGNED_CONTENT: "Encrypted or signed content cannot be reconstructed safely.",
  PDF_REPLACEMENT_DOES_NOT_FIT: "A replacement token would damage the PDF layout.",
  SEMANTIC_PASS_BUDGET_EXHAUSTED:
    "Semantic sanitization did not converge within the allowed pass budget.",
  SEMANTIC_RESIDUAL_FINDINGS:
    "Semantic sanitization still found sensitive spans after the last replacement pass.",
  REVIEW_RESCAN_FINDINGS_UNRESOLVED:
    "Review keep decisions left unexpected sensitive spans on the rescan.",
  UNSAFE_RECONSTRUCTION:
    "The sanitized file could not be reconstructed without changing its protected structure.",
  LOCAL_SERVER_UNREACHABLE: "The local sanitizer service on this computer could not be reached.",
  BAD_SERVER_RESPONSE: "The local sanitizer service returned an unexpected response.",
  REQUEST_FAILED: "The local sanitizer service returned an unexpected error.",
  REQUEST_FORBIDDEN:
    "The sanitizer session lost authorization, usually because the service restarted. Refresh and retry.",
  RESULT_NOT_READY: "The result is still being committed locally.",
  BUNDLE_EXPORT_NOT_AVAILABLE: "This result does not support bundle export.",
  INVALID_SOURCE: "The selected source could not be opened safely.",
  INVALID_DIRECTORY_SOURCE: "Enter an existing directory on the Mac mini.",
  MODEL_NOT_FOUND:
    "The selected model is no longer eligible. Reload the validated model list and choose again.",
  SANITIZATION_FAILED: "The run did not pass safety verification.",
};

function progressSummary(progress: unknown): string {
  if (!progress || typeof progress !== "object") {
    return "";
  }
  const safe = progress as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof safe.first_failed_source === "string" && safe.first_failed_source) {
    parts.push(`file ${safe.first_failed_source}`);
  }
  if (typeof safe.first_error === "string" && safe.first_error) {
    parts.push(`error ${safe.first_error}`);
  }
  if (typeof safe.phase === "string" && safe.phase) {
    parts.push(`phase ${safe.phase}`);
  }
  if (typeof safe.semantic_pass_count === "number") {
    parts.push(`pass ${safe.semantic_pass_count}`);
  }
  if (typeof safe.residual_findings === "number") {
    parts.push(`residual ${safe.residual_findings}`);
  }
  return parts.length ? ` Details: ${parts.join(", ")}.` : "";
}

function defineDocumentSanitizerElement() {
  if (customElements.get("openclaw-document-sanitizer")) {
    return;
  }

  class OpenClawDocumentSanitizer extends HTMLElement {
    static get observedAttributes() {
      return ["base-path", "auth-token"];
    }

    private shadow = this.attachShadow({ mode: "open" });
    private models: ModelRow[] = [];
    private modelsLoading = false;
    private csrfToken: string | null = null;
    private statusMessage = "Load a model and choose a source to begin.";
    private statusCode: string | null = null;
    private statusDetail = "";
    private statusTone: StatusTone = "muted";
    private sourceKind: SourceKind = "paste";
    private resultSourceKind: Exclude<SourceKind, "review"> = "paste";
    private jobId: string | null = null;
    private loading = false;
    private reviewItems: ReviewItem[] = [];
    private reviewDecisions = new Map<string, string>();
    private resultPayload: Record<string, unknown> | null = null;
    private connected = false;
    private sessionEpoch = 0;
    private retiredSessionResult = false;
    private inlinePreview: { text: string; truncated: boolean } | null = null;
    private previewResolved = false;
    private errorFocusPending = false;

    connectedCallback() {
      this.connected = true;
      this.render();
      void this.bootstrap();
    }

    disconnectedCallback() {
      this.connected = false;
      this.sessionEpoch += 1;
    }

    attributeChangedCallback(_name: string, previous: string | null, next: string | null) {
      if (this.connected && previous !== next) {
        void this.bootstrap();
      }
    }

    private currentSession(epoch: number) {
      return this.connected && this.sessionEpoch === epoch;
    }
    private assertCurrentSession(epoch: number) {
      if (!this.currentSession(epoch)) {
        throw new Error("SESSION_CHANGED");
      }
    }
    private beginSession() {
      this.sessionEpoch += 1;
      this.retiredSessionResult ||= this.jobId !== null;
      this.csrfToken = null;
      this.models = [];
      this.modelsLoading = false;
      this.loading = false;
      this.jobId = null;
      this.resultPayload = null;
      this.reviewItems = [];
      this.reviewDecisions.clear();
      this.inlinePreview = null;
      this.previewResolved = false;
      if (this.sourceKind === "review") {
        this.sourceKind = this.resultSourceKind;
      }
      return this.sessionEpoch;
    }
    private showError(error: unknown, epoch: number) {
      if (this.currentSession(epoch)) {
        const renderedError = this.errorText(error);
        this.setStatus(renderedError.message, "failure", renderedError);
      }
    }

    private get basePath() {
      return this.getAttribute("base-path") ?? "";
    }

    private get authToken() {
      const value = this.getAttribute("auth-token");
      return value && value.trim() ? value.trim() : null;
    }

    private selectedModel() {
      const select = this.shadow.querySelector<HTMLSelectElement>("#model-select");
      return this.models.find((item) => item.id === select?.value) ?? null;
    }

    private selectedCategories() {
      return Array.from(
        this.shadow.querySelectorAll<HTMLInputElement>(".category-input:checked"),
      ).map((input) => input.value);
    }

    private protectedTerms() {
      const raw = this.shadow.querySelector<HTMLTextAreaElement>("#protected-terms")?.value ?? "";
      return raw
        .split(/\r?\n/u)
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 32);
    }

    private optionsPayload() {
      const mode =
        this.shadow.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value ??
        "strict";
      const failurePolicy =
        this.shadow.querySelector<HTMLInputElement>('input[name="failure-policy"]:checked')
          ?.value ?? "continue_on_failure";
      return {
        model: this.selectedModel()?.id ?? "",
        mode,
        protected_terms: this.protectedTerms(),
        categories: this.selectedCategories(),
        failure_policy: failurePolicy,
      };
    }

    private setStatus(
      message: string,
      tone: StatusTone,
      options?: { code?: string | null; detail?: string },
    ) {
      this.statusMessage = message;
      this.statusCode = this.statusText(options?.code, null);
      this.statusDetail = this.statusText(options?.detail, "");
      this.statusTone = tone;
      this.errorFocusPending = tone === "failure";
      this.render();
    }

    private statusText<T extends string | null>(
      value: string | null | undefined,
      fallback: T,
    ): string | T {
      return value?.trim() || fallback;
    }

    private errorText(error: unknown) {
      if (error instanceof Error) {
        const safeError = error as SanitizerError;
        const code = safeError.code?.trim() || safeError.message.trim() || "REQUEST_FAILED";
        return {
          code,
          detail: safeError.detail?.trim() ?? "",
          message:
            safeError.displayMessage?.trim() || ERROR_HELP[code] || ERROR_HELP.SANITIZATION_FAILED,
        };
      }
      return {
        code: "REQUEST_FAILED",
        detail: "",
        message: "The local sanitizer service could not be reached.",
      };
    }

    private async requestJson(path: string, init?: RequestInit) {
      let response: Response;
      try {
        response = await fetchSanitizerResource(this.basePath, this.authToken, path, init);
      } catch {
        const error = new Error("LOCAL_SERVER_UNREACHABLE") as SanitizerError;
        error.code = "LOCAL_SERVER_UNREACHABLE";
        throw error;
      }
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        detail?: string;
        progress?: Record<string, unknown>;
      };
      if (!response.ok) {
        throw this.responseError(payload);
      }
      return payload;
    }

    private responseError(payload: {
      error?: string;
      message?: string;
      detail?: string;
      progress?: Record<string, unknown>;
    }) {
      const code = payload.error || "REQUEST_FAILED";
      const error = new Error(code) as SanitizerError;
      error.code = code;
      error.displayMessage = payload.message?.trim() || undefined;
      error.detail = this.responseDetail(payload);
      return error;
    }
    private responseDetail(payload: { detail?: string; progress?: Record<string, unknown> }) {
      return [payload.detail?.trim() || "", progressSummary(payload.progress)]
        .filter(Boolean)
        .join(" ")
        .trim();
    }

    private async loadModels(options?: { onBootstrap?: boolean }) {
      const epoch = this.sessionEpoch;
      this.modelsLoading = true;
      if (!options?.onBootstrap) {
        this.setStatus("Loading validated local models…", "processing");
      } else {
        this.render();
      }
      try {
        const payload = (await this.requestJson("/api/document-sanitizer/proxy/api/models")) as {
          models?: ModelRow[];
        };
        this.assertCurrentSession(epoch);
        this.modelsLoaded(payload.models);
      } catch (error) {
        this.modelsFailed(error, epoch, options?.onBootstrap);
      } finally {
        if (this.currentSession(epoch)) {
          this.modelsLoading = false;
          this.render();
        }
      }
    }
    private modelsLoaded(models: ModelRow[] | undefined) {
      this.models = Array.isArray(models) ? models : [];
      this.setStatus(
        this.models.length ? this.modelsReadyMessage() : "No validated local models are available.",
        this.models.length ? "success" : "failure",
      );
    }
    private modelsFailed(error: unknown, epoch: number, onBootstrap?: boolean) {
      if (!this.currentSession(epoch)) {
        return;
      }
      if (onBootstrap) {
        this.setStatus(
          "Validated models could not be loaded yet. The page is ready, and you can retry when needed.",
          "muted",
        );
      } else {
        this.showError(error, epoch);
      }
    }
    private modelsReadyMessage() {
      return this.retiredSessionResult
        ? "Session changed. Previous results were retired. Source draft preserved; sanitize again."
        : "Validated local models loaded.";
    }

    private updateActionState() {
      const button = this.shadow.querySelector<HTMLButtonElement>("#sanitize-button");
      if (!button) {
        return;
      }
      const hasModel = Boolean(this.selectedModel());
      const hasSource =
        this.sourceKind === "paste"
          ? Boolean(this.shadow.querySelector<HTMLTextAreaElement>("#source-text")?.value.trim())
          : this.sourceKind === "directory"
            ? Boolean(
                this.shadow.querySelector<HTMLInputElement>("#source-directory")?.value.trim(),
              )
            : Boolean(this.shadow.querySelector<HTMLInputElement>("#source-file")?.files?.length);
      button.disabled =
        this.loading || this.modelsLoading || !this.csrfToken || !hasModel || !hasSource;
      this.updateTrustCard();
    }

    private updateTrustCard() {
      const model = this.selectedModel();
      const write = (id: string, value: string) => {
        const node = this.shadow.querySelector<HTMLElement>(`#${id}`);
        if (node) {
          node.textContent = value;
        }
      };
      write("trust-id", model?.id ?? "Not selected");
      write("trust-provider", model?.provider ?? "—");
      write("trust-endpoint", model?.endpoint ?? "—");
      write("trust-validation", model?.validation ?? "Pending");
      write("trust-fallback", model?.fallback ?? "None");
    }

    private bindButton(id: string, listener: () => void | Promise<void>) {
      this.shadow.querySelector<HTMLButtonElement>(id)?.addEventListener("click", listener);
    }

    private handleFormInput = () => this.updateActionState();
    private handleFormChange = () => {
      this.updateDirectoryReviewHint();
      this.updateActionState();
    };

    private bindControls() {
      for (const tab of ["paste", "upload", "directory"] as const) {
        this.bindButton(`#${tab}-tab`, () => {
          this.sourceKind = tab;
          this.render();
        });
      }
      this.shadow
        .querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
          "input, textarea, select",
        )
        .forEach((element) => {
          element.addEventListener("input", this.handleFormInput);
          element.addEventListener("change", this.handleFormChange);
        });
      const dropZone = this.shadow.querySelector<HTMLElement>("#drop-zone");
      dropZone?.addEventListener("dragover", (event) => {
        event.preventDefault();
        dropZone.classList.add("dragging");
      });
      dropZone?.addEventListener("dragleave", (event) => {
        const related = (event as DragEvent).relatedTarget;
        if (!(related instanceof Node) || !dropZone.contains(related)) {
          dropZone.classList.remove("dragging");
        }
      });
      dropZone?.addEventListener("drop", (event) => {
        event.preventDefault();
        dropZone.classList.remove("dragging");
        const files = (event as DragEvent).dataTransfer?.files;
        if (files?.length) {
          const input = this.shadow.querySelector<HTMLInputElement>("#source-file");
          if (input) {
            input.files = files;
          }
          this.updateActionState();
        }
      });
      this.bindButton("#sanitize-button", () => {
        void this.sanitize();
      });
      this.bindButton("#reload-models-button", () => {
        void this.loadModels();
      });
      this.bindButton("#select-all-findings", () => {
        this.shadow.querySelectorAll<HTMLInputElement>(".review-choice").forEach((input) => {
          input.checked = true;
        });
      });
      this.bindButton("#deselect-all-findings", () => {
        this.shadow.querySelectorAll<HTMLInputElement>(".review-choice").forEach((input) => {
          input.checked = false;
        });
      });
      this.bindButton("#apply-review", () => {
        void this.submitReview();
      });
      this.bindButton("#copy-receipt", async () => {
        const text = this.shadow.querySelector<HTMLElement>("#receipt-full")?.textContent ?? "";
        await navigator.clipboard.writeText(text);
        this.setStatus("Removal and verification receipt copied.", "success");
      });
      this.bindButton("#export-bundle", () => {
        void this.exportBundle();
      });
      this.bindResultControls();
      this.updateDirectoryReviewHint();
      this.updateActionState();
    }

    private bindResultControls() {
      this.bindButton("#new-source", () => {
        this.clearSourceDraft();
        this.inlinePreview = null;
        this.previewResolved = false;
        this.resultPayload = null;
        this.reviewItems = [];
        this.reviewDecisions.clear();
        this.jobId = null;
        this.sourceKind = this.resultSourceKind;
        this.setStatus("Choose a source to begin another local sanitization.", "muted");
      });
      for (const key of ["document", "removal_and_verification"] as const) {
        this.bindButton(`#download-${key}`, () => {
          void this.downloadArtifact(key);
        });
      }
    }

    private updateDirectoryReviewHint() {
      const hint = this.shadow.querySelector<HTMLElement>("#directory-mode-note");
      const reviewChecked = this.shadow.querySelector<HTMLInputElement>(
        'input[name="mode"][value="review"]',
      )?.checked;
      if (hint) {
        hint.hidden = !(this.sourceKind === "directory" && reviewChecked);
      }
    }

    private async bootstrap() {
      const epoch = this.beginSession();
      if (!this.authToken) {
        this.setStatus(t("documentSanitizer.missingToken"), "failure");
        return;
      }
      this.setStatus("Loading local sanitizer session…", "processing");
      try {
        const session = (await this.requestJson("/api/document-sanitizer/session")) as {
          csrfToken?: string;
        };
        this.assertCurrentSession(epoch);
        this.csrfToken = typeof session.csrfToken === "string" ? session.csrfToken : null;
        if (!this.csrfToken) {
          throw new Error("INVALID_UPSTREAM_SESSION");
        }
        this.setStatus("Load a model and choose a source to begin.", "muted");
      } catch (error) {
        this.showError(error, epoch);
        return;
      }
      void this.loadModels({ onBootstrap: true });
      this.render();
    }

    private sourceValue(selector: string) {
      return (
        this.shadow.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)?.value ?? ""
      );
    }
    private uploadSubmission(options: Record<string, unknown>, csrf: string) {
      const file = this.shadow.querySelector<HTMLInputElement>("#source-file")?.files?.[0];
      return fileSanitizerSubmission(file, options, csrf);
    }
    private prepareSubmission() {
      const options = this.optionsPayload();
      const csrf = this.csrfToken ?? "";
      if (this.sourceKind === "paste") {
        return jsonSanitizerSubmission(
          "sanitize-text",
          { ...options, text: this.sourceValue("#source-text") },
          csrf,
        );
      }
      if (this.sourceKind === "directory") {
        return jsonSanitizerSubmission(
          "sanitize-directory",
          { ...options, path: this.sourceValue("#source-directory").trim() },
          csrf,
        );
      }
      return this.uploadSubmission(options, csrf);
    }
    private async acceptSubmission(payload: Record<string, unknown>) {
      this.jobId = typeof payload.job_id === "string" ? payload.job_id : null;
      if (payload.status !== "review" || !Array.isArray(payload.findings)) {
        await this.waitForResult();
        return;
      }
      this.reviewItems = payload.findings as ReviewItem[];
      this.reviewDecisions = new Map(
        this.reviewItems.map((item) => [String(item.id ?? ""), "replace"]),
      );
      this.resultPayload = null;
      this.sourceKind = "review";
      this.setStatus(
        `${this.reviewItems.length} finding${this.reviewItems.length === 1 ? "" : "s"} ready for review.`,
        "success",
      );
    }
    private async sanitize() {
      const epoch = this.sessionEpoch;
      if (this.loading) {
        return;
      }
      if (!this.csrfToken) {
        this.setStatus(t("documentSanitizer.missingToken"), "failure");
        return;
      }
      try {
        const submission = this.prepareSubmission();
        this.retiredSessionResult = false;
        this.resultPayload = null;
        this.loading = true;
        this.resultSourceKind = this.sourceKind === "review" ? "paste" : this.sourceKind;
        this.setStatus("Sanitizing locally on the Mac mini…", "processing");
        const payload = await this.requestJson(submission.path, submission.init);
        this.assertCurrentSession(epoch);
        await this.acceptSubmission(payload as Record<string, unknown>);
      } catch (error) {
        this.showError(error, epoch);
      }
      this.finishLoading(epoch);
    }
    private finishLoading(epoch: number) {
      if (this.currentSession(epoch)) {
        this.loading = false;
        this.render();
      }
    }

    private async submitReview() {
      const epoch = this.sessionEpoch;
      if (this.loading || !this.csrfToken || !this.jobId) {
        return;
      }
      const decisions = Object.fromEntries(
        Array.from(this.shadow.querySelectorAll<HTMLInputElement>(".review-choice")).map(
          (input) => [input.dataset.findingId ?? "", input.checked ? "replace" : "keep"],
        ),
      );
      this.reviewDecisions = new Map(Object.entries(decisions));
      this.loading = true;
      this.setStatus("Applying review decisions locally…", "processing");
      try {
        await this.requestJson("/api/document-sanitizer/proxy/api/review", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": this.csrfToken,
          },
          body: JSON.stringify({ job_id: this.jobId, decisions }),
        });
        this.assertCurrentSession(epoch);
        await this.waitForResult();
      } catch (error) {
        this.showError(error, epoch);
      }
      this.finishLoading(epoch);
    }

    private async waitForResult() {
      const epoch = this.sessionEpoch;
      const jobId = this.jobId;
      if (!jobId) {
        throw new Error("RESULT_NOT_READY");
      }
      for (let attempt = 0; attempt < 60; attempt += 1) {
        this.assertCurrentSession(epoch);
        try {
          const result = await this.requestJson(
            `/api/document-sanitizer/proxy/api/result/${jobId}`,
          );
          this.assertCurrentSession(epoch);
          if (!sanitizerResultReady(result as Record<string, unknown>)) {
            throw new Error("SANITIZATION_FAILED");
          }
          this.resultPayload = result as Record<string, unknown>;
          this.reviewItems = [];
          this.sourceKind = this.resultSourceKind;
          this.setResultStatus();
          return;
        } catch (error) {
          if (!this.isResultPending(error)) {
            throw error;
          }
          await new Promise((resolve) => {
            window.setTimeout(resolve, 250);
          });
        }
      }
      throw new Error("RESULT_NOT_READY");
    }

    private previewResponse(response: Response, key: "document" | "removal_and_verification") {
      return this.resultSourceKind === "paste" && key === "document" ? response.clone() : null;
    }
    private async loadInlinePreview(response: Response | null, jobId: string | null) {
      if (!response) {
        return;
      }
      try {
        this.commitInlinePreview(jobId, await readSanitizerPreview(response));
      } catch {
        this.commitInlinePreview(jobId, null);
      }
    }
    private commitInlinePreview(
      jobId: string | null,
      preview: { text: string; truncated: boolean } | null,
    ) {
      if (jobId !== this.jobId) {
        return;
      }
      this.inlinePreview = preview;
      this.previewResolved = true;
      this.render();
    }

    private isResultPending(error: unknown) {
      return error instanceof Error && error.message === "RESULT_NOT_READY";
    }

    private setResultStatus() {
      const receipt = this.receipt();
      if (receipt?.status === "PARTIAL") {
        this.setStatus(
          "Partial sanitization complete. Review the warnings before using these outputs.",
          "muted",
        );
        return;
      }
      const warnings = Array.isArray(receipt?.warnings) ? receipt.warnings.length : 0;
      this.setStatus(this.verifiedStatus(warnings), "success");
    }
    private verifiedStatus(warnings: number) {
      if (!warnings) {
        return "Sanitization complete. Verified outputs are ready.";
      }
      return `Sanitization complete with ${warnings} warning${warnings === 1 ? "" : "s"}.`;
    }
    private reviewCheckedAttribute(id: string) {
      return this.reviewDecisions.get(id) === "keep" ? "" : "checked";
    }

    private receipt() {
      const value = this.resultPayload?.receipt;
      return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
    }

    private downloadPath(key: "document" | "removal_and_verification") {
      return sanitizerDownloadPath(this.resultPayload, this.jobId, key);
    }

    private async downloadArtifact(key: "document" | "removal_and_verification") {
      const epoch = this.sessionEpoch;
      const jobId = this.jobId;
      const path = this.downloadPath(key);
      if (!path) {
        return;
      }
      try {
        const response = await fetchSanitizerResource(this.basePath, this.authToken, path);
        if (!response.ok) {
          throw new Error("REQUEST_FAILED");
        }
        const preview = this.previewResponse(response, key);
        const blob = await response.blob();
        this.assertCurrentSession(epoch);
        void this.loadInlinePreview(preview, jobId);
        const link = document.createElement("a");
        const url = URL.createObjectURL(blob);
        link.href = url;
        link.download = artifactFilename(response, key);
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } catch (error) {
        this.showError(error, epoch);
      }
    }

    private async exportBundle() {
      const epoch = this.sessionEpoch;
      if (!this.csrfToken || !this.jobId) {
        return;
      }
      try {
        const value = (await this.requestJson("/api/document-sanitizer/proxy/api/export-bundle", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": this.csrfToken,
          },
          body: JSON.stringify({ job_id: this.jobId }),
        })) as { bundle_root?: string };
        this.assertCurrentSession(epoch);
        this.setStatus(
          `Sanitized bundle exported to ${value.bundle_root ?? "the configured output path"}.`,
          "success",
        );
      } catch (error) {
        this.showError(error, epoch);
      }
    }

    private sourceCardClass() {
      return this.sourceKind === "review" || this.resultPayload ? "hidden" : "";
    }
    private sourceTabClass(kind: SourceKind) {
      return this.sourceKind === kind ? "active" : "";
    }
    private sourceInputClass(kind: SourceKind) {
      return this.sourceKind === kind ? "" : "hidden";
    }
    private modelLoadingLabel() {
      return this.modelsLoading ? "Loading models…" : "Load validated models";
    }
    private modelPrompt() {
      if (this.modelsLoading) {
        return "Loading validated models…";
      }
      return this.models.length
        ? "Select a validated local model"
        : "Load validated models to continue";
    }

    private renderSourcePanel() {
      const modelOptions = this.models
        .map(
          (model) =>
            `<option value="${safeText(model.id, "")}">${safeText(model.id, "")} — ${safeText(model.provider, "")}</option>`,
        )
        .join("");
      return `
        <section class="card ${this.sourceCardClass()}">
          <div class="section-title">1. Choose a source</div>
          <p class="muted">Drafts stay in memory only. Reloading or leaving this page discards the draft. Download both outputs before leaving.</p>
          <div class="tab-row" role="group" aria-label="Source type">
            <button id="paste-tab" aria-pressed="${this.sourceKind === "paste"}" class="${this.sourceTabClass("paste")}" type="button">Paste</button>
            <button id="upload-tab" aria-pressed="${this.sourceKind === "upload"}" class="${this.sourceTabClass("upload")}" type="button">Upload</button>
            <button id="directory-tab" aria-pressed="${this.sourceKind === "directory"}" class="${this.sourceTabClass("directory")}" type="button">Directory</button>
          </div>
          <div class="source-panel ${this.sourceInputClass("paste")}">
            <label for="source-text">Text to sanitize <span class="muted" aria-hidden="true">(required, up to 25 MiB UTF-8)</span></label>
            <textarea required id="source-text" data-gramm="false" data-gramm_editor="false" data-enable-grammarly="false" spellcheck="false" autocomplete="off" rows="9" maxlength="26214400" placeholder="Paste text here"></textarea>
          </div>
          <div class="source-panel ${this.sourceInputClass("upload")}">
            <div id="drop-zone" class="drop-zone">
              <label for="source-file"><strong>Drop one file here</strong><span>or choose a document (${ACCEPT_LABEL}; 25 MiB maximum)</span></label>
              <input required id="source-file" type="file" accept="${ACCEPT_VALUE}">
            </div>
            <p class="muted">PDF files must contain extractable text. Images, attachments, encrypted content, and unsupported structures fail safely.</p>
          </div>
          <div class="source-panel ${this.sourceInputClass("directory")}">
            <label for="source-directory">Directory path to sanitize <span class="muted" aria-hidden="true">(required)</span></label>
            <input required id="source-directory" type="text" spellcheck="false" placeholder="/Users/admin/Documents/Project Folder">
            <p class="muted">The sanitizer recursively scans supported files, preserves relative paths, and keeps execution on the Mac mini.</p>
            <div class="section-title minor">Directory failure policy</div>
            <div class="choice-list">
              <label class="choice-card"><input type="radio" name="failure-policy" value="continue_on_failure" checked><span class="choice-copy"><strong>Continue on failure</strong><small>Keep processing remaining files and report mixed results.</small></span></label>
              <label class="choice-card"><input type="radio" name="failure-policy" value="fail_fast"><span class="choice-copy"><strong>Fail fast</strong><small>Stop the batch on the first blocked or failed file.</small></span></label>
            </div>
            <p id="directory-mode-note" class="muted" hidden>Directory review groups findings by source file so you can work through one document at a time.</p>
          </div>
          <div class="section-title">2. Sanitization mode</div>
          <div class="choice-list">
            <label class="choice-card"><input type="radio" name="mode" value="strict" checked><span class="choice-copy"><strong>Strict</strong><small>Fail the whole document if anything cannot be sanitized safely.</small></span></label>
            <label class="choice-card"><input type="radio" name="mode" value="partial"><span class="choice-copy"><strong>Partial</strong><small>Use loud placeholders for unsupported content and continue.</small></span></label>
            <label class="choice-card"><input type="radio" name="mode" value="review"><span class="choice-copy"><strong>Review</strong><small>Choose Keep or Replace for each semantic finding.</small></span></label>
          </div>
          <label for="protected-terms">Protected terms <span class="muted">(optional, up to 32, one per line)</span></label>
          <p class="muted">Add terms the scanner may not recognize. They stay local to this job.</p>
          <textarea id="protected-terms" data-gramm="false" data-gramm_editor="false" data-enable-grammarly="false" spellcheck="false" autocomplete="off" rows="3" placeholder="Project codename"></textarea>
          <div class="section-title">3. Semantic categories</div>
          <div class="always-scanned">
            <strong>Always scanned</strong>
            <p class="muted">Private keys, API keys, credit cards, US SSNs, protected terms, email addresses, and phone numbers.</p>
          </div>
          <div class="category-grid">
            ${[
              [
                "INTERNAL_STRATEGY",
                "Internal strategy",
                "Non-public goals, priorities, decisions, or plans.",
              ],
              [
                "FINANCIAL_BUSINESS",
                "Financial business",
                "Revenue, pricing, budgets, forecasts, rates, or targets.",
              ],
              [
                "CLIENT_CONFIDENTIAL",
                "Client confidential",
                "Customer identities, needs, results, or engagement details.",
              ],
              [
                "PEOPLE_OR_HR",
                "People / HR",
                "Hiring, performance, responsibilities, workload, or conflict.",
              ],
              [
                "UNRELEASED_WORK",
                "Unreleased work",
                "Unannounced products, launches, codenames, or internal projects.",
              ],
              [
                "LEGAL_OR_SECURITY",
                "Legal or security",
                "Contracts, disputes, access grants, incidents, or vulnerabilities.",
              ],
              [
                "PERSONAL_PRIVATE",
                "Personal private",
                "Medical, family, address, identity, or other non-public personal info.",
              ],
            ]
              .map(
                ([value, title, subtitle]) =>
                  `<label class="category-card"><input class="category-input" type="checkbox" value="${value}" checked><strong>${title}</strong><span>${subtitle}</span></label>`,
              )
              .join("")}
          </div>
          <div class="section-title">4. Approved local model</div>
          <div class="toolbar">
            <label for="model-select">Validated model <span class="muted" aria-hidden="true">(required)</span></label>
            <button id="reload-models-button" type="button">${this.modelLoadingLabel()}</button>
          </div>
          <select required id="model-select">
            <option value="">${this.modelPrompt()}</option>
            ${modelOptions}
          </select>
          <div class="trust-card">
            <div><span>Exact model ID</span><strong id="trust-id">Not selected</strong></div>
            <div><span>Provider</span><strong id="trust-provider">—</strong></div>
            <div><span>Numeric endpoint</span><strong id="trust-endpoint">—</strong></div>
            <div><span>Validation</span><strong id="trust-validation">Pending</strong></div>
            <div><span>Fallback</span><strong id="trust-fallback">None</strong></div>
          </div>
          <button id="sanitize-button" class="primary" type="button">Sanitize locally</button>
        </section>
      `;
    }

    private groupedReviewSections() {
      const grouped = new Map<string, ReviewItem[]>();
      for (const item of this.reviewItems) {
        const key = String(item.source ?? "Current document");
        if (!grouped.has(key)) {
          grouped.set(key, []);
        }
        grouped.get(key)?.push(item);
      }
      return Array.from(grouped.entries());
    }

    private renderReviewPanel() {
      const sections = this.groupedReviewSections();
      return `
        <section class="card ${this.reviewItems.length ? "" : "hidden"}">
          <div class="section-title">Review findings</div>
          <p class="muted">Choose which passages to replace. All findings are selected by default.</p>
          <div class="toolbar">
            <button id="select-all-findings" type="button"${this.loading ? " disabled" : ""}>Select all</button>
            <button id="deselect-all-findings" type="button"${this.loading ? " disabled" : ""}>Deselect all</button>
          </div>
          <div id="review-file-nav" class="review-file-nav ${sections.length > 1 ? "" : "hidden"}">
            ${sections
              .map(
                ([source], index) =>
                  `<a class="button-link" href="#review-group-${index + 1}">${escapeHtml(source)}</a>`,
              )
              .join("")}
          </div>
          <div class="review-list">
            ${sections
              .map(
                ([source, items], index) => `
                  <section class="review-group" id="review-group-${index + 1}">
                    <h3>${escapeHtml(source)}</h3>
                    ${items
                      .map((item) => {
                        const id = String(item.id ?? "");
                        const confidence = Math.round(Number(item.confidence ?? 0) * 100);
                        return `
                          <article class="review-card">
                            <div class="review-head">
                              <strong>${safeText(item.category, "UNKNOWN").replaceAll("_", " ")}</strong>
                              <label><input class="review-choice" data-finding-id="${escapeHtml(id)}" type="checkbox" ${this.reviewCheckedAttribute(id)}${this.loading ? " disabled" : ""}> Replace</label>
                            </div>
                            <small>Text to replace</small>
                            <blockquote><span>${safeText(item.context_before, "")}</span><mark>${safeText(item.text, "")}</mark><span>${safeText(item.context_after, "")}</span></blockquote>
                            <p class="muted">Replace with <code>${safeText(item.replacement, "")}</code></p>
                            <details>
                              <summary>Why this was flagged</summary>
                              <p>${safeText(item.reason, "")} Confidence: ${confidence}%.</p>
                            </details>
                          </article>
                        `;
                      })
                      .join("")}
                  </section>
                `,
              )
              .join("")}
          </div>
          <button id="apply-review" class="primary" type="button"${this.loading ? " disabled" : ""}>Apply decisions</button>
        </section>
      `;
    }

    private receiptCounts(receipt: Record<string, unknown>) {
      return receipt.counts && typeof receipt.counts === "object"
        ? (receipt.counts as Record<string, number>)
        : {};
    }
    private renderCounts(counts: Record<string, number>) {
      if (!Object.keys(counts).length) {
        return "";
      }
      return `<div class="category-grid">${Object.entries(counts)
        .map(
          ([key, value]) =>
            `<div class="category-card static"><span>${escapeHtml(key.replaceAll("_", " ").toLowerCase())}</span><strong>${escapeHtml(value)}</strong></div>`,
        )
        .join("")}</div>`;
    }
    private renderBundleAction() {
      if (this.resultSourceKind !== "directory") {
        return "";
      }
      return this.resultPayload?.bundle_exportable
        ? `<button id="export-bundle" type="button">Export sanitized bundle</button>`
        : "";
    }
    private renderResultActions() {
      const documentDownload = this.downloadPath("document");
      const receiptDownload = this.downloadPath("removal_and_verification");
      return `<div class="toolbar">${documentDownload ? `<button id="download-document" class="primary" type="button">Download sanitized document</button>` : ""}${receiptDownload ? `<button id="download-removal_and_verification" type="button">Download removal and verification</button>` : ""}${this.renderBundleAction()}</div>`;
    }
    private renderInlineResult() {
      if (this.resultSourceKind !== "paste") {
        return "";
      }
      if (!this.previewResolved) {
        return `<p class="muted">Download the sanitized document to show its text preview here.</p>`;
      }
      if (!this.inlinePreview) {
        return `<p class="muted">Preview unavailable. Download the sanitized document to inspect it.</p>`;
      }
      const notice = this.inlinePreview.truncated
        ? " Preview is limited to 64 KiB. Download for the complete text."
        : "";
      return `<p class="muted">Sanitized text preview.${notice}</p><pre id="sanitized-preview">${escapeHtml(this.inlinePreview.text)}</pre>`;
    }
    private receiptModel(receipt: Record<string, unknown>) {
      return safeText(receipt.executed_model ?? receipt.selected_model, "Unknown");
    }
    private receiptEndpoint(receipt: Record<string, unknown>) {
      return safeText(receipt.validated_endpoint ?? receipt.selected_endpoint, "Unknown");
    }
    private renderResultPanel() {
      const receipt = this.receipt();
      if (!receipt) {
        return "";
      }
      const counts = this.receiptCounts(receipt);
      const total = Object.values(counts).reduce(
        (sum, value) => sum + (typeof value === "number" ? value : 0),
        0,
      );
      return `
        <section class="card">
          <div class="eyebrow successish">${safeText(receipt.status, "VERIFIED")}</div>
          <div class="section-title">Sanitized outputs are ready</div>
          <p class="muted">Execution stayed on the Mac mini. This Control UI surface is the native operator workspace.</p>
          <div class="result-grid">
            <div class="stat-card"><span>Total findings</span><strong>${escapeHtml(total)}</strong></div>
            <div class="stat-card"><span>Model</span><strong>${this.receiptModel(receipt)}</strong></div>
            <div class="stat-card"><span>Endpoint</span><strong>${this.receiptEndpoint(receipt)}</strong></div>
          </div>
          ${this.renderCounts(counts)}
          ${this.renderResultActions()}
          ${this.renderInlineResult()}
          <div class="toolbar">
            <button id="copy-receipt" type="button">Copy receipt</button>
            <button id="new-source" type="button">Sanitize another document</button>
          </div>
          <pre id="receipt-full">${escapeHtml(JSON.stringify(receipt, null, 2))}</pre>
        </section>`;
    }

    private draftControls() {
      return Array.from(
        this.shadow.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
          '#source-text, #source-file, #source-directory, #protected-terms, #model-select, .category-input, input[name="mode"], input[name="failure-policy"]',
        ),
      );
    }
    private draftKey(control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
      return control.id || `${control.name}:${control.value}`;
    }
    private captureDraft() {
      return new Map(
        this.draftControls().map((control) => [
          this.draftKey(control),
          {
            control,
            value: control.value,
            checked: control instanceof HTMLInputElement ? control.checked : false,
          },
        ]),
      );
    }
    private restoreDraftControl(
      control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
      previous: DraftState,
    ) {
      if (control instanceof HTMLInputElement && previous.control instanceof HTMLInputElement) {
        control.checked = previous.checked;
        if (control.type === "file") {
          control.replaceWith(previous.control);
          return;
        }
      }
      control.value = previous.value;
    }
    private restoreDraft(draft: Map<string, DraftState>) {
      for (const control of this.draftControls()) {
        const previous = draft.get(this.draftKey(control));
        if (previous) {
          this.restoreDraftControl(control, previous);
        }
      }
    }
    private clearSourceDraft() {
      for (const id of ["source-text", "source-file", "source-directory", "protected-terms"]) {
        const control = this.shadow.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`);
        if (control) {
          control.value = "";
        }
      }
    }

    private restoreFocus(id: string | undefined) {
      if (this.errorFocusPending) {
        this.errorFocusPending = false;
        this.shadow.getElementById("sanitizer-status")?.focus();
        return;
      }
      if (id) {
        this.shadow.getElementById(id)?.focus({ preventScroll: true });
      }
    }

    private captureReviewChoices() {
      if (this.sourceKind !== "review") {
        return;
      }
      for (const input of this.shadow.querySelectorAll<HTMLInputElement>(".review-choice")) {
        this.reviewDecisions.set(input.dataset.findingId ?? "", input.checked ? "replace" : "keep");
      }
    }
    private render() {
      this.captureReviewChoices();
      const draft = this.captureDraft();
      const focusedId = this.shadow.activeElement?.id;
      this.shadow.innerHTML = `
        <style>
          :host { display:block; min-width:0; max-width:100%; }
          .panel-stack { display:grid; grid-template-columns:minmax(0,1fr); min-width:0; gap:16px; }
          .panel-stack > *, .category-grid > *, .result-grid > *, .trust-card > div { min-width:0; }
          .card { background:var(--panel-bg,var(--card,#171b23)); border:1px solid var(--border-color,var(--border,rgba(255,255,255,.08))); border-radius:18px; padding:18px; color:var(--text-color,var(--text,#f5f7fb)); box-shadow:var(--shadow-sm,0 10px 30px rgba(0,0,0,.12)); }
          .hero { display:grid; gap:8px; }
          .eyebrow { font-size:12px; text-transform:uppercase; letter-spacing:.08em; color:var(--accent,#f38ba8); }
          .eyebrow.successish { color:var(--ok,#7dd3a0); }
          h2, h3 { margin:0; }
          h2 { font-size:28px; }
          p, blockquote { margin:0; }
          .muted { color:var(--muted-color,var(--muted,#a5afc1)); }
          .status { display:grid; gap:8px; padding:14px 16px; border-radius:16px; font-size:14px; line-height:1.45; border:1px solid color-mix(in srgb, var(--border, rgba(255,255,255,.12)) 80%, transparent); background:color-mix(in srgb, var(--bg-elevated,#1d2430) 84%, transparent); color:var(--text,#f5f7fb); }
          .status.muted { background:color-mix(in srgb, var(--bg-elevated,#1d2430) 84%, transparent); }
          .status.success { background:color-mix(in srgb, var(--ok-subtle, rgba(34,197,94,.18)) 86%, transparent); color:var(--text-strong); border-color:color-mix(in srgb, var(--ok,#7dd3a0) 30%, transparent); }
          .status.failure { background:linear-gradient(135deg, color-mix(in srgb, var(--danger,#ef4444) 18%, var(--card,#171b23)) 0%, color-mix(in srgb, var(--danger,#ef4444) 8%, var(--card,#171b23)) 100%); color:var(--text-strong); border-color:color-mix(in srgb, var(--danger,#ef4444) 42%, var(--border, rgba(255,255,255,.12))); box-shadow:inset 0 1px 0 color-mix(in srgb, white 10%, transparent); }
          .status.processing { background:color-mix(in srgb, var(--accent-subtle, rgba(59,130,246,.16)) 88%, transparent); color:var(--text,#dbeafe); border-color:color-mix(in srgb, var(--accent,#60a5fa) 30%, transparent); }
          .status:focus { outline:2px solid var(--ring); outline-offset:2px; }
          .status-head { display:flex; gap:10px; align-items:center; justify-content:space-between; flex-wrap:wrap; }
          .status-title { font-weight:700; color:inherit; }
          .status.failure .status-title { color:inherit; }
          .status-code { font:600 12px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace; padding:4px 8px; border-radius:999px; border:1px solid currentColor; opacity:.95; background:color-mix(in srgb, currentColor 10%, transparent); }
          .status.failure .status-code { color:inherit; opacity:1; background:color-mix(in srgb, currentColor 10%, transparent); }
          .status-detail { color:inherit; opacity:.92; }
          .status.failure .status-detail { color:inherit; opacity:1; }
          .section-title { font-size:18px; font-weight:700; margin:0 0 10px; }
          .section-title.minor { font-size:15px; margin-top:8px; }
          .tab-row, .toolbar { display:flex; gap:10px; flex-wrap:wrap; }
          .choice-list { display:grid; gap:10px; }
          .choice-card, .category-card, .review-card, .stat-card, .trust-card > div { background:color-mix(in srgb, var(--card,#171b23) 90%, var(--bg-elevated,#1d2430) 10%); border:1px solid color-mix(in srgb, var(--border, rgba(255,255,255,.08)) 80%, transparent); border-radius:14px; padding:14px; color:var(--text-color,var(--text,#f5f7fb)); }
          .choice-card { display:flex; align-items:flex-start; gap:14px; cursor:pointer; transition:border-color .15s ease, background .15s ease, transform .15s ease; }
          .choice-card:hover { border-color:color-mix(in srgb, var(--accent,#f38ba8) 30%, var(--border, rgba(255,255,255,.08)) 70%); background:color-mix(in srgb, var(--accent-subtle, rgba(243,139,168,.12)) 22%, var(--card,#171b23) 78%); transform:translateY(-1px); }
          .choice-card input[type="radio"] { margin:2px 0 0; width:16px; height:16px; accent-color:var(--accent,#f38ba8); flex:0 0 auto; }
          .choice-copy { display:grid; gap:4px; min-width:0; }
          .choice-copy small, .category-card span { display:block; color:var(--muted-color,var(--muted,#a5afc1)); margin-top:0; }
          button, .button-link, select, input, textarea { font:inherit; }
          button, .button-link { min-height:44px; border-radius:12px; border:1px solid var(--border-color,var(--border,rgba(255,255,255,.12))); background:var(--bg-elevated,#222938); color:inherit; padding:10px 14px; text-decoration:none; cursor:pointer; }
          button.primary, .button-link.primary { background:var(--accent,#d5546d); border-color:var(--accent,#d5546d); color:var(--sanitizer-primary-foreground,var(--primary-foreground)); }
          button.active { background:color-mix(in srgb, var(--accent-subtle, rgba(243,139,168,.14)) 48%, var(--bg-elevated,#30384a) 52%); border-color:var(--accent,#f38ba8); }
          button:disabled { opacity:.55; cursor:not-allowed; }
          label { display:grid; gap:6px; font-size:14px; }
          textarea, input, select { width:100%; background:color-mix(in srgb, var(--card,#171b23) 88%, var(--bg-elevated,#1d2430) 12%); color:inherit; border:1px solid color-mix(in srgb, var(--border, rgba(255,255,255,.12)) 85%, transparent); border-radius:12px; padding:10px 12px; box-sizing:border-box; }
          textarea { resize:vertical; min-height:96px; }
          .source-panel.hidden, .card.hidden, .hidden { display:none; }
          .category-grid, .result-grid, .trust-card { display:grid; gap:10px; grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr)); }
          .category-grid { max-width:980px; }
          .trust-card { max-width:980px; }
          .trust-card > div { display:grid; gap:4px; }
          .trust-card strong { min-width:0; overflow-wrap:anywhere; }
          select { min-width:0; max-width:100%; }
          .category-card strong { display:block; }
          .category-card.static { display:grid; gap:6px; }
          .review-list { display:grid; gap:14px; }
          .review-group { display:grid; gap:10px; }
          .review-head { display:flex; justify-content:space-between; gap:12px; align-items:center; }
          blockquote, pre, code { background:color-mix(in srgb, var(--card,#171b23) 88%, var(--bg-elevated,#1d2430) 12%); border-radius:14px; }
          blockquote { padding:12px; overflow:auto; word-break:break-word; }
          code, pre { padding:2px 6px; }
          pre { white-space:pre-wrap; word-break:break-word; padding:12px; overflow:auto; }
          .stat-card { display:grid; gap:4px; }
          .stat-card strong { font-size:20px; word-break:break-word; }
          .always-scanned { margin-bottom:10px; }
          .drop-zone { display:grid; gap:8px; padding:14px; border:1px dashed color-mix(in srgb, var(--border, rgba(255,255,255,.2)) 85%, transparent); border-radius:14px; background:color-mix(in srgb, var(--card,#171b23) 82%, var(--bg-elevated,#1d2430) 18%); }
          .drop-zone.dragging { border-color:var(--accent,#f38ba8); background:color-mix(in srgb, var(--accent-subtle, rgba(243,139,168,.16)) 28%, var(--card,#171b23) 72%); }
          @media (max-width: 720px) {
            h2 { font-size:24px; }
            .card { padding:14px; border-radius:16px; }
            .tab-row { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); }
            .choice-card { align-items:flex-start; }
            .category-grid, .result-grid, .trust-card { grid-template-columns:minmax(0,1fr); }
          }
        </style>
        <section class="panel-stack" aria-label="${t("documentSanitizer.ariaLabel")}">
          <section class="card hero">
            <div class="eyebrow">${t("documentSanitizer.eyebrow")}</div>
            <h2>${t("documentSanitizer.title")}</h2>
            <p class="muted">${t("documentSanitizer.description")}</p>
            <p class="muted">${t("documentSanitizer.hostHint")}</p>
          </section>
          <div id="sanitizer-status" tabindex="-1" class="status ${this.statusTone}" role="${this.statusTone === "failure" ? "alert" : "status"}" aria-live="${this.statusTone === "failure" ? "assertive" : "polite"}">
            <div class="status-head">
              <span class="status-title">${escapeHtml(this.statusMessage)}</span>
              ${this.statusCode ? `<span class="status-code">${escapeHtml(this.statusCode)}</span>` : ""}
            </div>
            ${this.statusDetail ? `<div class="status-detail">${escapeHtml(this.statusDetail)}</div>` : ""}
          </div>
          ${this.renderSourcePanel()}
          ${this.renderReviewPanel()}
          ${this.renderResultPanel()}
        </section>
      `;
      this.restoreDraft(draft);
      this.bindControls();
      this.restoreFocus(focusedId);
    }
  }

  customElements.define("openclaw-document-sanitizer", OpenClawDocumentSanitizer);
}

defineDocumentSanitizerElement();

export function renderDocumentSanitizerView(props: DocumentSanitizerViewProps) {
  return html`
    <openclaw-document-sanitizer
      base-path=${props.basePath}
      auth-token=${props.authToken ?? ""}
    ></openclaw-document-sanitizer>
  `;
}
