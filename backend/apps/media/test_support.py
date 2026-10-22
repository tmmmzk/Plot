"""A signed-in user with one book record, for tests that go through the media API."""

import json

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from plot.test_client import CatalogClient as Client, addition_request

from apps.providers.models import ProviderConfig

from .models import MediaItem, TrackingEntry


@override_settings(PLOT_IMAGE_ALLOWED_HOSTS=["example.com"])
class MediaApiTestCase(TestCase):
    def setUp(self):
        cache.clear()
        self.user = get_user_model().objects.create_user(username="media-user", password="Strong-pass-123")
        self.other_user = get_user_model().objects.create_user(username="other-user", password="Strong-pass-123")
        ProviderConfig.objects.update_or_create(
            provider_key="open-library",
            defaults={
                "display_name": "Open Library",
                "enabled": True,
                "media_types": ["book"],
                "capabilities": ["search", "details"],
                "settings": {"locale": "en"},
            },
        )
        self.media = MediaItem.objects.create(
            media_type="book",
            title="A Book",
            primary_provider="open-library",
            primary_provider_id="/works/OL1W",
            metadata={"raw": {"author_name": ["Writer"], "number_of_pages_median": 300}},
        )
        self.entry = TrackingEntry.objects.create(user=self.user, media=self.media, status="in_progress", progress=12)
        self.client = Client(enforce_csrf_checks=True)
        self.client.force_login(self.user)
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value

    def patch_entry(self, payload: dict, entry=None):
        return self.client.patch(
            f"/api/media/trackings/{(entry or self.entry).id}",
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def add_entry(self, payload: dict):
        return self.client.post(
            "/api/media/library",
            data=json.dumps(addition_request(payload)),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def record(self, response, entry_id: int | None = None) -> dict:
        """One record in a tracking change response: the one it created or changed by default."""
        entry_id = response.json()["entry_id"] if entry_id is None else entry_id
        return next(record for record in response.json()["trackings"] if record["id"] == entry_id)

    def summary(self, response, entry_id: int | None = None) -> dict:
        """One library summary in a change response, the test's own record by default."""
        entry_id = self.entry.id if entry_id is None else entry_id
        return next(summary for summary in response.json()["library"] if summary["id"] == entry_id)

    def post_json(self, path: str, payload: dict):
        return self.client.post(
            path,
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
