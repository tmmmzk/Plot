"""Exercise the catalog endpoints a user browses before adding a work: search, discover and provider details."""

import json
from unittest.mock import patch

import httpx

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from plot.test_client import CatalogClient as Client, addition_request

from apps.media.models import MediaItem, TrackingEntry
from apps.providers.cache import search_cache_namespace
from apps.providers.discover import DiscoverSection
from apps.providers.models import ProviderConfig
from apps.providers.test_support import StubClient
from apps.providers.types import ProviderSearchResult, ProviderSearchResults, SearchCacheError


@override_settings(PLOT_IMAGE_ALLOWED_HOSTS=["example.com"])
class CatalogApiTestCase(TestCase):
    def setUp(self):
        cache.clear()
        self.user = get_user_model().objects.create_user(username="catalog-user", password="Strong-pass-123")
        ProviderConfig.objects.update_or_create(
            provider_key="open-library",
            defaults={
                "display_name": "Open Library",
                "enabled": True,
                "media_types": ["book"],
                "capabilities": ["search", "details"],
            },
        )
        self.client = Client(enforce_csrf_checks=True)
        self.client.force_login(self.user)
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value

    def search_returning(self, *results):
        return patch(
            "apps.providers.search.search_enabled_providers",
            return_value=(ProviderSearchResults(list(results)), [], False),
        )


class SearchApiTests(CatalogApiTestCase):
    def test_invalid_media_type_is_rejected_before_provider_calls(self):
        with patch("apps.providers.search.search_enabled_providers") as search:
            response = self.client.get("/api/media/search", {"query": "book", "media_type": "invalid"})
        self.assertEqual(response.status_code, 400)
        search.assert_not_called()

    def test_query_is_normalized_before_provider_calls(self):
        with self.search_returning() as search:
            response = self.client.get(
                "/api/media/search",
                {"query": "  Ｆｏｏ　bar ", "media_type": "book"},
            )
        self.assertEqual(response.status_code, 200)
        search.assert_called_once_with(
            "Foo bar",
            "book",
            cache_namespace=search_cache_namespace(self.user.id),
            search_sources={},
            page=1,
        )

    def test_results_preview_only_what_their_card_shows(self):
        result = ProviderSearchResult(
            provider_key="open-library",
            provider_name="Open Library",
            provider_id="/works/OL2W",
            media_type="book",
            title="Preview Book",
            raw={"author_name": ["Writer", "Second", "Third", "Fourth"], "number_of_pages_median": 240},
        )
        with self.search_returning(result):
            response = self.client.get("/api/media/search", {"query": "preview", "media_type": "book"})
        self.assertEqual(response.status_code, 200)
        item = response.json()["results"][0]
        # The card lists three creators; the catalog screen fetches the rest of the facts.
        self.assertEqual(item["preview"], {
            "edition": None, "volume": None, "game_type": None, "version_title": None, "platforms": [], "creators": ["Writer", "Second", "Third"],
        })
        self.assertNotIn("catalog", item)
        self.assertIsNone(item["total"])

    def test_a_result_already_in_the_library_links_the_users_record(self):
        owned = MediaItem.objects.create(
            media_type="book", title="Owned Book", primary_provider="open-library", primary_provider_id="/works/OL1W",
        )
        # Filed by the user under another category, which the work's address follows.
        TrackingEntry.objects.create(user=self.user, media=owned, playthrough=1, status="completed", library_category="manga")
        latest = TrackingEntry.objects.create(user=self.user, media=owned, playthrough=2, status="in_progress", library_category="manga")
        results = [
            ProviderSearchResult(provider_key="open-library", provider_name="Open Library", provider_id=provider_id,
                                 media_type="book", title=title, raw={})
            for provider_id, title in [("/works/OL1W", "Owned Book"), ("/works/OL2W", "New Book")]
        ]
        with self.search_returning(*results):
            response = self.client.get("/api/media/search", {"query": "book", "media_type": "book"})
        self.assertEqual(
            [item["library_entry"] for item in response.json()["results"]],
            [{"id": latest.id, "category": "manga", "slug": owned.slug}, None],
        )

    def test_national_library_authors_come_without_their_role_words(self):
        author = "저자: 가상 작가 ;역자: 가상 번역가"
        for raw in [{"AUTHOR": author}, {"author": author}]:
            with self.subTest(raw=raw):
                result = ProviderSearchResult(
                    provider_key="national-library-korea", provider_name="국립중앙도서관",
                    provider_id="1", media_type="book", title="가상 만화", raw=raw,
                )
                with self.search_returning(result):
                    response = self.client.get("/api/media/search", {"query": "가상 만화", "media_type": "book"})
                self.assertEqual(response.status_code, 200)
                item = response.json()["results"][0]
                # The card previews the creators, not the translator; no display line repeats them.
                self.assertEqual(item["preview"]["creators"], ["가상 작가"])
                self.assertNotIn("subtitle", item)
                self.assertNotIn("raw", item)

    @override_settings(PLOT_SEARCH_REQUESTS_PER_MINUTE=1)
    def test_search_is_rate_limited_per_user(self):
        with self.search_returning():
            first = self.client.get("/api/media/search", {"query": "first", "media_type": "book"})
            second = self.client.get("/api/media/search", {"query": "second", "media_type": "book"})
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 429)


