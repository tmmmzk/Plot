import json
from unittest.mock import patch

import httpx
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase

from apps.providers.pagination import max_results
from apps.providers.search import (
    search_enabled_providers,
    search_provider,
    search_provider_cached,
)
from apps.providers.types import (
    ProviderSearchError,
    ProviderSearchResult,
    ProviderSearchResults,
)

from .models import ProviderConfig


class PaginationTests(TestCase):
    def setUp(self):
        cache.clear()
        ProviderConfig.objects.all().update(enabled=False)
        self.provider, _ = ProviderConfig.objects.update_or_create(provider_key="yes24", defaults={
            "display_name": "YES24", "enabled": True, "capabilities": ["search"], "media_types": ["book"], "settings": {},
        })
        self.provider.set_credentials({"api_key": "test", "access_token": "test", "client_id": "test", "cert_key": "test"})
        self.provider.save()
        self.client.force_login(get_user_model().objects.create_user(username="pagination"))

    def response(self, payload):
        return httpx.Response(200, content=json.dumps(payload), request=httpx.Request("GET", "https://example.com"))

    @patch("apps.providers.http_client.client")
    def test_all_adapters_send_second_page_and_detect_end(self, client):
        http = client.return_value.__enter__.return_value
        for key, native, payload, page_key in [
            ("yes24", "book", {"data": {"items": [], "totalCount": 20}}, "page"),
            ("kakao-books", "book", {"documents": [], "meta": {"is_end": True, "pageable_count": 20}}, "page"),
            ("national-library-korea", "book", {"docs": [], "TOTAL_COUNT": "20"}, "page_no"),
            ("open-library", "book", {"docs": [], "numFound": 20}, "page"),
            ("tmdb", "movie", {"results": [], "total_pages": 1}, "page"),
        ]:
            with self.subTest(provider=key):
                self.provider.provider_key = key
                http.get.return_value = self.response(payload)
                results = search_provider(self.provider, "query", [native], page=2)
                self.assertEqual(http.get.call_args.kwargs["params"][page_key], 2)
                self.assertFalse(results.has_more)
                self.assertEqual(results.pagination[0]["page"], 2)
                self.assertEqual(results.pagination[0]["total_pages"], 1)
        self.provider.provider_key = "igdb"
        http.post.return_value = self.response([])
        self.assertFalse(search_provider(self.provider, "query", ["game"], page=2).has_more)
        self.assertIn("offset 20;", http.post.call_args.kwargs["content"])
        self.provider.provider_key = "anilist"
        http.post.return_value = self.response({"data": {"Page": {"media": [], "pageInfo": {"hasNextPage": False}}}})
        self.assertFalse(search_provider(self.provider, "query", ["manga"], page=2).has_more)
        self.assertEqual(http.post.call_args.kwargs["json"]["variables"]["page"], 2)

    @patch("apps.providers.search.search_provider")
    def test_cache_separates_pages_and_preserves_continuation(self, search):
        info = [{"provider_key": "yes24", "page": 1, "total_pages": 3, "total_results": 44}]
        search.return_value = ProviderSearchResults([], has_more=True, pagination=info)
        self.assertTrue(search_provider_cached(self.provider, "query", ["book"]).has_more)
        self.assertEqual(search_provider_cached(self.provider, "query", ["book"]).pagination, info)
        self.assertTrue(search_provider_cached(self.provider, "query", ["book"]).has_more)
        search_provider_cached(self.provider, "query", ["book"], page=2)
        self.assertEqual(search.call_count, 2)
        self.assertEqual(search.call_args.kwargs["page"], 2)

    @patch("apps.providers.http_client.client")
    def test_igdb_short_and_overlapping_pages_do_not_stop_before_empty_page(self, client):
        self.provider.provider_key = "igdb"
        http = client.return_value.__enter__.return_value
        # Reproduces short pages and overlap observed in live Final Fantasy search.
        for page, ids in enumerate([range(19), range(13, 32), range(32, 52), []], start=1):
            with self.subTest(page=page):
                http.post.return_value = self.response([{"id": value, "name": "Game"} for value in ids])
                results = search_provider(self.provider, "Final Fantasy", ["game"], page=page)
                self.assertEqual(results.has_more, bool(ids))
                self.assertIn(f"offset {(page - 1) * 20};", http.post.call_args.kwargs["content"])


    @patch("apps.providers.search.search_provider_cached")
    def test_filtered_empty_page_keeps_next_page(self, search):
        search.return_value = ProviderSearchResults([
            ProviderSearchResult("yes24", "YES24", "1", "book", "Novel", raw={"goodsType": "도서"})
        ], has_more=True)
        results, problems, has_next = search_enabled_providers("query", "manga", search_sources={"manga": ["yes24"]})
        self.assertEqual(results.results, [])
        self.assertTrue(has_next)

    @patch("apps.providers.search.search_provider_cached")
    def test_failure_is_not_next_page_and_retry_uses_same_page(self, search):
        search.side_effect = ProviderSearchError("temporary")
        for _ in range(2):
            _, problems, has_next = search_enabled_providers("query", page=3)
            self.assertFalse(has_next)
            self.assertEqual(len(problems), 1)

    @patch("apps.providers.search.search_provider")
    def test_exhausted_source_uses_cached_bounds_without_network(self, search):
        search.return_value = ProviderSearchResults(pagination=[{"total_pages": 3}])
        search_provider_cached(self.provider, "query", ["book"])
        search.reset_mock()
        results, problems, has_next = search_enabled_providers("query", page=20)
        self.assertEqual(results.pagination, [{"total_pages": 3}])
        self.assertFalse(has_next)
        self.assertEqual(problems, [])
        search.assert_not_called()

    @patch("apps.providers.search.search_provider")
    def test_cold_cache_fetches_only_requested_page(self, search):
        search.return_value = ProviderSearchResults(has_more=True)
        _, problems, has_next = search_enabled_providers("query", page=7)
        self.assertEqual(problems, [])
        self.assertTrue(has_next)
        search.assert_called_once_with(self.provider, "query", ["book"], page=7)

    @patch("apps.providers.search.search_provider_cached")
    def test_internal_errors_are_not_disguised_as_provider_failures(self, search):
        search.side_effect = AttributeError("implementation bug")
        with self.assertRaises(AttributeError):
            search_enabled_providers("query")

    @patch("apps.providers.http_client.client")
    def test_invalid_json_is_reported_as_provider_failure(self, client):
        client.return_value.__enter__.return_value.get.return_value = httpx.Response(
            200, text="not json", request=httpx.Request("GET", "https://example.com"))
        results, problems, has_next = search_enabled_providers("query")
        self.assertEqual(results.results, [])
        self.assertEqual(len(problems), 1)
        self.assertFalse(has_next)

    @patch("apps.providers.search.search_provider_cached")
    def test_all_sources_use_requested_page_not_previous_failure_position(self, search):
        ProviderConfig.objects.update_or_create(provider_key="open-library", defaults={
            "display_name": "Open Library", "enabled": True,
            "capabilities": ["search"], "media_types": ["book"],
        })
        search.return_value = ProviderSearchResults([], has_more=True, pagination=[{"total_pages": 50}])
        _, problems, has_next = search_enabled_providers("query", "book", page=7)
        self.assertEqual(problems, [])
        self.assertTrue(has_next)
        self.assertEqual([call.kwargs.get("page", 1) for call in search.call_args_list], [7, 7])

    @patch("apps.providers.search.search_enabled_providers")
    def test_page_only_api_and_input_validation(self, search):
        search.return_value = (ProviderSearchResults(pagination=[{"total_pages": 30}]), [], True)
        for category in ["movie", "tv", "anime", "manga", "game", "book"]:
            result = self.client.get("/api/media/search", {"query": "same", "media_type": category, "page": 20})
            self.assertEqual(result.status_code, 200)
            self.assertEqual(search.call_args.kwargs["page"], 20)
            self.assertEqual(result.json()["pagination"], {"page": 20, "total_pages": 30, "has_next": True})
            self.assertNotIn("next_cursor", result.json())
        for page in ["0", "-1", "10001", "abc", "1.5"]:
            search.reset_mock()
            result = self.client.get("/api/media/search", {"query": "same", "page": page})
            self.assertIn(result.status_code, [400, 422])
            search.assert_not_called()

    @patch("apps.providers.search.search_enabled_providers")
    def test_total_uses_max_not_sum_and_stays_unknown_if_any_source_unknown(self, search):
        for totals, expected in [([3, 50], 50), ([3, None], None), ([0], 0)]:
            search.return_value = (ProviderSearchResults(pagination=[{"total_pages": n} for n in totals]), [], False)
            data = self.client.get("/api/media/search", {"query": "query"}).json()
            self.assertEqual(data["pagination"]["total_pages"], expected)
            self.assertFalse(data["pagination"]["has_next"])

    @patch("apps.providers.search.search_enabled_providers")
    def test_all_failed_and_partial_failure_do_not_fabricate_total(self, search):
        from apps.providers.types import ProviderSearchProblem
        problem = ProviderSearchProblem("anilist", "AniList", "temporary")
        for results, has_next in [(ProviderSearchResults(), False),
                                  (ProviderSearchResults(pagination=[{"total_pages": 3}]), True)]:
            search.return_value = (results, [problem], has_next)
            data = self.client.get("/api/media/search", {"query": "query"}).json()
            self.assertIsNone(data["pagination"]["total_pages"])
            self.assertEqual(data["pagination"]["has_next"], has_next)
            self.assertEqual(len(data["problems"]), 1)

    def test_default_size_is_twenty_and_explicit_setting_is_preserved(self):
        self.assertEqual(max_results(self.provider), 20)
        self.provider.settings = {"max_results": 5}
        self.assertEqual(max_results(self.provider), 5)
