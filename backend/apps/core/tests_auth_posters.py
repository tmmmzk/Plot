import json
import tempfile
from datetime import datetime, timezone as dt_timezone
from pathlib import Path
from unittest.mock import patch

import httpx
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import Client, SimpleTestCase, TestCase, TransactionTestCase, override_settings
from plot.test_client import CatalogClient as Client

from apps.media.image_sources import (
    DownloadedImage,
    ImageFetchError,
    auth_poster_image_url,
    auth_poster_revision,
    auth_poster_source_url,
    public_image_url,
)
from apps.providers.models import ProviderConfig
from apps.providers.types import ProviderSearchResult, ProviderSearchResults

from .admin_common import enforce_auth_poster_search_rate_limit
from .api_errors import ApiError
from .models import AuthPoster

User = get_user_model()


class AuthPosterApiTests(TestCase):
    def setUp(self):
        cache.clear()
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.settings_override = override_settings(
            PLOT_IMAGE_ROOT=Path(self.temporary_directory.name),
            PLOT_IMAGE_ALLOWED_HOSTS=["image.tmdb.org"],
        )
        self.settings_override.enable()
        self.admin = User.objects.create_user(
            username="poster-admin",
            password="Strong-pass-123!",
            is_staff=True,
        )
        self.user = User.objects.create_user(
            username="poster-user",
            password="Strong-pass-123!",
        )
        self.admin_client, self.admin_csrf = self.make_client(self.admin)
        self.user_client, self.user_csrf = self.make_client(self.user)
        self.provider, _ = ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={
                "display_name": "TMDB",
                "enabled": True,
                "media_types": ["movie", "tv"],
                "capabilities": ["search", "details"],
            },
        )
        self.provider.set_credentials({"api_key": "test-key"})
        self.provider.save(update_fields=["encrypted_credentials"])

    def tearDown(self):
        cache.clear()
        self.settings_override.disable()
        self.temporary_directory.cleanup()

    @staticmethod
    def make_client(user):
        client = Client(enforce_csrf_checks=True)
        client.force_login(user)
        client.get("/api/auth/csrf")
        return client, client.cookies["csrftoken"].value

    @staticmethod
    def selection(**overrides):
        return {
            "tmdb_id": 101,
            "media_type": "movie",
            "title": "Example Movie",
            "year": 2025,
            "poster_path": "/example-poster.jpg",
            **overrides,
        }

    @staticmethod
    def put(client, csrf, posters):
        return client.put(
            "/api/admin/auth-posters",
            data=json.dumps({"posters": posters}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=csrf,
        )

    def test_searching_posters_is_staff_only(self):
        self.assertEqual(Client().get("/api/admin/auth-posters/search", {"query": "example"}).status_code, 401)
        self.assertEqual(self.user_client.get("/api/admin/auth-posters/search", {"query": "example"}).status_code, 403)

    @patch("apps.core.api_routes.auth_posters.search_provider_cached")
    def test_search_previews_only_valid_tmdb_posters_through_the_proxy(self, search):
        search.return_value = ProviderSearchResults([
            ProviderSearchResult(
                provider_key="tmdb", provider_name="TMDB", provider_id="101", media_type="movie", title="Example Movie", year=2025,
                poster_url="https://untrusted.invalid/poster.jpg", raw={"poster_path": "/example-poster.jpg"},
            ),
            ProviderSearchResult(
                provider_key="tmdb", provider_name="TMDB", provider_id="102", media_type="movie", title="Invalid poster",
                poster_url="https://image.tmdb.org/t/p/w500/invalid.svg", raw={"poster_path": "/invalid.svg"},
            ),
        ])

        response = self.admin_client.get("/api/admin/auth-posters/search", {"query": "example"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()), 1)
        # The preview is built from TMDB's poster path, not the URL the result came with.
        self.assertEqual(response.json()[0]["poster_path"], "/example-poster.jpg")
        self.assertTrue(response.json()[0]["image_url"].startswith("/images/proxy/"))
        search.assert_called_once_with(self.provider, "example", ["movie", "tv"], cache_namespace="auth-posters")

    def test_saving_posters_needs_staff_and_csrf(self):
        payload = [self.selection()]
        missing_csrf = self.admin_client.put("/api/admin/auth-posters", data=json.dumps({"posters": payload}), content_type="application/json")
        self.assertEqual(missing_csrf.status_code, 403)
        self.assertEqual(self.put(self.user_client, self.user_csrf, payload).status_code, 403)
        self.assertFalse(AuthPoster.objects.exists())

    @patch("apps.core.admin_common.cache_auth_poster")
    def test_saved_posters_appear_on_the_sign_in_page_from_this_server_only(self, cache_poster):
        self.assertEqual(self.put(self.admin_client, self.admin_csrf, [self.selection()]).status_code, 200)
        self.assertEqual(list(AuthPoster.objects.values_list("position", flat=True)), [0])
        cache_poster.assert_called_once_with("/example-poster.jpg")

        public_response = Client().get("/api/auth/posters")

        self.assertEqual(public_response.status_code, 200)
        manifest = public_response.json()
        self.assertEqual(set(manifest), {"posters", "items", "registration_open"})
        self.assertEqual(manifest["posters"], [auth_poster_image_url("/example-poster.jpg")])
        self.assertEqual(manifest["items"], [{
            "tmdb_id": 101, "media_type": "movie", "title": "Example Movie", "year": 2025, "image_url": manifest["posters"][0],
        }])
        self.assertFalse(manifest["registration_open"])
        self.assertNotIn("image.tmdb.org", public_response.content.decode())

    @patch("apps.core.admin_common.cache_auth_poster")
    def test_the_sign_in_posters_are_cached_until_they_change(self, cache_poster):
        self.put(self.admin_client, self.admin_csrf, [self.selection()])
        public_response = Client().get("/api/auth/posters")
        self.assertIn("public", public_response["Cache-Control"])
        self.assertEqual(Client().get("/api/auth/posters", HTTP_IF_NONE_MATCH=public_response["ETag"]).status_code, 304)

        AuthPoster.objects.update(title="Updated title")
        updated_response = Client().get("/api/auth/posters", HTTP_IF_NONE_MATCH=public_response["ETag"])

        self.assertEqual(updated_response.status_code, 200)
        self.assertEqual(updated_response.json()["items"][0]["title"], "Updated title")
        self.assertNotEqual(updated_response["ETag"], public_response["ETag"])

    @override_settings(PLOT_ALLOW_REGISTRATION=False)
    def test_public_manifest_reports_registration_state(self):
        User.objects.all().delete()
        bootstrap_response = Client().get("/api/auth/posters")
        self.assertTrue(bootstrap_response.json()["registration_open"])

        User.objects.create_user(username="first-user", password="Strong-pass-123!")
        closed_response = Client().get("/api/auth/posters")
        self.assertFalse(closed_response.json()["registration_open"])
        self.assertNotEqual(bootstrap_response["ETag"], closed_response["ETag"])

        with self.settings(PLOT_ALLOW_REGISTRATION=True):
            open_response = Client().get("/api/auth/posters")
        self.assertTrue(open_response.json()["registration_open"])

    @patch("apps.core.api_routes.auth_posters.popular_tmdb_cached")
    def test_ranking_returns_balanced_validated_tmdb_candidates(self, popular):
        popular.return_value = [
            ProviderSearchResult(
                provider_key="tmdb",
                provider_name="TMDB",
                provider_id="201",
                media_type="movie",
                title="Popular Movie",
                poster_url="https://image.tmdb.org/t/p/w500/popular-movie.jpg",
                raw={"poster_path": "/popular-movie.jpg"},
            ),
            ProviderSearchResult(
                provider_key="tmdb",
                provider_name="TMDB",
                provider_id="202",
                media_type="tv",
                title="Popular TV",
                poster_url="https://image.tmdb.org/t/p/w500/popular-tv.jpg",
                raw={"poster_path": "/popular-tv.jpg"},
            ),
            ProviderSearchResult(
                provider_key="tmdb",
                provider_name="TMDB",
                provider_id="203",
                media_type="movie",
                title="Invalid",
                raw={"poster_path": "/invalid.svg"},
            ),
        ]

        response = self.admin_client.get("/api/admin/auth-posters/ranking")

        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["media_type"] for item in response.json()], ["movie", "tv"])
        self.assertTrue(all(item["image_url"].startswith("/images/proxy/") for item in response.json()))
        popular.assert_called_once_with(self.provider, ["movie", "tv"], limit=30)

    @patch("apps.core.api_routes.auth_posters.popular_tmdb_cached", side_effect=httpx.ReadTimeout("timed out"))
    def test_ranking_reports_tmdb_timeout_without_exposing_upstream_details(self, popular):
        response = self.admin_client.get("/api/admin/auth-posters/ranking")

        self.assertEqual(response.status_code, 504)
        self.assertEqual(response.json()["code"], "tmdb_timeout")
        self.assertNotIn("api_key", response.content.decode())

    @patch("apps.core.admin_common.cache_auth_poster")
    def test_update_accepts_thirty_posters_and_rejects_more(self, cache_poster):
        posters = [
            self.selection(tmdb_id=index + 1, poster_path=f"/poster-{index + 1}.jpg")
            for index in range(30)
        ]
        accepted = self.put(self.admin_client, self.admin_csrf, posters)
        self.assertEqual(accepted.status_code, 200)
        self.assertEqual(AuthPoster.objects.count(), 30)

        rejected = self.put(
            self.admin_client,
            self.admin_csrf,
            [*posters, self.selection(tmdb_id=31, poster_path="/poster-31.jpg")],
        )
        self.assertEqual(rejected.status_code, 400)
        self.assertEqual(AuthPoster.objects.count(), 30)
        self.assertEqual(cache_poster.call_count, 30)

    @patch("apps.core.admin_common.cache_auth_poster")
    def test_invalid_poster_path_is_rejected_before_fetch(self, cache_poster):
        response = self.put(
            self.admin_client,
            self.admin_csrf,
            [self.selection(poster_path="https://attacker.invalid/poster.jpg")],
        )

        self.assertEqual(response.status_code, 400)
        self.assertFalse(AuthPoster.objects.exists())
        cache_poster.assert_not_called()

    @patch("apps.core.admin_common.cache_auth_poster", side_effect=ImageFetchError("unavailable"))
    def test_cache_failure_preserves_previous_selection(self, cache_poster):
        previous = AuthPoster.objects.create(
            tmdb_id=7,
            media_type="tv",
            title="Previous",
            year=2024,
            poster_path="/previous.jpg",
            revision=auth_poster_revision("/previous.jpg"),
            position=0,
        )

        response = self.put(self.admin_client, self.admin_csrf, [self.selection()])

        self.assertEqual(response.status_code, 502)
        self.assertEqual(list(AuthPoster.objects.values_list("id", flat=True)), [previous.id])
        cache_poster.assert_called_once_with("/example-poster.jpg")


