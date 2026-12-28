import { createSignal, For, onCleanup } from "solid-js";
import { createDocumentSanitizerClient } from "./document-sanitizer-client.ts";

type Model = { id: string; name: string };
function modelsFrom(value: unknown): Model[] {
  if (!value || typeof value !== "object" || !("models" in value) || !Array.isArray(value.models)) {
    throw new Error("Invalid local model list");
  }
  return value.models.map((item: unknown) => {
    if (!item || typeof item !== "object" || !("id" in item) || typeof item.id !== "string") {
      throw new Error("Invalid local model");
    }
    return {
      id: item.id,
      name: "name" in item && typeof item.name === "string" ? item.name : item.id,
    };
  });
}
function jobFrom(value: unknown): string {
  if (
    !value ||
    typeof value !== "object" ||
    !("job_id" in value) ||
    typeof value.job_id !== "string"
  ) {
    throw new Error("No sanitizer job returned");
  }
  return value.job_id;
}

export function DocumentSanitizerPrototype(props: { basePath: () => string }) {
  const abort = new AbortController();
  onCleanup(() => abort.abort());
  let client: ReturnType<typeof createDocumentSanitizerClient>;
  const [models, setModels] = createSignal<Model[]>([]);
  const [model, setModel] = createSignal("");
  const [file, setFile] = createSignal<File | undefined>();
  const [job, setJob] = createSignal("");
  const [complete, setComplete] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [status, setStatus] = createSignal(
    "Connect to load validated local models. No cloud fallback.",
  );
  async function run(work: () => Promise<void>) {
    if (busy()) {
      return;
    }
    setBusy(true);
    try {
      await work();
    } catch {
      if (!abort.signal.aborted) {
        setStatus(
          "Request failed. Check the local service and Gateway authorization. Do not retry an upload until its job state is known.",
        );
      }
    } finally {
      if (!abort.signal.aborted) {
        setBusy(false);
      }
    }
  }
  async function connect() {
    client = createDocumentSanitizerClient(props.basePath(), abort.signal);
    await client.connect();
    const rows = modelsFrom(await client.models());
    setModels(rows);
    setModel("");
    setStatus("Choose a validated local model and a file. Strict mode requires verified output.");
  }
  async function upload() {
    const selected = file();
    if (!selected || !model()) {
      return;
    }
    setComplete(false);
    setJob("");
    const id = jobFrom(await client.upload(selected, model(), "strict"));
    setJob(id);
    setStatus("Upload accepted. Check result before downloading.");
  }
  async function refresh() {
    const result = await client.result(job());
    if (!result || typeof result !== "object" || !("status" in result)) {
      throw new Error("Invalid job result");
    }
    const verified =
      result.status === "complete" &&
      "verification" in result &&
      result.verification === "Passed" &&
      "receipt" in result &&
      result.receipt !== null &&
      typeof result.receipt === "object" &&
      "commit_marker" in result.receipt &&
      result.receipt.commit_marker === true &&
      "verification_passed" in result.receipt &&
      result.receipt.verification_passed === true;
    setComplete(verified);
    setStatus(
      verified
        ? "Complete. Download the file and verification receipt."
        : "Result not complete. Check again or inspect the local service.",
    );
  }
  async function download(index: 0 | 1) {
    const blob = await client.download(job(), index);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download =
      index === 1 ? "sanitizer-receipt.json" : `sanitized-${file()?.name ?? "document"}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section aria-label="Document Sanitizer prototype">
      <h1>Document Sanitizer</h1>
      <p>Local processing only. Strict mode. Maximum file size: 25 MiB.</p>
      <button disabled={busy()} onClick={() => void run(connect)}>
        Connect local sanitizer
      </button>
      <label>
        Validated local model{" "}
        <select
          value={model()}
          disabled={busy()}
          onChange={(event) => setModel(event.currentTarget.value)}
        >
          <option value="">Choose a model</option>
          <For each={models()}>{(row) => <option value={row.id}>{row.name}</option>}</For>
        </select>
      </label>
      <label>
        Source file{" "}
        <input
          type="file"
          accept=".txt,.md,.csv,.xlsx,.docx,.eml,.pdf"
          disabled={busy()}
          onChange={(event) => setFile(event.currentTarget.files?.[0])}
        />
      </label>
      <button disabled={busy() || !model() || !file()} onClick={() => void run(upload)}>
        Sanitize in strict mode
      </button>
      <p role="status" aria-live="polite">
        {status()}
      </p>
      <button disabled={busy() || !job()} onClick={() => void run(refresh)}>
        Check result
      </button>
      <button disabled={busy() || !complete()} onClick={() => void run(() => download(0))}>
        Download sanitized file
      </button>
      <button disabled={busy() || !complete()} onClick={() => void run(() => download(1))}>
        Download verification receipt
      </button>
    </section>
  );
}
