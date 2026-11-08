"""Coded API errors: what they are, and the code list the frontend dictionary is checked against."""

import json
import os
from pathlib import Path

from django.test import SimpleTestCase
from ninja.errors import HttpError

from .api_errors import ApiError, api_error_codes, collect_api_error_codes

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


class ApiErrorSourceRuleTests(SimpleTestCase):
    def collect(self, source):
        return collect_api_error_codes([("sample.py", source)])

    def test_reads_plain_and_module_raises_with_their_params(self):
        self.assertEqual(self.collect(
            'raise ApiError(404, "channel_not_found", name=name)\n'
            'raise api_errors.ApiError(409, "already_added")\n'
            'raise ApiError(404, "channel_not_found", name=other)\n'
            # The field marks an input and is not wording, so the same code may name one or not.
            'raise ApiError(409, "already_added", field="email")\n'
        ), {"already_added": [], "channel_not_found": ["name"]})

    def test_refuses_raises_the_list_could_miss_or_misread(self):
        for source in (
            'raise ApiError(400, code)',
            'raise ApiError(400, "notifications.channel_not_found")',
            'raise ApiError(400, "ChannelMissing")',
            'raise ApiError(400, "invalid", **params)',
            'raise ApiError(400, "invalid", name="a")\nraise ApiError(400, "invalid")',
            'from apps.core.api_errors import ApiError as Refused',
            'class Missing(ApiError):\n    pass',
        ):
            with self.subTest(source=source), self.assertRaises(ValueError):
                self.collect(source)

    def test_is_an_http_error_so_existing_pass_through_rules_keep_it(self):
        # Rate limits and failed login counts let HttpError through and swallow or count the rest.
        self.assertIsInstance(ApiError(429, "too_many_requests"), HttpError)
