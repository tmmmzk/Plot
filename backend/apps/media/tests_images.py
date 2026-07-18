import tempfile
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import Client, TestCase, override_settings

from apps.providers.models import ProviderConfig
from apps.providers.search import ProviderSearchResult

from .images import (
    DownloadedImage,
    ImageFetchError,
    clear_proxy_image_cache,
    public_image_url,
    unwrap_proxy_image_url,
)
from .models import MediaItem, TrackingEntry


class ImageDeliveryTests(TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.settings_override = override_settings(
            PLOT_IMAGE_ROOT=Path(self.temporary_directory.name),
            PLOT_IMAGE_ALLOWED_HOSTS=["images.example.com"],
            PLOT_IMAGE_PROXY_CACHE_SECONDS=3600,
            PLOT_IMAGE_BROWSER_CACHE_SECONDS=600,
            PLOT_IMAGE_PROXY_CACHE_MAX_BYTES=10_000_000,
        )
        self.settings_override.enable()
        self.user = get_user_model().objects.create_user(
            username="image-user",
            password="Strong-pass-123",
        )
        self.other_user = get_user_model().objects.create_user(
            username="other-image-user",
            password="Strong-pass-123",
        )
        self.client = Client()
        self.client.force_login(self.user)

    def tearDown(self):
        self.settings_override.disable()
        self.temporary_directory.cleanup()

    @staticmethod
    def downloaded(content: bytes = b"cached-image") -> DownloadedImage:
        return DownloadedImage(content=content, content_type="image/jpeg", extension=".jpg")

    @patch("apps.media.images._download_remote_image")
    def test_signed_proxy_is_private_authenticated_and_cached(self, download):
        download.return_value = self.downloaded()
        source = "https://images.example.com/posters/one.jpg"
        path = public_image_url(source)

        self.assertEqual(public_image_url(source), path)
        anonymous = Client().get(path)
        first = self.client.get(path)
        first_content = b"".join(first.streaming_content)
        second = self.client.get(path)
        second_content = b"".join(second.streaming_content)

        self.assertEqual(anonymous.status_code, 401)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first_content, b"cached-image")
        self.assertEqual(second_content, b"cached-image")
        self.assertEqual(first["Cache-Control"], "private, max-age=600")
        self.assertEqual(first["Cross-Origin-Resource-Policy"], "same-origin")
        self.assertEqual(download.call_count, 1)
        self.assertEqual(unwrap_proxy_image_url(path), source)

        accelerated = self.client.get(path, HTTP_X_PLOT_IMAGE_ACCEL="1")
        self.assertEqual(accelerated.status_code, 200)
        self.assertTrue(accelerated["X-Accel-Redirect"].startswith("/_protected_images/cache/"))

    @patch("apps.media.images._download_remote_image")
    def test_proxy_rejects_invalid_sources_before_signing_and_tampering(self, download):
        allowed_path = public_image_url("https://images.example.com/poster.jpg")
        invalid_sources = [
            "http://images.example.com/poster.jpg",
            "https://not-allowed.example/poster.jpg",
            "https://cdn.images.example.com/poster.jpg",
            "https://[",
            "https://images.example.com:invalid/poster.jpg",
            "https://user@images.example.com/poster.jpg",
            "https://127.0.0.1/poster.jpg",
            "//images.example.com/poster.jpg",
        ]

        self.assertEqual(self.client.get(f"{allowed_path}tampered").status_code, 404)
        for source in invalid_sources:
            with self.subTest(source=source):
                self.assertEqual(public_image_url(source), "")
        download.assert_not_called()

    @override_settings(PLOT_IMAGE_ALLOWED_HOSTS=["*.example.com"])
    @patch("apps.media.images._download_remote_image")
    def test_proxy_allows_explicit_wildcard_subdomains(self, download):
        download.return_value = self.downloaded()

        response = self.client.get(public_image_url("https://cdn.example.com/poster.jpg"))

        self.assertEqual(response.status_code, 200)

    def test_protocol_relative_image_url_is_not_returned_to_the_client(self):
        self.assertEqual(public_image_url("//untrusted.example/poster.jpg"), "")

    def test_malformed_stored_image_url_is_omitted_from_library_payload(self):
        media = MediaItem.objects.create(
            media_type="book",
            title="Malformed Poster Book",
            primary_provider="open-library",
            primary_provider_id="/works/OLMALFORMEDW",
            poster_url="https://[",
        )
        TrackingEntry.objects.create(user=self.user, media=media)

        response = self.client.get("/api/media/library")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()[0]["poster_url"], "")

    @patch("apps.media.images._download_remote_image")
    def test_library_image_is_persisted_and_scoped_to_its_user(self, download):
        download.return_value = self.downloaded(b"permanent-poster")
        media = MediaItem.objects.create(
            media_type="movie",
            title="Private Movie",
            primary_provider="tmdb",
            primary_provider_id="10",
            poster_url="https://images.example.com/posters/private.jpg",
        )
        TrackingEntry.objects.create(user=self.user, media=media)
        library_payload = self.client.get("/api/media/library").json()[0]
        path = library_payload["poster_url"]

        response = self.client.get(path)
        content = b"".join(response.streaming_content)
        permanent_files = list((Path(self.temporary_directory.name) / "permanent").rglob("*.jpg"))

        other_client = Client()
        other_client.force_login(self.other_user)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(content, b"permanent-poster")
        self.assertIn("immutable", response["Cache-Control"])
        self.assertEqual(len(permanent_files), 1)
        self.assertEqual(other_client.get(path).status_code, 404)

        clear_proxy_image_cache()
        self.assertTrue(permanent_files[0].exists())

    @patch("apps.media.images._download_remote_image")
    def test_library_image_falls_back_to_previous_persistent_copy(self, download):
        download.return_value = self.downloaded(b"first-poster")
        media = MediaItem.objects.create(
            media_type="movie",
            title="Changing Movie",
            primary_provider="tmdb",
            primary_provider_id="11",
            poster_url="https://images.example.com/posters/first.jpg",
        )
        TrackingEntry.objects.create(user=self.user, media=media)
        first_path = self.client.get("/api/media/library").json()[0]["poster_url"]
        first = self.client.get(first_path)
        self.assertEqual(b"".join(first.streaming_content), b"first-poster")

        media.poster_url = "https://images.example.com/posters/replacement.jpg"
        media.save(update_fields=["poster_url", "updated_at"])
        replacement_path = self.client.get("/api/media/library").json()[0]["poster_url"]
        download.side_effect = ImageFetchError("upstream unavailable")

        replacement = self.client.get(replacement_path)

        self.assertEqual(replacement.status_code, 200)
        self.assertEqual(b"".join(replacement.streaming_content), b"first-poster")
        self.assertEqual(replacement["Cache-Control"], "private, max-age=300")