class DiscoverApiTests(CatalogApiTestCase):
    def test_invalid_media_type_is_rejected_before_provider_calls(self):
        with patch("apps.providers.discover.discover_media_type") as discover:
            response = self.client.get("/api/media/discover", {"media_type": "invalid"})
        self.assertEqual(response.status_code, 400)
        discover.assert_not_called()

    def test_sections_preview_only_what_their_cards_show(self):
        result = ProviderSearchResult(
            provider_key="yes24",
            provider_name="YES24",
            provider_id="123",
            media_type="book",
            title="New Book",
            year=2026,
            poster_url="https://example.com/book.jpg",
            raw={"author": "Writer", "pages": 320},
        )
        sections = [DiscoverSection(key="realtime", items=[result])]
        with patch("apps.providers.discover.discover_media_type", return_value=(sections, [])) as discover:
            response = self.client.get("/api/media/discover", {"media_type": "book"})

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["media_type"], "book")
        # The screen names a section by its key.
        self.assertEqual(payload["sections"][0], {"key": "realtime", "items": payload["sections"][0]["items"]})
        # A result previews only its card; opening it fetches the details.
        self.assertEqual(payload["sections"][0]["items"][0]["preview"]["creators"], ["Writer"])
        self.assertNotIn("catalog", payload["sections"][0]["items"][0])
        discover.assert_called_once_with("book", limit=20)

    def test_requires_authentication(self):
        response = Client().get("/api/media/discover", {"media_type": "movie"})
        self.assertEqual(response.status_code, 401)


@patch("apps.media.image_storage.clear_proxy_image_cache")
class SearchCacheClearApiTests(CatalogApiTestCase):
    """Which namespaces a clear touches is the providers cache's rule; these check the endpoint reaches it."""

    def clear(self):
        return self.client.delete("/api/media/search/cache", HTTP_X_CSRFTOKEN=self.csrf)

    def test_clearing_moves_the_users_search_cache(self, clear_images):
        previous_namespace = search_cache_namespace(self.user.id)

        response = self.clear()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"ok": True})
        self.assertNotEqual(search_cache_namespace(self.user.id), previous_namespace)
        clear_images.assert_not_called()

    def test_staff_also_clear_the_shared_image_cache(self, clear_images):
        self.user.is_staff = True
        self.user.save(update_fields=["is_staff"])

        self.assertEqual(self.clear().status_code, 200)
        clear_images.assert_called_once_with()

    def test_clearing_again_right_away_is_rate_limited(self, _clear_images):
        self.assertEqual(self.clear().status_code, 200)
        self.assertEqual(self.clear().status_code, 429)

    def test_requires_authentication(self, _clear_images):
        self.assertEqual(Client().delete("/api/media/search/cache").status_code, 401)

    def test_cache_outage_is_reported(self, _clear_images):
        with patch("apps.providers.cache.invalidate_search_cache", side_effect=SearchCacheError):
            self.assertEqual(self.clear().status_code, 503)


