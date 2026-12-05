"""Who may call the provider API."""

import json

from django.contrib.auth import get_user_model
from django.test import TestCase
from plot.test_client import CatalogClient as Client

from .models import ProviderConfig


class ProviderApiSecurityTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="provider-user", password="Strong-pass-123")
        self.staff = get_user_model().objects.create_user(
            username="provider-staff",
            password="Strong-pass-123",
            is_staff=True,
        )
        self.provider, _ = ProviderConfig.objects.update_or_create(
            provider_key="open-library",
            defaults={
                "display_name": "Open Library",
                "enabled": True,
                "media_types": ["book"],
                "capabilities": ["search", "details"],
            },
        )

    def staff_client(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.staff)
        client.get("/api/auth/csrf")
        return client, client.cookies["csrftoken"].value

    def patch_provider(self, client, payload, **headers):
        return client.patch("/api/providers/open-library", data=json.dumps(payload), content_type="application/json", **headers)

    def put_catalog_settings(self, client, language: str, country: str = "KR", **headers):
        payload = {"metadata_language": language, "metadata_country": country}
        return client.put("/api/providers/catalog-settings", data=json.dumps(payload), content_type="application/json", **headers)

    def test_catalog_settings_are_staff_only(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.user)
        client.get("/api/auth/csrf")
        csrf = client.cookies["csrftoken"].value
        self.assertEqual(client.get("/api/providers/catalog-settings").status_code, 403)
        self.assertEqual(self.put_catalog_settings(client, "en", HTTP_X_CSRFTOKEN=csrf).status_code, 403)

    def test_catalog_settings_keep_language_and_country_apart(self):
        client, csrf = self.staff_client()
        self.assertEqual(client.get("/api/providers/catalog-settings").json(), {"metadata_language": "ko", "metadata_country": "KR"})

        response = self.put_catalog_settings(client, "en", "KR", HTTP_X_CSRFTOKEN=csrf)

        self.assertEqual(response.json(), {"metadata_language": "en", "metadata_country": "KR"})
        self.assertEqual(client.get("/api/providers/catalog-settings").json(), response.json())

    def test_catalog_settings_outside_the_lists_or_without_csrf_are_refused(self):
        client, csrf = self.staff_client()
        self.assertEqual(self.put_catalog_settings(client, "fr", HTTP_X_CSRFTOKEN=csrf).status_code, 422)
        self.assertEqual(self.put_catalog_settings(client, "ko", "FR", HTTP_X_CSRFTOKEN=csrf).status_code, 422)
        self.assertEqual(self.put_catalog_settings(client, "en").status_code, 403)

    def test_provider_settings_are_staff_only(self):
        client = Client()
        client.force_login(self.user)
        self.assertEqual(client.get("/api/providers").status_code, 403)

        client.force_login(self.staff)
        self.assertEqual(client.get("/api/providers").status_code, 200)

    def test_update_without_csrf_is_refused(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.staff)
        self.assertEqual(self.patch_provider(client, {"settings": {"max_results": 10}}).status_code, 403)

    def test_oversized_settings_are_refused(self):
        client, csrf = self.staff_client()
        self.assertEqual(self.patch_provider(client, {"settings": {"value": "x" * 33_000}}, HTTP_X_CSRFTOKEN=csrf).status_code, 400)

    def test_credentials_are_merged_and_never_returned(self):
        self.provider.set_credentials({"api_key": "old", "access_token": "keep"})
        self.provider.save()
        client, csrf = self.staff_client()

        updated = self.patch_provider(client, {"credentials": {"api_key": "new"}}, HTTP_X_CSRFTOKEN=csrf)

        self.assertEqual(updated.status_code, 200)
        self.assertNotIn("credentials", updated.json())
        self.provider.refresh_from_db()
        self.assertEqual(self.provider.get_credentials(), {"api_key": "new", "access_token": "keep"})

    def test_credentials_can_be_cleared(self):
        self.provider.set_credentials({"api_key": "old"})
        self.provider.save()
        client, csrf = self.staff_client()

        cleared = self.patch_provider(client, {"clear_credentials": True}, HTTP_X_CSRFTOKEN=csrf)

        self.assertEqual(cleared.status_code, 200)
        self.provider.refresh_from_db()
        self.assertEqual(self.provider.get_credentials(), {})
