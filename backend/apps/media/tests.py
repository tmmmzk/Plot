import json
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import Client, TestCase, override_settings

from apps.providers.models import ProviderConfig
from apps.providers.search import ProviderSearchResult

from .models import MediaItem, TrackingEntry


class MediaApiTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = get_user_model().objects.create_user(username="media-user", password="Strong-pass-123")
        self.other_user = get_user_model().objects.create_user(username="other-user", password="Strong-pass-123")
        self.provider, _ = ProviderConfig.objects.update_or_create(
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

    def patch_entry(self, payload: dict):
        return self.client.patch(
            f"/api/media/library/{self.entry.id}",
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def add_entry(self, payload: dict):
        return self.client.post(
            "/api/media/library",
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    @patch("apps.media.api.fetch_provider_detail")
    def test_book_detail_enriches_edition_and_syncs_page_total(self, fetch_detail):
        fetch_detail.return_value = {
            "_work": {"title": "A Book", "description": {"value": "Description"}, "subjects": ["Fiction"]},
            "_edition": {
                "title": "A Book",
                "number_of_pages": 321,
                "publishers": ["Publisher"],
                "publish_date": "2022",
                "isbn_13": ["9780000000001"],
            },
        }
        response = self.client.get(f"/api/media/library/{self.entry.id}")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["page_count"], 321)
        self.assertEqual(payload["total"], 321)
        self.assertEqual(payload["progress_unit"], "page")
        self.assertEqual(payload["creators"], ["Writer"])
        self.assertEqual(payload["publishers"], ["Publisher"])

        self.entry.refresh_from_db()
        self.assertEqual(self.entry.total, 321)
        self.assertIn("detail_refreshed_at", self.entry.media.metadata)

    @override_settings(TRACKIT_METADATA_RETRY_SECONDS=300)
    @patch("apps.media.api.fetch_provider_detail", return_value={})
    def test_failed_detail_refresh_uses_retry_cooldown(self, fetch_detail):
        first = self.client.get(f"/api/media/library/{self.entry.id}")
        second = self.client.get(f"/api/media/library/{self.entry.id}")
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(fetch_detail.call_count, 1)
        self.media.refresh_from_db()
        self.assertIn("detail_refresh_failed_at", self.media.metadata)

    def test_entries_are_isolated_per_user(self):
        other_client = Client()
        other_client.force_login(self.other_user)
        response = other_client.get(f"/api/media/library/{self.entry.id}")
        self.assertEqual(response.status_code, 404)

    def test_existing_shared_media_is_not_overwritten_by_add_payload(self):
        response = self.add_entry(
            {
                "provider_key": "open-library",
                "provider_id": "/works/OL1W",
                "media_type": "book",
                "title": "Tampered title",
                "poster_url": "https://example.com/tampered.jpg",
                "raw": {"author_name": ["Someone else"], "number_of_pages_median": 1},
            }
        )
        self.assertEqual(response.status_code, 200)
        self.media.refresh_from_db()
        self.assertEqual(self.media.title, "A Book")
        self.assertEqual(self.media.metadata["raw"]["author_name"], ["Writer"])
        self.assertEqual(self.media.metadata["raw"]["number_of_pages_median"], 300)

    def test_provider_ids_are_scoped_by_media_type(self):
        ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={
                "display_name": "TMDB",
                "enabled": True,
                "media_types": ["movie", "tv"],
                "capabilities": ["search", "details"],
            },
        )
        base = {
            "provider_key": "tmdb",
            "provider_id": "42",
            "poster_url": "https://example.com/poster.jpg",
            "raw": {},
        }
        movie = self.add_entry({**base, "media_type": "movie", "title": "A Movie"})
        television = self.add_entry({**base, "media_type": "tv", "title": "A Series"})
        self.assertEqual(movie.status_code, 200)
        self.assertEqual(television.status_code, 200)
        self.assertNotEqual(movie.json()["media_id"], television.json()["media_id"])
        self.assertEqual(MediaItem.objects.filter(primary_provider="tmdb", primary_provider_id="42").count(), 2)

    def test_add_rejects_invalid_year_and_url(self):
        base = {
            "provider_key": "open-library",
            "provider_id": "/works/OL2W",
            "media_type": "book",
            "title": "Another Book",
            "raw": {},
        }
        self.assertEqual(self.add_entry({**base, "year": -1}).status_code, 400)
        self.assertEqual(self.add_entry({**base, "poster_url": "javascript:alert(1)"}).status_code, 400)

    def test_tracking_validation_rejects_invalid_ranges(self):
        response = self.patch_entry({"score": float("nan")})
        self.assertEqual(response.status_code, 400)

        response = self.patch_entry({"total": 10, "progress": 50})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["progress"], 10)

        response = self.patch_entry({"status": "completed", "total": 24, "progress": 5})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["progress"], 24)

        response = self.patch_entry({"started_on": "2025-02-02", "finished_on": "2025-01-01"})
        self.assertEqual(response.status_code, 400)

    def test_unknown_dates_are_persisted_and_block_automatic_dates(self):
        response = self.patch_entry(
            {
                "status": "completed",
                "started_on_unknown": True,
                "finished_on_unknown": True,
            }
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["started_on_unknown"])
        self.assertTrue(response.json()["finished_on_unknown"])
        self.assertIsNone(response.json()["started_on"])
        self.assertIsNone(response.json()["finished_on"])

    @patch("apps.media.api.fetch_provider_structure")
    def test_structure_endpoint_is_scoped_to_the_users_entry(self, fetch_structure):
        fetch_structure.return_value = {
            "kind": "editions",
            "provider": "open-library",
            "selected_group": "",
            "groups": [],
            "items": [],
            "related": [],
        }
        response = self.client.get(f"/api/media/library/{self.entry.id}/structure")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["kind"], "editions")

        other_client = Client()
        other_client.force_login(self.other_user)
        self.assertEqual(other_client.get(f"/api/media/library/{self.entry.id}/structure").status_code, 404)

    @patch("apps.media.api.fetch_provider_detail")
    def test_metadata_refresh_forces_provider_fetch(self, fetch_detail):
        fetch_detail.return_value = {
            "_work": {"title": "Refreshed Book"},
            "_edition": {"number_of_pages": 360},
        }
        response = self.client.post(
            f"/api/media/library/{self.entry.id}/refresh",
            data="{}",
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["title"], "Refreshed Book")
        self.assertEqual(response.json()["total"], 360)
        fetch_detail.assert_called_once_with("open-library", "/works/OL1W", "book", force=True)

    def test_search_rejects_invalid_media_type_before_provider_calls(self):
        with patch("apps.media.api.search_enabled_providers") as search:
            response = self.client.get("/api/media/search", {"query": "book", "media_type": "invalid"})
        self.assertEqual(response.status_code, 400)
        search.assert_not_called()

    def test_search_results_include_normalized_preview_metadata(self):
        result = ProviderSearchResult(
            provider_key="open-library",
            provider_name="Open Library",
            provider_id="/works/OL2W",
            media_type="book",
            title="Preview Book",
            raw={"author_name": ["Writer"], "number_of_pages_median": 240},
        )
        with patch("apps.media.api.search_enabled_providers", return_value=([result], [])):
            response = self.client.get("/api/media/search", {"query": "preview", "media_type": "book"})
        self.assertEqual(response.status_code, 200)
        metadata = response.json()["results"][0]["metadata"]
        self.assertEqual(metadata["creators"], ["Writer"])
        self.assertEqual(metadata["page_count"], 240)

    @patch("apps.media.api.fetch_provider_detail")
    def test_catalog_detail_returns_normalized_provider_metadata(self, fetch_detail):
        fetch_detail.return_value = {
            "_work": {"description": "Preview description", "subjects": ["Fiction"]},
            "_edition": {"number_of_pages": 275},
        }
        response = self.client.get(
            "/api/media/catalog/detail",
            {"provider_key": "open-library", "provider_id": "/works/OL2W", "media_type": "book"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["metadata"]["description"], "Preview description")
        self.assertEqual(response.json()["metadata"]["page_count"], 275)

    def test_tracking_can_be_recreated_from_media_after_last_entry_is_deleted(self):
        deleted = self.client.delete(
            f"/api/media/library/{self.entry.id}",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(deleted.status_code, 200)
        recreated = self.client.post(
            f"/api/media/items/{self.media.id}/trackings",
            data=json.dumps({"status": "planned", "repeats": 2}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(recreated.status_code, 200)
        self.assertEqual(recreated.json()["media_id"], self.media.id)
        self.assertEqual(recreated.json()["repeats"], 2)

    @override_settings(TRACKIT_SEARCH_REQUESTS_PER_MINUTE=1)
    def test_search_is_rate_limited_per_user(self):
        with patch("apps.media.api.search_enabled_providers", return_value=([], [])):
            first = self.client.get("/api/media/search", {"query": "first", "media_type": "book"})
            second = self.client.get("/api/media/search", {"query": "second", "media_type": "book"})
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 429)

    def test_unsafe_request_requires_csrf(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.user)
        response = client.patch(
            f"/api/media/library/{self.entry.id}",
            data=json.dumps({"progress": 2}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)
