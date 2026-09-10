import json
from unittest.mock import patch

import httpx
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase

from .models import ProviderConfig
from .search import (ProviderSearchResult, ProviderSearchResults, ProviderSearchError,
                     search_provider, search_provider_cached, search_enabled_providers, max_results)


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

    @patch("apps.providers.search.client")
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

    @patch("apps.providers.search.client")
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

    @patch("apps.providers.search.client")
    def test_igdb_short_page_keeps_cursor_even_when_cached(self, client):
        self.provider = ProviderConfig.objects.get(provider_key="igdb")
        self.provider.enabled = True
        self.provider.capabilities = ["search"]
        self.provider.media_types = ["game"]
        self.provider.set_credentials({"client_id": "test", "access_token": "test"})
        self.provider.save()
        client.return_value.__enter__.return_value.post.return_value = self.response([{"id": 1, "name": "Game"}])
        for _ in range(2):
            _, problems, pages = search_enabled_providers("Game", "game", pages={"igdb": 2})
            self.assertEqual(problems, [])
            self.assertEqual(pages, {"igdb": 3})
        self.assertEqual(client.return_value.__enter__.return_value.post.call_count, 1)

    @patch("apps.providers.search.search_provider_cached")
    def test_filtered_empty_page_keeps_next_page(self, search):
        search.return_value = ProviderSearchResults([
            ProviderSearchResult("yes24", "YES24", "1", "book", "Novel", raw={"goodsType": "도서"})
        ], has_more=True)
        results, problems, pages = search_enabled_providers("query", "manga", search_sources={"manga": ["yes24"]})
        self.assertEqual(results, [])
        self.assertEqual(pages, {"yes24": 2})

    @patch("apps.providers.search.search_provider_cached")
    def test_exhausted_sources_are_skipped_and_failure_retries_same_page(self, search):
        search.side_effect = ProviderSearchError("temporary")
        _, problems, pages = search_enabled_providers("query", pages={"yes24": 3})
        self.assertEqual(pages, {"yes24": 3})
        self.assertEqual(len(problems), 1)
        search.reset_mock()
        self.assertEqual(search_enabled_providers("query", pages={}), ([], [], {}))
        search.assert_not_called()

    @patch("apps.media.api.search_enabled_providers")
    def test_cursor_continues_and_rejects_other_search_or_tampering(self, search):
        search.return_value = ([], [], {"yes24": 2})
        first = self.client.get("/api/media/search", {"query": "query", "media_type": "manga"})
        self.assertEqual(first.status_code, 200)
        cursor = first.json()["next_cursor"]
        search.return_value = ([], [], {})
        second = self.client.get("/api/media/search", {"query": "query", "media_type": "manga", "cursor": cursor})
        self.assertEqual(second.status_code, 200)
        self.assertEqual(search.call_args.kwargs["pages"], {"yes24": 2})
        self.assertIsNone(second.json()["next_cursor"])
        search.reset_mock()
        for query, token in [("changed", cursor), ("query", cursor + "bad")]:
            self.assertEqual(self.client.get("/api/media/search", {"query": query, "media_type": "manga", "cursor": token}).status_code, 400)
        search.assert_not_called()

    def test_default_size_is_twenty_and_explicit_setting_is_preserved(self):
        self.assertEqual(max_results(self.provider), 20)
        self.provider.settings = {"max_results": 5}
        self.assertEqual(max_results(self.provider), 5)