class ImageApiPayloadTests(TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.settings_override = override_settings(
            PLOT_IMAGE_ROOT=Path(self.temporary_directory.name),
            PLOT_IMAGE_ALLOWED_HOSTS=["images.example.com"],
        )
        self.settings_override.enable()
        self.user = get_user_model().objects.create_user(
            username="image-api-user",
            password="Strong-pass-123",
        )
        self.client = Client(enforce_csrf_checks=True)
        self.client.force_login(self.user)
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value
        self.provider, _ = ProviderConfig.objects.update_or_create(
            provider_key="open-library",
            defaults={
                "display_name": "Open Library",
                "enabled": True,
                "media_types": ["book"],
                "capabilities": ["search", "details"],
            },
        )

    def tearDown(self):
        self.settings_override.disable()
        self.temporary_directory.cleanup()

    def test_search_and_catalog_image_fields_use_signed_same_origin_urls(self):
        result = ProviderSearchResult(
            provider_key="anilist",
            provider_name="AniList",
            provider_id="1",
            media_type="anime",
            title="Example",
            poster_url="https://images.example.com/poster.jpg",
            raw={
                "bannerImage": "https://images.example.com/backdrop.jpg",
                "characters": {
                    "edges": [
                        {
                            "role": "MAIN",
                            "node": {
                                "name": {"full": "Character"},
                                "image": {"large": "https://images.example.com/character.jpg"},
                            },
                        }
                    ]
                },
            },
        )
        with patch("apps.media.api.search_enabled_providers", return_value=([result], [])):
            response = self.client.get("/api/media/search", {"query": "example", "media_type": "anime"})

        payload = response.json()["results"][0]
        self.assertEqual(response.status_code, 200)
        self.assertTrue(payload["poster_url"].startswith("/images/proxy/"))
        self.assertTrue(payload["metadata"]["backdrop_url"].startswith("/images/proxy/"))
        self.assertTrue(payload["metadata"]["characters"][0]["image_url"].startswith("/images/proxy/"))

    def test_search_drops_unsupported_optional_poster_before_add(self):
        result = ProviderSearchResult(
            provider_key="open-library",
            provider_name="Open Library",
            provider_id="/works/OLHTTPW",
            media_type="book",
            title="HTTP Poster Book",
            poster_url="http://images.example.com/poster.jpg",
            raw={},
        )
        with patch("apps.media.api.search_enabled_providers", return_value=([result], [])):
            search_response = self.client.get(
                "/api/media/search",
                {"query": "HTTP poster", "media_type": "book"},
            )

        self.assertEqual(search_response.status_code, 200)
        search_result = search_response.json()["results"][0]
        add_response = self.client.post(
            "/api/media/library",
            data={
                "provider_key": search_result["provider_key"],
                "provider_id": search_result["provider_id"],
                "media_type": search_result["media_type"],
                "title": search_result["title"],
                "poster_url": search_result["poster_url"],
                "raw": search_result["raw"],
            },
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(search_result["poster_url"], "")
        self.assertEqual(add_response.status_code, 200)
        self.assertEqual(MediaItem.objects.get(primary_provider_id="/works/OLHTTPW").poster_url, "")

    def test_search_drops_malformed_optional_image_urls(self):
        result = ProviderSearchResult(
            provider_key="anilist",
            provider_name="AniList",
            provider_id="malformed",
            media_type="anime",
            title="Malformed Images",
            poster_url="https://[",
            raw={"bannerImage": "https://["},
        )
        with patch("apps.media.api.search_enabled_providers", return_value=([result], [])):
            response = self.client.get(
                "/api/media/search",
                {"query": "malformed", "media_type": "anime"},
            )

        self.assertEqual(response.status_code, 200)
        search_result = response.json()["results"][0]
        self.assertEqual(search_result["poster_url"], "")
        self.assertEqual(search_result["metadata"]["backdrop_url"], "")

    def test_add_to_library_unwraps_signed_poster_and_returns_persistent_url(self):
        source = "https://images.example.com/books/one.jpg"
        response = self.client.post(
            "/api/media/library",
            data={
                "provider_key": "open-library",
                "provider_id": "/works/OL99W",
                "media_type": "book",
                "title": "Stored Book",
                "poster_url": public_image_url(source),
                "raw": {},
            },
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        media = MediaItem.objects.get(primary_provider_id="/works/OL99W")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(media.poster_url, source)
        self.assertTrue(response.json()["poster_url"].startswith(f"/images/media/{media.id}/poster/"))

    def test_add_to_library_rejects_tampered_or_disallowed_poster(self):
        signed_path = public_image_url("https://images.example.com/books/two.jpg")
        payload = {
            "provider_key": "open-library",
            "provider_id": "/works/OL101W",
            "media_type": "book",
            "title": "Rejected Book",
            "poster_url": f"https://plot.example{signed_path}tampered",
            "raw": {},
        }

        tampered = self.client.post(
            "/api/media/library",
            data=payload,
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        payload["poster_url"] = "https://untrusted.example/books/two.jpg"
        disallowed = self.client.post(
            "/api/media/library",
            data=payload,
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        payload["poster_url"] = "https://["
        malformed = self.client.post(
            "/api/media/library",
            data=payload,
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(tampered.status_code, 400)
        self.assertEqual(disallowed.status_code, 400)
        self.assertEqual(malformed.status_code, 400)
        self.assertFalse(MediaItem.objects.filter(primary_provider_id="/works/OL101W").exists())

    @patch("apps.media.structures.fetch_provider_structure")
    def test_structure_images_are_proxied(self, fetch_structure):
        media = MediaItem.objects.create(
            media_type="book",
            title="Structured Book",
            primary_provider="open-library",
            primary_provider_id="/works/OL100W",
        )
        entry = TrackingEntry.objects.create(user=self.user, media=media)
        fetch_structure.return_value = {
            "kind": "editions",
            "provider": "open-library",
            "selected_group": "",
            "groups": [
                {
                    "id": "one",
                    "title": "Edition",
                    "number": 1,
                    "item_count": 1,
                    "release_date": "",
                    "poster_url": "https://images.example.com/edition.jpg",
                }
            ],
            "items": [
                {
                    "id": "page",
                    "number": 1,
                    "title": "Page",
                    "subtitle": "",
                    "description": "",
                    "release_date": "",
                    "image_url": "https://images.example.com/page.jpg",
                    "external_url": "",
                    "duration_minutes": None,
                }
            ],
            "related": [],
        }

        response = self.client.get(f"/api/media/library/{entry.id}/structure")

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["groups"][0]["poster_url"].startswith("/images/proxy/"))
        self.assertTrue(response.json()["items"][0]["image_url"].startswith("/images/proxy/"))
