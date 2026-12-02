import io
import json
import tempfile
from pathlib import Path
from unittest.mock import patch

import httpx
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from plot.test_client import CatalogClient as Client, addition_request
from PIL import Image

from apps.providers.models import ProviderConfig
from apps.providers.types import ProviderSearchResult, ProviderSearchResults

from .image_processing import normalize_home_background, artwork_point_color
from .image_sources import (
    DownloadedImage,
    ImageFetchError,
    ImageSourceError,
    download_remote_image,
    normalize_remote_image_url,
    public_image_url,
    source_revision,
    unwrap_proxy_image_url,
)
from .image_storage import _point_color_from_path, clear_proxy_image_cache, ensure_media_point_color, remote_artwork_point_color
from .models import MediaItem, TrackingEntry, UserMediaArtwork
from .test_support import library_list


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
        first = normalize_home_background(source)
        self.assertEqual(first.content, normalize_home_background(source).content)
        with Image.open(io.BytesIO(first.content)) as image:
            self.assertEqual(image.size, (128, 64))
            self.assertEqual(len(image.convert("RGB").getcolors()), 1)

    def test_point_color_of_unreadable_file_is_empty(self):
        path = Path(self.temporary_directory.name) / "broken.png"
        path.write_bytes(b"not an image")
        self.assertEqual(_point_color_from_path(path), "")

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

    @patch("apps.media.image_storage.download_remote_image")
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
    @patch("apps.media.image_storage.download_remote_image")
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

    @patch("apps.media.image_storage.get_persistent_image", side_effect=ImageFetchError("unavailable"))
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

    @patch("apps.media.image_storage.download_remote_image")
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
    @patch("apps.media.image_storage.download_remote_image")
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

        response = self.client.get("/api/media/library", {"media_id": media.id})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()[0]["item"]["images"]["poster"]["url"], "")

    @patch("apps.media.image_storage.download_remote_image")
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
        library_payload = library_list(self.client, self.user)[0]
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

    @patch("apps.media.image_storage.download_remote_image")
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

    @patch("apps.media.image_storage.download_remote_image")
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
        first_path = library_list(self.client, self.user)[0]["item"]["images"]["poster"]["url"]
        first = self.client.get(first_path)
        self.assertEqual(b"".join(first.streaming_content), b"first-poster")

        media.poster_url = "https://images.example.com/posters/replacement.jpg"
        media.save(update_fields=["poster_url", "updated_at"])
        replacement_path = library_list(self.client, self.user)[0]["item"]["images"]["poster"]["url"]
        download.side_effect = ImageFetchError("upstream unavailable")

        replacement = self.client.get(replacement_path)

        self.assertEqual(replacement.status_code, 200)
        self.assertEqual(b"".join(replacement.streaming_content), b"first-poster")
        self.assertEqual(replacement["Cache-Control"], "private, max-age=300")


