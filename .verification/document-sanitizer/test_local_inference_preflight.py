import io
import json
import unittest
from unittest.mock import Mock

from local_inference_preflight import require_loaded_model


class LocalInferencePreflightTests(unittest.TestCase):
    def test_accepts_only_exact_preloaded_model(self):
        opener = Mock()
        response = io.BytesIO(json.dumps({"models": [{"name": "gemma4-optimized-mtp:latest"}]}).encode())
        opener.open.return_value = response
        require_loaded_model(opener)
        opener.open.assert_called_once_with("http://127.0.0.1:11556/api/ps", timeout=5)

    def test_rejects_missing_multiple_wrong_and_malformed_state(self):
        states = [None, [], [{"name": "gemma4:26b"}], [{"name": "gemma4-optimized-mtp:latest"}] * 2, [None]]
        for models in states:
            with self.subTest(models=models):
                opener = Mock()
                opener.open.return_value = io.BytesIO(json.dumps({"models": models}).encode())
                with self.assertRaises(RuntimeError):
                    require_loaded_model(opener)
                self.assertEqual(opener.open.call_count, 1)

    def test_rejects_oversized_response(self):
        opener = Mock()
        opener.open.return_value = io.BytesIO(b" " * 65_537)
        with self.assertRaisesRegex(RuntimeError, "LOCAL_MODEL_STATE_TOO_LARGE"):
            require_loaded_model(opener)

    def test_probe_failure_is_not_a_fallback(self):
        opener = Mock()
        opener.open.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            require_loaded_model(opener)
        self.assertEqual(opener.open.call_count, 1)


if __name__ == "__main__":
    unittest.main()
