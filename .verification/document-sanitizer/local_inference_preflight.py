"""Read-only admission for this exact local-AI acceptance fixture."""

import json


def require_loaded_model(opener):
    with opener.open("http://127.0.0.1:11556/api/ps", timeout=5) as response:
        body = response.read(65_537)
    if len(body) > 65_536:
        raise RuntimeError("LOCAL_MODEL_STATE_TOO_LARGE")
    models = json.loads(body).get("models")
    if not isinstance(models, list) or len(models) != 1:
        raise RuntimeError("LOCAL_MODEL_STATE_NOT_EXCLUSIVE")
    if not isinstance(models[0], dict) or models[0].get("name") != "gemma4-optimized-mtp:latest":
        raise RuntimeError("LOCAL_MODEL_CHANGED_NO_IMPLICIT_SWITCH")
