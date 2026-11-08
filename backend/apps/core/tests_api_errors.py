"""Coded API errors: the response body and the code list the frontend dictionary is checked against."""

import json
import os
from pathlib import Path

from django.test import SimpleTestCase

from .api_errors import api_error_codes

CODES_PATH = Path(__file__).with_name("api_error_codes.json")


class ApiErrorCodeListTests(SimpleTestCase):
    def test_code_list_file_matches_the_source(self):
        codes = api_error_codes()
        if os.environ.get("UPDATE_API_ERROR_CODES"):
            CODES_PATH.write_text(json.dumps(codes, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        self.assertEqual(
            json.loads(CODES_PATH.read_text(encoding="utf-8")),
            codes,
            "api_error_codes.json is stale; rerun this test with UPDATE_API_ERROR_CODES=1",
        )

    def test_codes_already_in_use_keep_their_names(self):
        # Pages from older releases look for these exact codes.
        self.assertLessEqual({"contract_mismatch", "unknown_passkey"}, set(api_error_codes()))
