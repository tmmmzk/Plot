import json
from unittest.mock import patch

import httpx
from django.test import TestCase

from apps.providers.adapters.igdb import fetch_igdb_detail
from apps.providers.adapters.kakao_books import fetch_kakao_detail, kakao_provider_id
from apps.providers.adapters.national_library import fetch_national_library_detail
from apps.providers.search import fetch_provider_detail
from apps.providers.types import ProviderSearchError

from .classification import isbn_keys
from .identity import MAX_PROVIDER_ID_LENGTH
from .models import ProviderConfig
from .normalization import normalize_metadata


class BookDetailTests(TestCase):
    def provider(self, key):
        provider, _ = ProviderConfig.objects.update_or_create(provider_key=key, defaults={
            "display_name": key, "enabled": True, "media_types": ["book"], "capabilities": ["search", "details"],
        })
        provider.set_credentials({"api_key": "test", "cert_key": "test", "client_id": "test", "access_token": "test"})
        provider.save()
        return provider

    def response(self, payload, status=200):
        return httpx.Response(status, content=json.dumps(payload), request=httpx.Request("GET", "https://example.com"))

    @patch("apps.providers.http_client.client")
    def test_kakao_selects_exact_isbn_not_first_result(self, client):
        provider = self.provider("kakao-books")
        http = client.return_value.__enter__.return_value
        http.get.return_value = self.response({"documents": [
            {"title": "다른 판본", "isbn": "8936433598 9788936433598"},
            {"title": "선택 판본", "isbn": "9788936434595"},
        ]})
        detail = fetch_provider_detail(provider.provider_key, "8936434594 9788936434595", "book", force=True)
        self.assertEqual(detail["title"], "선택 판본")
        self.assertEqual(http.get.call_args.kwargs["params"], {"query": "9788936434595", "target": "isbn", "size": 10})
        self.assertEqual(isbn_keys("8936434594"), {"9788936434595"})

    def test_kakao_ids_without_isbn_fit_the_stored_id_length(self):
        page = "https://search.daum.net/search?w=bookpage&bookId=1000001"
        long_page = f"{page}&q={'%EC%A0%88%ED%8C%90' * 12}"
        self.assertGreater(len(long_page), MAX_PROVIDER_ID_LENGTH)
        self.assertEqual(kakao_provider_id({"isbn": "", "url": long_page, "title": "절판된 책"}), page)
        # A URL that already fit stays as works were saved under it.
        short_page = f"{page}&q=%EC%A0%88%ED%8C%90"
        self.assertEqual(kakao_provider_id({"isbn": "", "url": short_page, "title": "절판된 책"}), short_page)
        self.assertEqual(kakao_provider_id({"isbn": " 9788936434595", "url": page}), "9788936434595")
        self.assertEqual(kakao_provider_id({"isbn": "", "url": "", "title": "절판된 책"}), "절판된 책")

    @patch("apps.providers.http_client.client")
    def test_no_match_and_invalid_ids_do_not_select_unrelated_books(self, client):
        provider = self.provider("kakao-books")
        http = client.return_value.__enter__.return_value
        http.get.return_value = self.response({"documents": [{"title": "다른 판본", "isbn": "9788936433598"}]})
        self.assertEqual(fetch_kakao_detail(provider, "9788936434595"), {})
        client.reset_mock()
        for identifier in ["some-title", "https://example.com/book", "9788936434596", "9788936434595 9788936433598"]:
            self.assertEqual(fetch_kakao_detail(provider, identifier), {})
        client.assert_not_called()

    @patch("apps.providers.http_client.client")
    def test_national_library_exact_isbn_normalizes_extent_and_actual_date(self, client):
        provider = self.provider("national-library-korea")
        http = client.return_value.__enter__.return_value
        http.get.return_value = self.response({"docs": [
            {"EA_ISBN": "9788936433598", "TITLE": "구판"},
            {"EA_ISBN": "9788936434595", "TITLE": "책", "PAGE": "276 p.", "FORM": "종이책",
             "FORM_DETAIL": "양장본", "REAL_PUBLISH_DATE": "20220328", "PUBLISH_PREDATE": "20220301"},
        ]})
        detail = fetch_national_library_detail(provider, "8936434594")
        normalized = normalize_metadata(provider.provider_key, "book", detail)
        edition = normalized["catalog"]["publication"]["edition"]
        self.assertEqual((normalized["page_count"], normalized["release_date"], edition["physical_description"]), (276, "2022-03-28", "양장본"))
        self.assertNotIn("statement", edition)
        self.assertEqual(http.get.call_args.kwargs["params"]["isbn"], "9788936434595")

    @patch("apps.providers.http_client.client")
    def test_conflicting_response_isbns_are_not_accepted(self, client):
        http = client.return_value.__enter__.return_value
        for key, fetch, envelope, isbn_field in [
            ("kakao-books", fetch_kakao_detail, "documents", "isbn"),
            ("national-library-korea", fetch_national_library_detail, "docs", "EA_ISBN"),
        ]:
            with self.subTest(provider=key):
                http.get.return_value = self.response({envelope: [{isbn_field: "9788936434595 9788936433598"}]})
                self.assertEqual(fetch(self.provider(key), "9788936434595"), {})

    @patch("apps.providers.http_client.client")
    def test_igdb_optional_playtime_failure_preserves_details(self, client):
        provider = self.provider("igdb")
        client.return_value.__enter__.return_value.post.side_effect = [
            self.response([{"id": 1877, "name": "Cyberpunk 2077"}]),
            httpx.ReadTimeout("optional timeout"),
        ]
        detail = fetch_igdb_detail(provider, "1877")
        self.assertEqual(detail["name"], "Cyberpunk 2077")
        self.assertNotIn("_time_to_beat", detail)

    def test_publication_medium_and_story_classification_remain_separate(self):
        value = normalize_metadata("yes24", "book", {"goodsType": "eBook", "goodsSortNm": "eBook-만화-판타지/SF"})
        self.assertEqual((value["catalog"]["publication"]["edition"]["format"], value["library_category"]), ("전자책", "manga"))

    @patch("apps.providers.http_client.client")
    def test_empty_and_malformed_kakao_responses_are_distinct(self, client):
        provider = self.provider("kakao-books")
        http = client.return_value.__enter__.return_value
        http.get.return_value = self.response({"documents": []})
        self.assertEqual(fetch_kakao_detail(provider, "9788936434595"), {})
        for payload in [None, [], {}, {"documents": "invalid"}]:
            with self.subTest(payload=payload):
                http.get.return_value = self.response(payload)
                with self.assertRaises(ProviderSearchError):
                    fetch_kakao_detail(provider, "9788936434595")

    @patch("apps.providers.http_client.client")
    def test_book_transport_errors_remain_errors(self, client):
        http = client.return_value.__enter__.return_value
        for key, fetch in [("kakao-books", fetch_kakao_detail), ("national-library-korea", fetch_national_library_detail)]:
            provider = self.provider(key)
            with self.subTest(provider=key):
                http.get.return_value = self.response({}, 503)
                with self.assertRaises(httpx.HTTPStatusError):
                    fetch(provider, "9788936434595")
            http.get.side_effect = httpx.ReadTimeout("timeout")
            with self.assertRaises(httpx.ReadTimeout):
                fetch(provider, "9788936434595")
            http.get.side_effect = None

    @patch("apps.providers.http_client.client")
    def test_missing_credentials_never_call_network(self, client):
        for key, fetch in [("kakao-books", fetch_kakao_detail), ("national-library-korea", fetch_national_library_detail)]:
            provider = self.provider(key)
            provider.set_credentials({})
            with self.assertRaises(ProviderSearchError):
                fetch(provider, "9788936434595")
        client.assert_not_called()

    @patch("apps.providers.http_client.client")
    def test_igdb_optional_response_matrix_and_required_failure(self, client):
        provider = self.provider("igdb")
        http = client.return_value.__enter__.return_value
        for optional in [self.response({}, 503), self.response(None), self.response({}), self.response([]),
                         self.response([None]), self.response([{"normally": 3600, "count": 2}]),
                         httpx.Response(200, text="not json", request=httpx.Request("GET", "https://example.com"))]:
            http.post.side_effect = [self.response([{"id": 1877, "name": "Game"}]), optional]
            detail = fetch_igdb_detail(provider, "1877")
            self.assertEqual(detail["name"], "Game")
        http.post.reset_mock()
        http.post.side_effect = [self.response({}, 503)]
        with self.assertRaises(httpx.HTTPStatusError):
            fetch_igdb_detail(provider, "1877")
        self.assertEqual(http.post.call_count, 1)