class AuthPosterImageTests(TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.settings_override = override_settings(
            PLOT_IMAGE_ROOT=Path(self.temporary_directory.name),
            PLOT_IMAGE_ALLOWED_HOSTS=["image.tmdb.org"],
        )
        self.settings_override.enable()
        AuthPoster.objects.create(
            tmdb_id=101,
            media_type="movie",
            title="Example Movie",
            year=2025,
            poster_path="/example-poster.jpg",
            revision=auth_poster_revision("/example-poster.jpg"),
            position=0,
        )

    def tearDown(self):
        self.settings_override.disable()
        self.temporary_directory.cleanup()

    @patch("apps.media.image_storage.download_remote_image")
    def test_selected_poster_is_public_immutable_and_lazily_recovers_cache(self, download):
        download.return_value = DownloadedImage(
            content=b"cached-poster",
            content_type="image/jpeg",
            extension=".jpg",
        )
        path = auth_poster_image_url("/example-poster.jpg")

        with self.assertNumQueries(1):
            first = Client().get(path)
        first_content = b"".join(first.streaming_content)
        with self.assertNumQueries(1):
            second = Client().get(path)
        second_content = b"".join(second.streaming_content)

        self.assertEqual(first.status_code, 200)
        self.assertEqual(first_content, b"cached-poster")
        self.assertEqual(second_content, b"cached-poster")
        self.assertEqual(first["Cache-Control"], "public, max-age=31536000, immutable")
        self.assertEqual(first["Cross-Origin-Resource-Policy"], "same-origin")
        self.assertNotIn("Cookie", first.get("Vary", ""))
        self.assertEqual(download.call_count, 1)

        accelerated = Client().get(path, HTTP_X_PLOT_IMAGE_ACCEL="1")
        self.assertTrue(accelerated["X-Accel-Redirect"].startswith("/_protected_images/permanent/auth-posters/"))

    @patch("apps.media.image_storage.download_remote_image")
    def test_unselected_revision_is_not_downloaded(self, download):
        response = Client().get(auth_poster_image_url("/not-selected.jpg"))

        self.assertEqual(response.status_code, 404)
        download.assert_not_called()

    @patch("apps.media.image_storage.download_remote_image")
    def test_selected_poster_promotes_matching_proxy_cache_without_redownload(self, download):
        download.return_value = DownloadedImage(
            content=b"preview-cache",
            content_type="image/jpeg",
            extension=".jpg",
        )
        user = User.objects.create_user(username="poster-preview-admin", password="Strong-pass-123!")
        authenticated = Client()
        authenticated.force_login(user)
        source = auth_poster_source_url("/example-poster.jpg")

        preview = authenticated.get(public_image_url(source))
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(b"".join(preview.streaming_content), b"preview-cache")

        public = Client().get(auth_poster_image_url("/example-poster.jpg"))

        self.assertEqual(public.status_code, 200)
        self.assertEqual(b"".join(public.streaming_content), b"preview-cache")
        self.assertEqual(download.call_count, 1)


class AuthPosterRevisionMigrationTests(TransactionTestCase):
    migrate_from = ("core", "0016_userpreferences_show_voice_actor_info")
    migrate_to = ("core", "0017_authposter_w342_revisions")

    def test_saved_posters_move_to_the_smaller_posters_revisions(self):
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        OldPoster = executor.loader.project_state([self.migrate_from]).apps.get_model("core", "AuthPoster")
        saved = OldPoster.objects.create(
            tmdb_id=101, media_type="movie", title="Example Movie", poster_path="/example-poster.jpg",
            revision="0123456789abcdef0123", position=0,
        )
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_to])
            poster = AuthPoster.objects.get(pk=saved.pk)
            self.assertEqual(poster.revision, auth_poster_revision("/example-poster.jpg"))
            self.assertEqual(Client().get("/api/auth/posters").json()["posters"], [f"/images/auth-posters/{poster.revision}"])
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())


class AuthPosterSearchRateLimitTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def at(self, seconds):
        return patch("apps.media.rate_limits.timezone.now", return_value=datetime.fromtimestamp(seconds, tz=dt_timezone.utc))

    def test_a_counter_left_without_expiry_blocks_only_its_own_minute(self):
        cache.set("auth-poster-search-rate:v2:1:10", 273, timeout=None)
        with self.at(659), self.assertRaises(ApiError) as refused:
            enforce_auth_poster_search_rate_limit(1)
        self.assertEqual((refused.exception.status_code, refused.exception.code), (429, "too_many_poster_searches"))
        with self.at(660):
            enforce_auth_poster_search_rate_limit(1)

    def test_an_old_counter_without_expiry_does_not_block(self):
        cache.set("auth-poster-search-rate:1", 273, timeout=None)
        with self.at(600):
            enforce_auth_poster_search_rate_limit(1)