class ImageDownloadRedirectTests(TestCase):
    """The proxy follows an upstream redirect itself, checking each address before it asks for it."""

    def download(self, source, routes):
        requested = []

        def handler(request):
            url = str(request.url)
            requested.append(url)
            status, location = routes.get(url, (200, None))
            if location:
                return httpx.Response(status, headers={"location": location})
            return httpx.Response(200, headers={"content-type": "image/png"}, content=make_image_bytes((20, 30)))

        client = httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False)
        with patch("apps.media.image_sources._get_upstream_client", return_value=client):
            try:
                return download_remote_image(source), requested
            except ImageFetchError as error:
                return error, requested

    def test_an_open_library_cover_follows_the_internet_archive(self):
        cover = "https://covers.openlibrary.org/b/id/1-L.jpg"
        archive = "https://archive.org/download/l_covers_0000/l_covers_0000_00.zip/0000000001-L.jpg"
        data_server = "https://ia800100.us.archive.org/view_archive.php?archive=/5/items/l_covers_0000&file=0000000001-L.jpg"
        image, requested = self.download(cover, {cover: (302, archive), archive: (302, data_server)})
        self.assertIsInstance(image, DownloadedImage)
        self.assertEqual(image.content_type, "image/png")
        self.assertEqual(requested, [cover, archive, data_server])

    def test_a_redirect_to_a_host_its_first_address_does_not_allow_is_not_followed(self):
        for source, target in [
            ("https://image.tmdb.org/t/p/w500/a.jpg", "https://archive.org/download/a.jpg"),
            ("https://covers.openlibrary.org/b/id/1-L.jpg", "https://example.com/a.jpg"),
            ("https://covers.openlibrary.org/b/id/1-L.jpg", "http://archive.org/download/a.jpg"),
            ("https://covers.openlibrary.org/b/id/1-L.jpg", "https://127.0.0.1/a.jpg"),
            ("https://covers.openlibrary.org/b/id/1-L.jpg", "https://[archive.org/a.jpg"),
        ]:
            with self.subTest(target=target):
                error, requested = self.download(source, {source: (302, target)})
                self.assertIsInstance(error, ImageFetchError)
                self.assertEqual(requested, [source])

    def test_a_relative_redirect_stays_on_its_host(self):
        source = "https://covers.openlibrary.org/b/id/1-L.jpg"
        image, requested = self.download(source, {source: (301, "/b/id/1-M.jpg")})
        self.assertIsInstance(image, DownloadedImage)
        self.assertEqual(requested, [source, "https://covers.openlibrary.org/b/id/1-M.jpg"])

    def test_redirects_stop_after_three(self):
        hops = [f"https://archive.org/{index}.jpg" for index in range(5)]
        source = "https://covers.openlibrary.org/b/id/1-L.jpg"
        routes = {source: (302, hops[0]), **{hop: (302, hops[index + 1]) for index, hop in enumerate(hops[:-1])}}
        error, requested = self.download(source, routes)
        self.assertIsInstance(error, ImageFetchError)
        self.assertEqual(len(requested), 4)

    def test_a_redirect_host_alone_is_not_an_allowed_image_address(self):
        with self.assertRaises(ImageSourceError):
            normalize_remote_image_url("https://archive.org/download/a.jpg")


class ImageApiTestCase(TestCase):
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


class CatalogImageApiTests(ImageApiTestCase):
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
        # Characters and cast come with the catalog details, not the search result.
        self.assertNotIn("catalog", payload)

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

    @patch("apps.media.image_storage.remote_artwork_point_color", return_value="#445566")
    @patch("apps.media.serializers.get_or_refresh_structure")
    def test_the_selected_season_comes_with_its_poster_colour(self, get_structure, point_color):
        media = MediaItem.objects.create(media_type="tv", title="Season Series", primary_provider="tmdb", primary_provider_id="9")
        TrackingEntry.objects.create(user=self.user, media=media)
        get_structure.return_value = {
            "kind": "episodes", "provider": "tmdb", "selected_group": "2", "items": [], "related": [],
            "groups": [
                {"id": "1", "number": 1, "title": "", "item_count": 8, "poster_url": "https://images.example.com/first.jpg"},
                {"id": "2", "number": 2, "title": "", "item_count": 8, "poster_url": "https://images.example.com/season.jpg"},
            ],
        }

        whole = self.client.get(f"/api/media/items/{media.id}/structure")
        season = self.client.get(f"/api/media/items/{media.id}/structure", {"group": "2"})

        # The work's default season is the selected one too, and the season pages that open it read this response.
        for response in (whole, season):
            self.assertEqual([group["point_color"] for group in response.json()["groups"]], [None, "#445566"])
        point_color.assert_called_with(season.json()["groups"][1]["poster_url"])


