import io
import json
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from plot.test_client import CatalogClient as Client, addition_request
from PIL import Image

from apps.providers.models import ProviderConfig
from apps.providers.types import ProviderSearchResult, ProviderSearchResults

from .image_processing import _normalize_home_background, artwork_point_color
from .image_sources import (
    DownloadedImage,
    ImageFetchError,
    public_image_url,
    source_revision,
    unwrap_proxy_image_url,
)
from .image_storage import clear_proxy_image_cache, ensure_media_point_color, remote_artwork_point_color
from .models import MediaItem, TrackingEntry, UserMediaArtwork


def make_image_bytes(size=(1200, 1800), image_format="PNG") -> bytes:
    output = io.BytesIO()
    Image.new("RGB", size, (76, 104, 132)).save(output, format=image_format)
    return output.getvalue()


class ImageDeliveryTests(TestCase):
    def test_artwork_point_color_uses_dominant_color_and_neutral_fallback(self):
        blue = Image.new("RGB", (64, 64), (30, 100, 210))
        blue.paste((220, 40, 40), (0, 0, 8, 8))
        point_color = artwork_point_color(blue)

        self.assertRegex(point_color, r"^#[0-9a-f]{6}$")
        self.assertGreater(int(point_color[5:7], 16), int(point_color[1:3], 16))
        self.assertEqual(artwork_point_color(Image.new("RGB", (64, 64), (120, 120, 120))), "#808080")

    def test_home_background_handles_solid_color_and_is_deterministic(self):
        source = make_image_bytes(size=(128, 64))
        first = _normalize_home_background(source)
        self.assertEqual(first.content, _normalize_home_background(source).content)
        with Image.open(io.BytesIO(first.content)) as image:
            self.assertEqual(image.size, (128, 64))
            self.assertEqual(len(image.convert("RGB").getcolors()), 1)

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

    @patch("apps.media.image_storage._download_remote_image")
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

    @patch("apps.media.image_storage._point_color_from_path", return_value="#336699")
    @patch("apps.media.image_storage._download_remote_image")
    def test_remote_artwork_point_color_accepts_only_signed_image_urls(self, download, point_color):
        source = "https://images.example.com/posters/catalog.png"
        image_bytes = make_image_bytes(size=(64, 64))
        download.return_value = DownloadedImage(image_bytes, "image/png", ".png")
        signed_url = public_image_url(source)

        self.assertEqual(remote_artwork_point_color(signed_url), "#336699")
        self.assertEqual(remote_artwork_point_color(signed_url), "#336699")
        self.assertEqual(remote_artwork_point_color(source), "")
        self.assertEqual(download.call_count, 1)
        point_color.assert_called_once()

    @patch("apps.media.image_storage._get_persistent_image", side_effect=ImageFetchError("unavailable"))
    def test_media_point_color_temporarily_caches_fetch_failures(self, get_image):
        source = "https://images.example.com/posters/unavailable-point-color.png"
        media = MediaItem.objects.create(
            media_type="movie",
            title="Unavailable Point Color",
            poster_url=source,
        )

        self.assertEqual(ensure_media_point_color(media, "poster", source), "")
        self.assertEqual(ensure_media_point_color(media, "poster", source), "")
        get_image.assert_called_once()

    @patch("apps.media.image_storage._download_remote_image")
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
    @patch("apps.media.image_storage._download_remote_image")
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
        self.assertEqual(response.json()[0]["item"]["images"]["poster"]["url"], "")

    @patch("apps.media.image_storage._download_remote_image")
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
        path = library_payload["item"]["images"]["poster"]["url"]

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

    @patch("apps.media.image_storage._download_remote_image")
    def test_library_image_point_color_is_calculated_and_returned_by_detail(self, download):
        image_bytes = make_image_bytes(size=(64, 64))
        download.return_value = DownloadedImage(image_bytes, "image/png", ".png")
        source = "https://images.example.com/posters/point-color.png"
        media = MediaItem.objects.create(
            media_type="movie",
            title="Point Color Movie",
            primary_provider="tmdb",
            primary_provider_id="point-color",
            poster_url=source,
        )
        entry = TrackingEntry.objects.create(user=self.user, media=media)
        initial_payload = self.client.get(f"/api/media/items/{media.id}").json()

        self.assertRegex(initial_payload["images"]["point_color"], r"^#[0-9a-f]{6}$")
        self.assertEqual(self.client.get(initial_payload["images"]["poster"]["url"]).status_code, 200)

        media.refresh_from_db()
        self.assertRegex(media.poster_point_color, r"^#[0-9a-f]{6}$")
        self.assertEqual(media.poster_point_color_revision, source_revision(source))
        detail_payload = self.client.get(f"/api/media/items/{media.id}").json()
        self.assertEqual(detail_payload["images"]["point_color"], media.poster_point_color)

        replacement = "https://images.example.com/posters/replaced.png"
        media.poster_url = replacement
        media.save(update_fields=["poster_url"])
        replacement_payload = self.client.get(f"/api/media/items/{media.id}").json()
        media.refresh_from_db()
        self.assertRegex(replacement_payload["images"]["point_color"], r"^#[0-9a-f]{6}$")
        self.assertEqual(media.poster_point_color_revision, source_revision(replacement))

    @patch("apps.media.image_storage._download_remote_image")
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
        first_path = self.client.get("/api/media/library").json()[0]["item"]["images"]["poster"]["url"]
        first = self.client.get(first_path)
        self.assertEqual(b"".join(first.streaming_content), b"first-poster")

        media.poster_url = "https://images.example.com/posters/replacement.jpg"
        media.save(update_fields=["poster_url", "updated_at"])
        replacement_path = self.client.get("/api/media/library").json()[0]["item"]["images"]["poster"]["url"]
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
                                "id": 10,
                                "name": {"full": "Character"},
                                "image": {"large": "https://images.example.com/character.jpg"},
                            },
                            "voiceActors": [{
                                "id": 20,
                                "name": {"full": "Actor"},
                                "image": {"large": "https://images.example.com/actor.jpg"},
                            }],
                        }
                    ]
                },
            },
        )
        with patch("apps.providers.search.search_enabled_providers", return_value=(ProviderSearchResults([result]), [], False)):
            response = self.client.get("/api/media/search", {"query": "example", "media_type": "anime"})

        payload = response.json()["results"][0]
        self.assertEqual(response.status_code, 200)
        self.assertTrue(payload["images"]["poster"]["url"].startswith("/images/proxy/"))
        self.assertTrue(payload["images"]["backdrop"]["url"].startswith("/images/proxy/"))
        credits = payload["catalog"]["credits"]
        self.assertTrue(credits["character_participations"]["items"][0]["character"]["image_url"].startswith("/images/proxy/"))
        self.assertTrue(credits["performances"]["items"][0]["performer"]["image_url"].startswith("/images/proxy/"))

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
        with patch("apps.providers.search.search_enabled_providers", return_value=(ProviderSearchResults([result]), [], False)):
            search_response = self.client.get(
                "/api/media/search",
                {"query": "HTTP poster", "media_type": "book"},
            )

        self.assertEqual(search_response.status_code, 200)
        search_result = search_response.json()["results"][0]
        add_response = self.client.post(
            "/api/media/library",
            data={"item": {key: search_result[key] for key in ("source", "media_type", "title", "release_year")}
                  | {"images": {"poster": search_result["images"]["poster"]}}},
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(search_result["images"]["poster"]["url"], "")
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
        with patch("apps.providers.search.search_enabled_providers", return_value=(ProviderSearchResults([result]), [], False)):
            response = self.client.get(
                "/api/media/search",
                {"query": "malformed", "media_type": "anime"},
            )

        self.assertEqual(response.status_code, 200)
        search_result = response.json()["results"][0]
        self.assertEqual(search_result["images"], {"poster": {"url": ""}, "backdrop": {"url": ""}})

    def test_add_to_library_unwraps_signed_poster_and_returns_persistent_url(self):
        source = "https://images.example.com/books/one.jpg"
        response = self.client.post(
            "/api/media/library",
            data=addition_request({
                "provider_key": "open-library",
                "provider_id": "/works/OL99W",
                "media_type": "book",
                "title": "Stored Book",
                "poster_url": public_image_url(source),
            }),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        media = MediaItem.objects.get(primary_provider_id="/works/OL99W")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(media.poster_url, source)
        self.assertTrue(response.json()["item"]["images"]["poster"]["url"].startswith(f"/images/media/{media.id}/poster/"))

    def test_add_to_library_rejects_tampered_or_disallowed_poster(self):
        signed_path = public_image_url("https://images.example.com/books/two.jpg")
        payload = {
            "provider_key": "open-library",
            "provider_id": "/works/OL101W",
            "media_type": "book",
            "title": "Rejected Book",
            "poster_url": f"https://plot.example{signed_path}tampered",
        }

        tampered = self.client.post(
            "/api/media/library",
            data=addition_request(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        payload["poster_url"] = "https://untrusted.example/books/two.jpg"
        disallowed = self.client.post(
            "/api/media/library",
            data=addition_request(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        payload["poster_url"] = "https://["
        malformed = self.client.post(
            "/api/media/library",
            data=addition_request(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(tampered.status_code, 400)
        self.assertEqual(disallowed.status_code, 400)
        self.assertEqual(malformed.status_code, 400)
        self.assertFalse(MediaItem.objects.filter(primary_provider_id="/works/OL101W").exists())

    def test_home_background_is_dithered_private_and_removable(self):
        gradient = Image.frombytes("L", (256, 1), bytes(range(256))).resize((1600, 900)).convert("RGB")
        source = io.BytesIO()
        gradient.save(source, format="PNG")

        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                "/api/auth/home-background",
                data={
                    "file": SimpleUploadedFile(
                        "background.png",
                        source.getvalue(),
                        content_type="image/png",
                    )
                },
                HTTP_X_CSRFTOKEN=self.csrf,
            )

        self.assertEqual(response.status_code, 200)
        background_url = response.json()["home_background_url"]
        self.assertTrue(background_url.startswith("/images/home-background/"))
        self.assertEqual(self.client.get("/api/bootstrap").json()["preferences"]["home_background_url"], background_url)

        delivered = self.client.get(background_url)
        with Image.open(io.BytesIO(b"".join(delivered.streaming_content))) as stored:
            self.assertEqual(stored.format, "WEBP")
            self.assertEqual(stored.size, (1600, 800))
            colors = stored.convert("RGB").getcolors(maxcolors=257)
            self.assertIsNotNone(colors)
            # Partial-strength texture retains intermediate neutral tones.
            self.assertGreater(len(colors or []), 32)
            pixels = stored.convert("RGB").load()
            self.assertTrue(any(len({pixels[x, y] for y in range(stored.height)}) > 1 for x in range(stored.width)))
            self.assertTrue(any(
                pixels[x, y] != pixels[x + 2, y]
                for x in range(0, stored.width - 2, 2)
                for y in range(0, stored.height, 32)
            ))
            self.assertTrue(all(
                pixels[x, y] == pixels[x, y + 8]
                for x in range(0, stored.width, 2)
                for y in range(0, stored.height, 32)
            ))
        self.assertEqual(delivered["Cache-Control"], "private, max-age=31536000, immutable")

        other_user = get_user_model().objects.create_user(
            username="other-home-background-user",
            password="Strong-pass-123",
        )
        other_client = Client()
        other_client.force_login(other_user)
        self.assertEqual(other_client.get(background_url).status_code, 404)
        self.assertEqual(Client().get(background_url).status_code, 401)

        with self.captureOnCommitCallbacks(execute=True):
            deleted = self.client.delete(
                "/api/auth/home-background",
                HTTP_X_CSRFTOKEN=self.csrf,
            )
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json()["home_background_url"], "")
        self.assertEqual(self.client.get(background_url).status_code, 404)

    def test_home_background_rejects_unreadable_images(self):
        response = self.client.post(
            "/api/auth/home-background",
            data={"file": SimpleUploadedFile("broken.png", b"not-an-image", content_type="image/png")},
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn("처리하지 못했습니다", response.json()["detail"])

    def test_delayed_background_cleanup_keeps_the_latest_upload(self):
        def upload(size):
            response = self.client.post(
                "/api/auth/home-background",
                data={"file": SimpleUploadedFile("background.png", make_image_bytes(size), content_type="image/png")},
                HTTP_X_CSRFTOKEN=self.csrf,
            )
            self.assertEqual(response.status_code, 200)
            return response.json()["home_background_url"]

        with self.captureOnCommitCallbacks(execute=False) as callbacks:
            first = upload((128, 64))
            second = upload((64, 32))
            deleted = self.client.delete("/api/auth/home-background", HTTP_X_CSRFTOKEN=self.csrf)
            self.assertEqual(deleted.status_code, 200)
            latest = upload((96, 48))

        # A worker can run an old upload/delete callback after a newer upload.
        for callback in reversed(callbacks):
            callback()
        self.assertEqual(self.client.get(latest).status_code, 200)
        self.assertEqual(self.client.get(first).status_code, 404)
        self.assertEqual(self.client.get(second).status_code, 404)
        files = list(Path(self.temporary_directory.name).glob("permanent/users/*/home/background-*.webp"))
        self.assertEqual(len(files), 1)

    def test_background_storage_failure_preserves_previous_preferences(self):
        with self.captureOnCommitCallbacks(execute=True):
            previous = self.client.post(
                "/api/auth/home-background",
                data={"file": SimpleUploadedFile("background.png", make_image_bytes((64, 32)), content_type="image/png")},
                HTTP_X_CSRFTOKEN=self.csrf,
            )
        previous_url = previous.json()["home_background_url"]
        with patch("apps.core.api_routes.profile_images.store_home_background", side_effect=OSError("disk full")):
            failed = self.client.post(
                "/api/auth/home-background",
                data={"file": SimpleUploadedFile("background.png", make_image_bytes((96, 48)), content_type="image/png")},
                HTTP_X_CSRFTOKEN=self.csrf,
            )
        self.assertEqual(failed.status_code, 503)
        self.assertEqual(self.client.get("/api/auth/preferences").json()["home_background_url"], previous_url)
        self.assertEqual(self.client.get(previous_url).status_code, 200)

    def test_home_background_requires_csrf_and_supported_format(self):
        missing_csrf = self.client.post(
            "/api/auth/home-background",
            data={"file": SimpleUploadedFile("background.png", make_image_bytes((64, 32)), content_type="image/png")},
        )
        self.assertEqual(missing_csrf.status_code, 403)
        unsupported = self.client.post(
            "/api/auth/home-background",
            data={"file": SimpleUploadedFile("background.gif", make_image_bytes((64, 32), "GIF"), content_type="image/gif")},
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(unsupported.status_code, 400)

    def test_custom_poster_and_backdrop_are_private_and_restore_to_provider_images(self):
        poster_source = "https://images.example.com/original-poster.jpg"
        backdrop_source = "https://images.example.com/original-backdrop.jpg"
        media = MediaItem.objects.create(
            media_type="movie",
            title="Custom Artwork Movie",
            primary_provider="tmdb",
            primary_provider_id="artwork-1",
            poster_url=poster_source,
            metadata={"normalized": {"backdrop_url": backdrop_source}},
        )
        entry = TrackingEntry.objects.create(user=self.user, media=media)
        other_user = get_user_model().objects.create_user(
            username="other-artwork-user",
            password="Strong-pass-123",
        )
        other_entry = TrackingEntry.objects.create(user=other_user, media=media)

        with self.captureOnCommitCallbacks(execute=True):
            poster_response = self.client.post(
                f"/api/media/items/{media.id}/artwork/poster",
                data={
                    "file": SimpleUploadedFile(
                        "poster.png",
                        make_image_bytes((2000, 3000)),
                        content_type="image/png",
                    )
                },
                HTTP_X_CSRFTOKEN=self.csrf,
            )
        with self.captureOnCommitCallbacks(execute=True):
            backdrop_response = self.client.post(
                f"/api/media/items/{media.id}/artwork/backdrop",
                data={
                    "file": SimpleUploadedFile(
                        "backdrop.png",
                        make_image_bytes((3200, 1800)),
                        content_type="image/png",
                    ),
                    "focus_x": "0.72",
                    "focus_y": "0.28",
                },
                HTTP_X_CSRFTOKEN=self.csrf,
            )

        self.assertEqual(poster_response.status_code, 200)
        self.assertEqual(backdrop_response.status_code, 200)
        payload = backdrop_response.json()["item"]
        self.assertTrue(payload["images"]["poster"]["custom"])
        self.assertTrue(payload["images"]["backdrop"]["custom"])
        artwork = UserMediaArtwork.objects.get(user=self.user, media=media)
        self.assertRegex(artwork.poster_point_color, r"^#[0-9a-f]{6}$")
        self.assertRegex(artwork.backdrop_point_color, r"^#[0-9a-f]{6}$")
        self.assertEqual(payload["images"]["point_color"], artwork.poster_point_color)
        self.assertAlmostEqual(payload["images"]["backdrop"]["focus"]["x"], 0.72)
        self.assertAlmostEqual(payload["images"]["backdrop"]["focus"]["y"], 0.28)
        self.assertIn(f"/images/media/{media.id}/custom/poster/", payload["images"]["poster"]["url"])
        self.assertIn(f"/images/media/{media.id}/custom/backdrop/", payload["images"]["backdrop"]["url"])
        self.assertNotIn("/custom/", payload["images"]["poster"]["default_url"])
        self.assertNotIn("/custom/", payload["images"]["backdrop"]["default_url"])
        self.assertEqual(
            self.client.get("/api/media/library").json()[0]["item"]["images"]["poster"]["url"],
            payload["images"]["poster"]["url"],
        )
        self.assertEqual(
            self.client.get("/api/bootstrap").json()["library"][0]["item"]["images"]["poster"]["url"],
            payload["images"]["poster"]["url"],
        )

        artwork.poster_point_color = ""
        artwork.save(update_fields=["poster_point_color"])
        poster_image = self.client.get(payload["images"]["poster"]["url"])
        backdrop_image = self.client.get(payload["images"]["backdrop"]["url"])
        artwork.refresh_from_db()
        self.assertEqual(artwork.poster_point_color, "")
        self.client.get(f"/api/media/items/{media.id}")
        artwork.refresh_from_db()
        self.assertRegex(artwork.poster_point_color, r"^#[0-9a-f]{6}$")
        with Image.open(io.BytesIO(b"".join(poster_image.streaming_content))) as stored_poster:
            self.assertEqual(stored_poster.format, "WEBP")
            self.assertEqual(stored_poster.size, (1600, 2400))
        with Image.open(io.BytesIO(b"".join(backdrop_image.streaming_content))) as stored_backdrop:
            self.assertEqual(stored_backdrop.format, "WEBP")
            self.assertEqual(stored_backdrop.size, (2500, 1000))

        other_client = Client()
        other_client.force_login(other_user)
        other_payload = other_client.get(f"/api/media/items/{media.id}").json()
        self.assertFalse(other_payload["images"]["poster"]["custom"])
        self.assertFalse(other_payload["images"]["backdrop"]["custom"])
        self.assertEqual(other_payload["images"]["backdrop"]["focus"]["x"], 0.5)
        self.assertEqual(other_payload["images"]["backdrop"]["focus"]["y"], 0.5)
        self.assertNotIn("/custom/", other_payload["images"]["poster"]["url"])
        self.assertNotIn("/custom/", other_payload["images"]["backdrop"]["url"])
        self.assertEqual(other_client.get(payload["images"]["poster"]["url"]).status_code, 404)

        media.refresh_from_db()
        self.assertEqual(media.poster_url, poster_source)
        self.assertEqual(media.metadata["catalog"]["overview"]["backdrop_url"], backdrop_source)
        media.poster_url = "https://images.example.com/refreshed-poster.jpg"
        media.metadata = {"normalized": {"backdrop_url": "https://images.example.com/refreshed-backdrop.jpg"}}
        media.save(update_fields=["poster_url", "metadata", "updated_at"])
        after_provider_refresh = self.client.get(f"/api/media/items/{media.id}").json()
        self.assertEqual(after_provider_refresh["images"]["poster"]["url"], payload["images"]["poster"]["url"])
        self.assertEqual(after_provider_refresh["images"]["backdrop"]["url"], payload["images"]["backdrop"]["url"])
        self.assertAlmostEqual(after_provider_refresh["images"]["backdrop"]["focus"]["x"], 0.72)
        self.assertAlmostEqual(after_provider_refresh["images"]["backdrop"]["focus"]["y"], 0.28)

        focused = self.client.patch(
            f"/api/media/items/{media.id}/artwork/backdrop/focus",
            data=json.dumps({"x": 0.4, "y": 0.75}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(focused.status_code, 200)
        self.assertAlmostEqual(focused.json()["item"]["images"]["backdrop"]["focus"]["x"], 0.4)
        self.assertAlmostEqual(focused.json()["item"]["images"]["backdrop"]["focus"]["y"], 0.75)

        invalid_focus = self.client.patch(
            f"/api/media/items/{media.id}/artwork/backdrop/focus",
            data=json.dumps({"x": 1.1, "y": 0.5}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(invalid_focus.status_code, 400)
        artwork = UserMediaArtwork.objects.get(user=self.user, media=media)
        self.assertAlmostEqual(artwork.backdrop_focus_x, 0.4)
        self.assertAlmostEqual(artwork.backdrop_focus_y, 0.75)

        with self.captureOnCommitCallbacks(execute=True):
            restored_poster = self.client.delete(
                f"/api/media/items/{media.id}/artwork/poster",
                HTTP_X_CSRFTOKEN=self.csrf,
            )
        restored_payload = restored_poster.json()["item"]
        self.assertFalse(restored_payload["images"]["poster"]["custom"])
        self.assertTrue(restored_payload["images"]["backdrop"]["custom"])
        self.assertNotIn("/custom/", restored_payload["images"]["poster"]["url"])
        self.assertIn("/custom/", restored_payload["images"]["backdrop"]["url"])
        self.assertEqual(restored_payload["images"]["poster"]["url"], restored_payload["images"]["poster"]["default_url"])

        with self.captureOnCommitCallbacks(execute=True):
            restored_backdrop = self.client.delete(
                f"/api/media/items/{media.id}/artwork/backdrop",
                HTTP_X_CSRFTOKEN=self.csrf,
            )
        restored_backdrop_payload = restored_backdrop.json()["item"]
        self.assertFalse(restored_backdrop_payload["images"]["backdrop"]["custom"])
        self.assertEqual(restored_backdrop_payload["images"]["backdrop"]["url"], restored_backdrop_payload["images"]["backdrop"]["default_url"])
        self.assertEqual(restored_backdrop_payload["images"]["backdrop"]["focus"]["x"], 0.5)
        self.assertEqual(restored_backdrop_payload["images"]["backdrop"]["focus"]["y"], 0.5)
        self.assertFalse(UserMediaArtwork.objects.filter(user=self.user, media=media).exists())

    def test_custom_artwork_rejects_unreadable_images(self):
        media = MediaItem.objects.create(media_type="book", title="Broken Artwork")
        entry = TrackingEntry.objects.create(user=self.user, media=media)

        response = self.client.post(
            f"/api/media/items/{media.id}/artwork/poster",
            data={"file": SimpleUploadedFile("broken.png", b"not-an-image", content_type="image/png")},
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(response.status_code, 400)
        self.assertFalse(UserMediaArtwork.objects.filter(user=self.user, media=media).exists())

    def test_custom_artwork_keeps_smaller_source_resolution(self):
        media = MediaItem.objects.create(media_type="book", title="Small Artwork")
        entry = TrackingEntry.objects.create(user=self.user, media=media)

        response = self.client.post(
            f"/api/media/items/{media.id}/artwork/poster",
            data={
                "file": SimpleUploadedFile(
                    "small-poster.png",
                    make_image_bytes((600, 900)),
                    content_type="image/png",
                )
            },
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(response.status_code, 200)
        image_response = self.client.get(response.json()["item"]["images"]["poster"]["url"])
        with Image.open(io.BytesIO(b"".join(image_response.streaming_content))) as stored:
            self.assertEqual(stored.size, (600, 900))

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

        response = self.client.get(f"/api/media/items/{media.id}/structure")

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["groups"][0]["poster_url"].startswith("/images/proxy/"))
        self.assertTrue(response.json()["items"][0]["image_url"].startswith("/images/proxy/"))
