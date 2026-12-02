"""Coded API errors: what they are, and the code list the frontend dictionary is checked against."""

import json
import os
from importlib import import_module
from pathlib import Path

from django.apps import apps as global_apps
from django.contrib.auth import get_user_model
from django.test import Client, SimpleTestCase, TestCase
from ninja.errors import HttpError
from plot.test_client import CatalogClient

from .api_errors import ApiError, api_error_codes, collect_api_error_codes
from .models import PasskeyCredential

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


class NinjaRefusalTests(TestCase):
    """Refusals ninja raises itself are named by code, as Plot's own are."""

    def test_a_body_that_does_not_fit_its_schema_is_an_invalid_request(self):
        user = get_user_model().objects.create_user("schema-user", password="unused-password-1")
        client = Client()
        client.force_login(user)
        response = client.post("/api/notifications/channels", data="[]", content_type="application/json", HTTP_X_CSRFTOKEN="x")

        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["code"], "invalid_request")

    def test_text_the_database_cannot_store_is_an_invalid_request(self):
        user = get_user_model().objects.create_user("text-user", password="unused-password-1")
        client = CatalogClient()
        client.force_login(user)
        # A NUL in a JSON body and in a query, and half of a character a JSON escape spells.
        responses = (
            client.post("/api/media/lists", data=json.dumps({"title": "a\x00b"}), content_type="application/json"),
            client.get("/api/media/library/page", {"q": "a\x00b"}),
            client.post("/api/media/lists", data='{"title": "a\\ud800"}', content_type="application/json"),
        )
        for response in responses:
            with self.subTest(response=response):
                self.assertEqual((response.status_code, response.json()["code"]), (422, "invalid_request"))

    def test_a_request_without_a_session_asks_to_sign_in(self):
        # A plain session check and the catalog's own, which also checks the page's release.
        for response in (Client().get("/api/auth/me"), Client().get("/api/media/library?media_id=1")):
            self.assertEqual(response.status_code, 401)
            self.assertEqual(response.json()["code"], "authentication_required")

    def test_a_missing_csrf_token_is_named_as_plots_own_check(self):
        user = get_user_model().objects.create_user("csrf-user", password="unused-password-1")
        client = Client(enforce_csrf_checks=True)
        client.force_login(user)
        response = client.post("/api/notifications/channels", data="{}", content_type="application/json")

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["code"], "csrf_failed")


class UnnamedPasskeyMigrationTests(TestCase):
    def test_the_saved_default_name_is_dropped_and_others_kept(self):
        user = get_user_model().objects.create_user("passkey-user", password="unused-password-1")
        default = PasskeyCredential.objects.create(user=user, credential_id=b"a", public_key=b"k", name="내 패스키")
        named = PasskeyCredential.objects.create(user=user, credential_id=b"b", public_key=b"k", name="노트북")

        import_module("apps.core.migrations.0019_passkey_name_blank").unname_default_passkeys(global_apps, None)

        self.assertEqual(
            dict(PasskeyCredential.objects.values_list("id", "name")),
            {default.id: "", named.id: "노트북"},
        )