class HomeBackgroundApiTests(ImageApiTestCase):
    def save_layout(self, data, **headers):
        headers.setdefault("HTTP_X_CSRFTOKEN", self.csrf)
        return self.client.post("/api/auth/home-layout", data=data, **headers)

    def upload(self, data, name="background.png", content_type="image/png", **headers):
        return self.save_layout({"background": "replace", "file": SimpleUploadedFile(name, data, content_type=content_type)}, **headers)

    def remove(self):
        return self.save_layout({"background": "remove"})

    def upload_gradient(self):
        gradient = Image.frombytes("L", (256, 1), bytes(range(256))).resize((1600, 900)).convert("RGB")
        source = io.BytesIO()
        gradient.save(source, format="PNG")
        with self.captureOnCommitCallbacks(execute=True):
            response = self.upload(source.getvalue())
        self.assertEqual(response.status_code, 200)
        return response.json()["home_background_url"]

    def test_a_background_is_stored_as_a_dithered_image(self):
        background_url = self.upload_gradient()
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

    def test_a_background_is_only_for_its_owner(self):
        background_url = self.upload_gradient()
        other_user = get_user_model().objects.create_user(username="other-home-background-user", password="Strong-pass-123")
        other_client = Client()
        other_client.force_login(other_user)
        self.assertEqual(other_client.get(background_url).status_code, 404)
        self.assertEqual(Client().get(background_url).status_code, 401)

    def test_a_background_can_be_removed(self):
        background_url = self.upload_gradient()
        with self.captureOnCommitCallbacks(execute=True):
            deleted = self.remove()
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json()["home_background_url"], "")
        self.assertEqual(self.client.get(background_url).status_code, 404)

    def test_an_unreadable_image_is_refused(self):
        response = self.upload(b"not-an-image", name="broken.png")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "background_unprocessable")

    def test_an_upload_needs_csrf_and_a_supported_format(self):
        self.assertEqual(self.upload(make_image_bytes((64, 32)), HTTP_X_CSRFTOKEN="").status_code, 403)
        unsupported = self.upload(make_image_bytes((64, 32), "GIF"), name="background.gif", content_type="image/gif")
        self.assertEqual(unsupported.status_code, 400)

    def test_delayed_cleanup_keeps_the_latest_upload(self):
        def upload(size):
            response = self.upload(make_image_bytes(size))
            self.assertEqual(response.status_code, 200)
            return response.json()["home_background_url"]

        with self.captureOnCommitCallbacks(execute=False) as callbacks:
            first = upload((128, 64))
            second = upload((64, 32))
            deleted = self.remove()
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

    def test_a_storage_failure_keeps_the_previous_background(self):
        with self.captureOnCommitCallbacks(execute=True):
            previous_url = self.upload(make_image_bytes((64, 32))).json()["home_background_url"]
        with patch("apps.core.api_routes.profile_images.store_home_background", side_effect=OSError("disk full")):
            failed = self.upload(make_image_bytes((96, 48)))
        self.assertEqual(failed.status_code, 503)
        self.assertEqual(self.client.get("/api/auth/preferences").json()["home_background_url"], previous_url)
        self.assertEqual(self.client.get(previous_url).status_code, 200)


    def background_files(self):
        return list(Path(self.temporary_directory.name).glob("permanent/users/*/home/background-*.webp"))

    def preferences(self):
        return self.client.get("/api/auth/preferences").json()

    def test_the_background_and_sections_are_saved_together(self):
        sections = [{"key": "completed", "limit": 12}]
        with self.captureOnCommitCallbacks(execute=True):
            saved = self.save_layout({
                "background": "replace",
                "file": SimpleUploadedFile("background.png", make_image_bytes((64, 32)), content_type="image/png"),
                "sections": json.dumps(sections),
            })
        self.assertEqual(saved.status_code, 200, saved.content)
        self.assertTrue(saved.json()["home_background_url"])
        self.assertEqual(saved.json()["home_sections"], sections)
        self.assertEqual(self.preferences()["home_sections"], sections)

    def test_sections_alone_leave_the_background(self):
        with self.captureOnCommitCallbacks(execute=True):
            background_url = self.upload(make_image_bytes((64, 32))).json()["home_background_url"]
        saved = self.save_layout({"sections": json.dumps([{"key": "planned", "limit": 6}])})
        self.assertEqual(saved.status_code, 200, saved.content)
        self.assertEqual((saved.json()["home_background_url"], saved.json()["home_sections"]), (background_url, [{"key": "planned", "limit": 6}]))

    def test_refused_sections_save_nothing_and_write_no_file(self):
        before = self.preferences()
        for sections in (
            "not json",
            json.dumps([{"key": "completed", "limit": 12.5}]),
            json.dumps([{"key": "list", "list_id": 999, "limit": 12}]),
        ):
            refused = self.save_layout({
                "background": "replace",
                "file": SimpleUploadedFile("background.png", make_image_bytes((64, 32)), content_type="image/png"),
                "sections": sections,
            })
            self.assertEqual(refused.status_code, 400, refused.content)
        self.assertEqual(self.preferences(), before)
        self.assertEqual(self.background_files(), [])

    def test_a_storage_failure_keeps_the_sections_too(self):
        before = self.preferences()
        with patch("apps.core.api_routes.profile_images.store_home_background", side_effect=OSError("disk full")):
            failed = self.save_layout({
                "background": "replace",
                "file": SimpleUploadedFile("background.png", make_image_bytes((64, 32)), content_type="image/png"),
                "sections": json.dumps([{"key": "completed", "limit": 12}]),
            })
        self.assertEqual(failed.status_code, 503)
        self.assertEqual(self.preferences(), before)

    def test_a_file_comes_only_with_a_replacement(self):
        image = make_image_bytes((64, 32))
        for data in (
            {"background": "replace"},
            {"background": "keep", "file": SimpleUploadedFile("background.png", image, content_type="image/png")},
            {"background": "swap"},
        ):
            self.assertEqual(self.save_layout(data).status_code, 400)