class CatalogDetailApiTests(CatalogApiTestCase):
    @patch("apps.providers.search.fetch_provider_detail")
    def test_detail_returns_normalized_provider_metadata(self, fetch_detail):
        fetch_detail.return_value = {
            "_work": {"description": "Preview description", "subjects": ["Fiction"]},
            "_edition": {"number_of_pages": 275},
        }
        response = self.client.get(
            "/api/media/catalog/detail",
            {"provider_key": "open-library", "provider_id": "/works/OL2W", "media_type": "book"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["catalog"]["overview"]["description"], "Preview description")
        self.assertEqual(response.json()["catalog"]["publication"]["edition"]["pages"]["value"], 275)

    @patch("apps.providers.search.fetch_provider_detail", return_value={})
    def test_detail_exposes_rating_sources_without_fetching_rating(self, fetch_detail):
        with patch("apps.providers.http_client.client") as fetch_rating:
            for provider, provider_id, media_type, sources in [
                ("anilist", "1", "anime", ["anilist"]),
                ("open-library", "/works/OL2W", "book", []),
            ]:
                with self.subTest(provider=provider):
                    response = self.client.get("/api/media/catalog/detail", {
                        "provider_key": provider, "provider_id": provider_id, "media_type": media_type,
                    })
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.json()["source"], {"rating_sources": sources})
            fetch_rating.assert_not_called()

    @patch("apps.media.api_routes.catalog.remote_artwork_point_color", return_value="#336699")
    @patch("apps.providers.search.fetch_provider_detail", return_value={})
    def test_detail_returns_server_artwork_point_color(self, fetch_detail, point_color):
        response = self.client.get(
            "/api/media/catalog/detail",
            {
                "provider_key": "open-library",
                "provider_id": "/works/OL2W",
                "media_type": "book",
                "poster_url": "/images/proxy/signed-poster",
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["images"]["point_color"], "#336699")
        point_color.assert_called_once_with("/images/proxy/signed-poster")

    @patch("apps.providers.search.fetch_provider_detail", return_value={})
    def test_preview_rejects_an_id_that_adding_rejects(self, fetch_detail):
        too_long = "/works/" + "OL1W" * 30
        for path in ["/api/media/catalog/detail", "/api/media/catalog/structure"]:
            with self.subTest(path=path):
                response = self.client.get(path, {"provider_key": "open-library", "provider_id": too_long, "media_type": "book"})
                self.assertEqual(response.status_code, 400)
        added = self.client.post(
            "/api/media/library",
            data=json.dumps(addition_request({"provider_key": "open-library", "provider_id": too_long, "media_type": "book", "title": "긴 주소의 책"})),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(added.status_code, 400)
        fetch_detail.assert_not_called()

    @patch("apps.providers.structure.fetch_provider_structure")
    def test_structure_returns_provider_structure(self, fetch_structure):
        fetch_structure.return_value = {
            "kind": "editions",
            "provider": "open-library",
            "selected_group": "",
            "groups": [],
            "items": [],
            "related": [
                {
                    "classification": {"automatic": "book", "basis": "provider_type"},
                    "source": {"provider": "open-library", "id": "/works/OL3W", "url": "https://example.com/related"},
                    "title": "Related Book",
                    "original_title": None,
                    "relation": "OTHER",
                    "media_type": "book",
                    "images": {"poster": {"url": "https://example.com/related.jpg"}},
                    "release_year": 2024,
                }
            ],
        }

        response = self.client.get(
            "/api/media/catalog/structure",
            {"provider_key": "open-library", "provider_id": "/works/OL2W", "media_type": "book"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["related"][0]["title"], "Related Book")
        self.assertTrue(response.json()["related"][0]["images"]["poster"]["url"].startswith("/images/proxy/"))
        fetch_structure.assert_called_once_with(
            "open-library",
            "/works/OL2W",
            "book",
            group="",
        )

    @patch("apps.providers.characters.fetch_character_detail")
    def test_character_detail_returns_provider_profile(self, fetch_character_detail):
        ProviderConfig.objects.update_or_create(
            provider_key="anilist",
            defaults={
                "display_name": "AniList",
                "enabled": True,
                "media_types": ["anime"],
                "capabilities": ["search", "details"],
            },
        )
        fetch_character_detail.return_value = {
            "provider_key": "anilist",
            "entity_type": "character",
            "ref": {"provider": "anilist", "entity_type": "character", "provider_id": "10"},
            "name": "Hero",
            "native_name": "勇者",
            "alternative_names": [
                {"text": "The Hero", "spoiler": False},
                {"text": "Secret alias", "spoiler": True},
            ],
            "image_url": "https://example.com/hero.jpg",
            "description": "Description",
            "gender": None,
            "birth_date": None,
            "age": None,
            "height": "161 cm",
            "blood_type": None,
            "external_url": "https://anilist.co/character/10",
            "appearances": [],
        }

        response = self.client.get("/api/media/characters/detail", {
            "provider_key": "anilist",
            "entity_type": "character", "entity_id": "10",
        })

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["name"], "Hero")
        self.assertEqual(response.json()["alternative_names"], [
            {"text": "The Hero", "spoiler": False},
            {"text": "Secret alias", "spoiler": True},
        ])
        self.assertTrue(response.json()["image_url"].startswith("/images/proxy/"))
        self.assertIsNone(response.json()["gender"])
        fetch_character_detail.assert_called_once_with("anilist", entity_id="10")


class CatalogRatingApiTests(CatalogApiTestCase):
    query = {"source": "anilist", "provider_key": "anilist", "provider_id": "154587", "media_type": "anime"}

    def setUp(self):
        super().setUp()
        ProviderConfig.objects.update_or_create(
            provider_key="anilist",
            defaults={
                "display_name": "AniList", "enabled": True, "media_types": ["anime", "manga"],
                "capabilities": ["search", "details"],
            },
        )

    @patch("apps.providers.http_client.client")
    def test_rating_answers_the_read_score(self, client):
        client.return_value = StubClient({"data": {"Media": {"averageScore": 91, "stats": {"scoreDistribution": [{"score": 100, "amount": 5}]}}}})
        response = self.client.get("/api/media/catalog/rating", self.query)
        self.assertEqual(response.status_code, 200)
        rating = response.json()
        self.assertEqual((rating["score"], rating["scored"]), ({"value": 91.0, "scale": 100}, 5))
        self.assertEqual(rating["distribution"], [{"score": 100, "count": 5}])

    @patch("apps.providers.http_client.client")
    def test_a_work_the_provider_does_not_know_is_not_found(self, client):
        request = httpx.Request("POST", "https://graphql.anilist.co")
        client.return_value = StubClient()
        client.return_value.responses.append(httpx.Response(404, json={"errors": [{"message": "Not Found.", "status": 404}]}, request=request))
        self.assertEqual(self.client.get("/api/media/catalog/rating", self.query).status_code, 404)

    @patch("apps.providers.http_client.client")
    def test_an_outage_says_so(self, client):
        client.return_value = StubClient({"errors": [{"message": "This API has been temporarily disabled due to severe stability issues."}]})
        response = self.client.get("/api/media/catalog/rating", self.query)
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json()["code"], "anilist_outage")

    @patch("apps.providers.http_client.client")
    def test_a_provider_without_ratings_has_none(self, fetch_rating):
        response = self.client.get("/api/media/catalog/rating", {**self.query, "provider_key": "open-library", "provider_id": "/works/OL2W", "media_type": "book"})
        self.assertEqual(response.status_code, 404)
        fetch_rating.assert_not_called()
