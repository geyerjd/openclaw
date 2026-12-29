import json
import pathlib
import urllib.request
import uuid
import hashlib
import re
import argparse
from local_inference_preflight import require_loaded_model

parser = argparse.ArgumentParser()
parser.add_argument("--proof-root", required=True)
parser.add_argument("--resume-existing", action="store_true")
args = parser.parse_args()
root = pathlib.Path(args.proof_root).resolve()
assert (root / ".openclaw-retention.json").is_file()
base = "http://127.0.0.1:18790"
cfg = json.loads((root / "gateway-trial-state/openclaw.json").read_text())
token = cfg["gateway"]["auth"]["token"]
assert cfg["gateway"]["port"] == 18790 and cfg["plugins"]["enabled"] is False


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def request(path, body=None, headers=None, timeout=180):
    h = {"Authorization": "Bearer " + token, "Origin": base}
    h.update(headers or {})
    req = urllib.request.Request(base + path, data=body, headers=h)
    with opener.open(req, timeout=timeout) as resp:
        return resp.read(), resp.headers


session = json.loads(request("/api/document-sanitizer/session")[0])
models = json.loads(request("/api/document-sanitizer/proxy/api/models")[0])
model = "ollama/gemma4-optimized-mtp:latest"
model_row = next(m for m in models["models"] if m["id"] == model)
assert model_row["fallback"] == "None"
assert model_row["validation"] == "Passed"
assert model_row["endpoint"] == "http://127.0.0.1:11556"
boundary = "sanitizer-" + uuid.uuid4().hex
source = (pathlib.Path(__file__).parent / "fixtures/synthetic.txt").read_bytes()
options = json.dumps(
    {
        "model": model,
        "mode": "strict",
        "categories": [
            "INTERNAL_STRATEGY",
            "FINANCIAL_BUSINESS",
            "CLIENT_CONFIDENTIAL",
            "PEOPLE_OR_HR",
            "UNRELEASED_WORK",
            "LEGAL_OR_SECURITY",
            "PERSONAL_PRIVATE",
        ],
    }
)
body = (
    f'--{boundary}\r\nContent-Disposition: form-data; name="options"\r\n\r\n{options}\r\n--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="synthetic.txt"\r\nContent-Type: text/plain\r\n\r\n'.encode()
    + source
    + f"\r\n--{boundary}--\r\n".encode()
)
if args.resume_existing:
    job_id = json.loads((root / "gateway-trial-acceptance-job.json").read_text())[
        "job_id"
    ]
else:
    require_loaded_model(opener)
    job = json.loads(
        request(
            "/api/document-sanitizer/proxy/api/sanitize-file",
            body,
            {
                "Content-Type": "multipart/form-data; boundary=" + boundary,
                "X-CSRF-Token": session["csrfToken"],
            },
        )[0]
    )
    job_id = job["job_id"]
    (root / "gateway-trial-acceptance-job.json").write_text(
        json.dumps({"job_id": job_id})
    )
assert re.fullmatch(r"[A-Za-z0-9_-]{32,128}", job_id)
result = json.loads(request("/api/document-sanitizer/proxy/api/result/" + job_id)[0])
receipt = result["receipt"]
assert result["status"] == "complete" and result["verification"] == "Passed"
assert (
    receipt["status"] == "VERIFIED"
    and receipt["mode"] == "strict"
    and receipt["commit_marker"] is True
    and receipt["verification_passed"] is True
    and receipt["authorization"] == "NOT_ASSESSED"
)
assert receipt["executed_model"] == model and receipt["executed_provider"] == "ollama"
assert receipt["local_gate_passed"] is True
assert receipt["fallback_status"] == "none" and receipt["configured_fallbacks"] == []
assert receipt["validated_endpoint"] == "http://127.0.0.1:11556"
out = root / "gateway-trial-acceptance" / job_id
out.mkdir(parents=True, exist_ok=True)
artifacts = []
for key, index, name in [
    ("document", 0, "sanitized.txt"),
    ("removal_and_verification", 1, "receipt.json"),
]:
    path = result["downloads"][key]
    assert path == f"/api/download/{job_id}/{index}"
    data, headers = request("/api/document-sanitizer/proxy" + path)
    (out / name).write_bytes(data)
    artifacts.append(
        {
            "kind": key,
            "size": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "attachment": bool(headers.get("Content-Disposition")),
        }
    )
sanitized = (out / "sanitized.txt").read_bytes()
assert sanitized != source
assert hashlib.sha256(source).hexdigest() == receipt["input_sha256"]
assert hashlib.sha256(sanitized).hexdigest() == receipt["output_sha256"]
assert json.loads((out / "receipt.json").read_text()) == receipt
for term in re.findall(rb"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", source):
    assert term not in sanitized
proof = {
    "status": "PASS",
    "boundary": "actual isolated Gateway HTTP dispatcher and real local sanitizer",
    "core_checkpoint": json.loads((root / "gateway-trial-identity.json").read_text())[
        "core_checkpoint"
    ],
    "ui_browser_acceptance": "PENDING_PERMISSION",
    "model": model,
    "endpoint": receipt["validated_endpoint"],
    "fallback_status": receipt["fallback_status"],
    "configured_fallbacks": receipt["configured_fallbacks"],
    "mode": receipt["mode"],
    "receipt_status": receipt["status"],
    "commit_marker": True,
    "verification_passed": True,
    "authorization": receipt["authorization"],
    "artifacts": artifacts,
    "synthetic_email_removed": True,
    "production_gateway_mutated": False,
}
(out / "proof.json").write_text(json.dumps(proof, indent=2) + "\n")
(root / "gateway-trial-acceptance-latest.json").write_text(
    json.dumps({"proof_file": str(out / "proof.json")})
)
print(json.dumps(proof, indent=2))