class CustomArtworkApiTests(ImageApiTestCase):
    poster_source = "https://images.example.com/original-poster.jpg"
    backdrop_source = "https://images.example.com/original-backdrop.jpg"

    def setUp(self):
        super().setUp()
        self.media = MediaItem.objects.create(
            media_type="movie", title="Custom Artwork Movie", primary_provider="tmdb", primary_provider_id="artwork-1",
            poster_url=self.poster_source, metadata={"normalized": {"backdrop_url": self.backdrop_source}},
        )
        TrackingEntry.objects.create(user=self.user, media=self.media)

    def save(self, **fields):
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(f"/api/media/items/{self.media.id}/artwork", data=fields, HTTP_X_CSRFTOKEN=self.csrf)

    @staticmethod
    def image(kind, size):
        return SimpleUploadedFile(f"{kind}.png", make_image_bytes(size), content_type="image/png")

    def upload(self, kind, size, **fields):
        response = self.save(**{kind: "replace", f"{kind}_file": self.image(kind, size), **fields})
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["item"]["images"]

    def upload_both(self):
        response = self.save(
            poster="replace", poster_file=self.image("poster", (2000, 3000)),
            backdrop="replace", backdrop_file=self.image("backdrop", (3200, 1800)), focus_x="0.72", focus_y="0.28",
        )
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["item"]["images"]

    def move_focus(self, x, y):
        return self.save(backdrop="focus", focus_x=str(x), focus_y=str(y))

    def remove(self, kind):
        return self.save(**{kind: "remove"}).json()["item"]["images"]

    def artwork_files(self):
        return sorted(path.name.split("-")[0] for path in Path(self.temporary_directory.name).glob("permanent/users/*/media/**/*.webp"))

    def test_uploaded_artwork_replaces_the_provider_images_everywhere_the_work_shows(self):
        images = self.upload_both()
        self.assertTrue(images["poster"]["custom"])
        self.assertTrue(images["backdrop"]["custom"])
        self.assertAlmostEqual(images["backdrop"]["focus"]["x"], 0.72)
        self.assertAlmostEqual(images["backdrop"]["focus"]["y"], 0.28)
        self.assertIn(f"/images/media/{self.media.id}/custom/poster/", images["poster"]["url"])
        self.assertIn(f"/images/media/{self.media.id}/custom/backdrop/", images["backdrop"]["url"])
        self.assertNotIn("/custom/", images["poster"]["default_url"])
        self.assertNotIn("/custom/", images["backdrop"]["default_url"])
        self.assertEqual(library_list(self.client, self.user)[0]["item"]["images"]["poster"]["url"], images["poster"]["url"])

    def test_uploaded_artwork_gets_point_colors(self):
        images = self.upload_both()
        artwork = UserMediaArtwork.objects.get(user=self.user, media=self.media)
        self.assertRegex(artwork.poster_point_color, r"^#[0-9a-f]{6}$")
        self.assertRegex(artwork.backdrop_point_color, r"^#[0-9a-f]{6}$")
        self.assertEqual(images["point_color"], artwork.poster_point_color)

    def test_a_missing_point_color_is_worked_out_again_when_the_work_is_read(self):
        images = self.upload_both()
        UserMediaArtwork.objects.filter(user=self.user, media=self.media).update(poster_point_color="")
        # Serving the image leaves it; reading the work fills it in.
        self.client.get(images["poster"]["url"])
        self.assertEqual(UserMediaArtwork.objects.get(user=self.user, media=self.media).poster_point_color, "")
        self.client.get(f"/api/media/items/{self.media.id}")
        self.assertRegex(UserMediaArtwork.objects.get(user=self.user, media=self.media).poster_point_color, r"^#[0-9a-f]{6}$")

    def test_large_artwork_is_stored_as_webp_within_the_size_limit(self):
        images = self.upload_both()
        for kind, size in (("poster", (1600, 2400)), ("backdrop", (2500, 1000))):
            with self.subTest(kind=kind):
                delivered = self.client.get(images[kind]["url"])
                with Image.open(io.BytesIO(b"".join(delivered.streaming_content))) as stored:
                    self.assertEqual((stored.format, stored.size), ("WEBP", size))

    def test_smaller_artwork_keeps_its_resolution(self):
        delivered = self.client.get(self.upload("poster", (600, 900))["poster"]["url"])
        with Image.open(io.BytesIO(b"".join(delivered.streaming_content))) as stored:
            self.assertEqual(stored.size, (600, 900))

    def test_another_user_keeps_seeing_the_provider_images(self):
        images = self.upload_both()
        other_user = get_user_model().objects.create_user(username="other-artwork-user", password="Strong-pass-123")
        TrackingEntry.objects.create(user=other_user, media=self.media)
        other_client = Client()
        other_client.force_login(other_user)

        other_images = other_client.get(f"/api/media/items/{self.media.id}").json()["images"]

        self.assertFalse(other_images["poster"]["custom"])
        self.assertFalse(other_images["backdrop"]["custom"])
        self.assertEqual((other_images["backdrop"]["focus"]["x"], other_images["backdrop"]["focus"]["y"]), (0.5, 0.5))
        self.assertNotIn("/custom/", other_images["poster"]["url"])
        self.assertNotIn("/custom/", other_images["backdrop"]["url"])
        self.assertEqual(other_client.get(images["poster"]["url"]).status_code, 404)

    def test_uploaded_artwork_survives_a_provider_refresh(self):
        images = self.upload_both()
        self.media.refresh_from_db()
        # The provider's images stay stored under the uploaded ones.
        self.assertEqual(self.media.poster_url, self.poster_source)
        self.assertEqual(self.media.metadata["catalog"]["overview"]["backdrop_url"], self.backdrop_source)
        self.media.poster_url = "https://images.example.com/refreshed-poster.jpg"
        self.media.metadata = {"normalized": {"backdrop_url": "https://images.example.com/refreshed-backdrop.jpg"}}
        self.media.save(update_fields=["poster_url", "metadata", "updated_at"])

        refreshed = self.client.get(f"/api/media/items/{self.media.id}").json()["images"]

        self.assertEqual(refreshed["poster"]["url"], images["poster"]["url"])
        self.assertEqual(refreshed["backdrop"]["url"], images["backdrop"]["url"])
        self.assertAlmostEqual(refreshed["backdrop"]["focus"]["x"], 0.72)
        self.assertAlmostEqual(refreshed["backdrop"]["focus"]["y"], 0.28)

    def test_the_backdrop_focus_moves_only_within_the_image(self):
        self.upload_both()
        focused = self.move_focus(0.4, 0.75)
        self.assertEqual(focused.status_code, 200)
        self.assertAlmostEqual(focused.json()["item"]["images"]["backdrop"]["focus"]["x"], 0.4)
        self.assertAlmostEqual(focused.json()["item"]["images"]["backdrop"]["focus"]["y"], 0.75)

        self.assertEqual(self.move_focus(1.1, 0.5).status_code, 400)
        artwork = UserMediaArtwork.objects.get(user=self.user, media=self.media)
        self.assertAlmostEqual(artwork.backdrop_focus_x, 0.4)
        self.assertAlmostEqual(artwork.backdrop_focus_y, 0.75)

    def test_removing_artwork_restores_the_provider_images_one_at_a_time(self):
        self.upload_both()

        images = self.remove("poster")
        self.assertFalse(images["poster"]["custom"])
        self.assertEqual(images["poster"]["url"], images["poster"]["default_url"])
        self.assertTrue(images["backdrop"]["custom"])

        images = self.remove("backdrop")
        self.assertFalse(images["backdrop"]["custom"])
        self.assertEqual(images["backdrop"]["url"], images["backdrop"]["default_url"])
        self.assertEqual((images["backdrop"]["focus"]["x"], images["backdrop"]["focus"]["y"]), (0.5, 0.5))
        self.assertFalse(UserMediaArtwork.objects.filter(user=self.user, media=self.media).exists())

    def test_an_unreadable_image_is_refused(self):
        response = self.save(poster="replace", poster_file=SimpleUploadedFile("broken.png", b"not-an-image", content_type="image/png"))
        self.assertEqual(response.status_code, 400)
        self.assertFalse(UserMediaArtwork.objects.filter(user=self.user, media=self.media).exists())

    def test_removing_both_at_once_drops_the_artwork(self):
        self.upload_both()
        images = self.save(poster="remove", backdrop="remove").json()["item"]["images"]
        self.assertFalse(images["poster"]["custom"] or images["backdrop"]["custom"])
        self.assertFalse(UserMediaArtwork.objects.filter(user=self.user, media=self.media).exists())
        self.assertEqual(self.artwork_files(), [])

    def test_one_changes_while_the_other_is_kept(self):
        before = self.upload_both()
        images = self.upload("poster", (600, 900))
        self.assertNotEqual(images["poster"]["url"], before["poster"]["url"])
        self.assertEqual(images["backdrop"]["url"], before["backdrop"]["url"])
        self.assertAlmostEqual(images["backdrop"]["focus"]["x"], 0.72)
        self.assertEqual(self.artwork_files(), ["backdrop", "poster"])

    def test_a_refused_backdrop_saves_no_poster_either(self):
        before = self.upload_both()
        artwork = UserMediaArtwork.objects.get(user=self.user, media=self.media)
        refusals = [
            {"backdrop": "replace", "backdrop_file": SimpleUploadedFile("broken.png", b"not-an-image", content_type="image/png"), "focus_x": "0.5", "focus_y": "0.5"},
            {"backdrop": "replace", "backdrop_file": self.image("backdrop", (3200, 1800)), "focus_x": "1.5", "focus_y": "0.5"},
            {"backdrop": "replace"},
            {"backdrop": "focus"},
            {"backdrop": "paint"},
        ]
        for fields in refusals:
            with self.subTest(fields={key: value for key, value in fields.items() if not key.endswith("_file")}):
                response = self.save(poster="replace", poster_file=self.image("poster", (600, 900)), **fields)
                self.assertEqual(response.status_code, 400, response.content)
                stored = UserMediaArtwork.objects.get(user=self.user, media=self.media)
                self.assertEqual((stored.poster_revision, stored.backdrop_revision), (artwork.poster_revision, artwork.backdrop_revision))
                self.assertEqual(self.artwork_files(), ["backdrop", "poster"])
        self.assertEqual(self.client.get(f"/api/media/items/{self.media.id}").json()["images"]["poster"]["url"], before["poster"]["url"])

    def test_a_file_comes_only_with_a_replacement(self):
        for fields in (
            {"poster": "focus"},
            {"poster": "keep", "poster_file": self.image("poster", (600, 900))},
            {"backdrop": "remove", "backdrop_file": self.image("backdrop", (3200, 1800))},
        ):
            with self.subTest(fields=list(fields)):
                self.assertEqual(self.save(**fields).status_code, 400)
        self.assertFalse(UserMediaArtwork.objects.filter(user=self.user, media=self.media).exists())

    def test_moving_a_backdrop_that_is_gone_saves_nothing(self):
        self.upload("poster", (600, 900))
        poster = UserMediaArtwork.objects.get(user=self.user, media=self.media).poster_revision
        response = self.save(poster="remove", backdrop="focus", focus_x="0.2", focus_y="0.2")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(UserMediaArtwork.objects.get(user=self.user, media=self.media).poster_revision, poster)
