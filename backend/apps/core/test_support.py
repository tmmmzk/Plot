"""A signed-in user with a CSRF token, for tests that go through the account and settings API."""

import io
import json

from PIL import Image
from django.contrib.auth import get_user_model
from django.test import TestCase
from plot.test_client import CatalogClient as Client


def make_image_bytes(image_format: str = "PNG", size: tuple[int, int] = (480, 320)) -> bytes:
    output = io.BytesIO()
    Image.new("RGB", size, (37, 112, 186)).save(output, format=image_format)
    return output.getvalue()


def refused_field(response) -> tuple[int, str]:
    """The status of a refused request and the one field it names, as a coded error or a field message."""
    body = response.json()
    return response.status_code, body["field"] if "code" in body else body["detail"][0]["loc"][-1]


class SettingsApiTestCase(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="settings-user",
            email="settings@example.com",
            password="Initial-pass-123",
        )
        self.client = Client(enforce_csrf_checks=True)
        self.client.force_login(self.user)
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value

    def patch(self, path: str, payload: dict):
        return self.client.patch(
            path,
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def post(self, path: str, payload: dict):
        return self.client.post(
            path,
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
