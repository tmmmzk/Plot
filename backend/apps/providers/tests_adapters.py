"""Each provider adapter against stubbed provider responses."""

from unittest.mock import patch

import httpx
from django.core.cache import cache

from apps.providers.adapters.anilist import search_anilist
from apps.providers.adapters.igdb import fetch_igdb_detail, fetch_igdb_token
from apps.providers.adapters.kakao_books import search_kakao_books
from apps.providers.adapters.national_library import search_national_library_korea
from apps.providers.adapters.open_library import fetch_open_library_detail
from apps.providers.adapters.tmdb import fetch_tmdb_detail, popular_tmdb
from apps.providers.adapters.yes24 import fetch_yes24_detail, search_yes24_books
from apps.providers.contributors import response_contributors
from apps.providers.credentials import missing_required_credentials
from apps.providers.types import ProviderSearchError, ProviderUnavailableError

from .adapters.anilist import ANILIST_OUTAGE_MESSAGE, anilist_payload, discover_anilist_section
from .adapters.igdb import discover_igdb_section
from .adapters.tmdb import discover_tmdb_section
from .adapters.yes24 import discover_yes24_section
from .characters import fetch_character_detail
from .normalization import normalize_metadata
from .test_support import AdapterTestCase, StubClient, creator_names, found


class HttpClientTests(AdapterTestCase):
    def test_requests_name_the_app(self):
        from apps.providers import http_client
        with http_client.client(self.provider("anilist", ["anime"])) as client:
            self.assertEqual(client.headers["User-Agent"], "Plot/1.0")

    def test_request_timeout_shrinks_to_the_time_left_before_the_deadline(self):
        import time
        from apps.providers import http_client
        provider = self.provider("anilist", ["anime"])
        with http_client.deadline(time.monotonic() + 2), http_client.client(provider) as client:
            request = client.build_request("GET", "https://graphql.anilist.co")
            for hook in client.event_hooks["request"]:
                hook(request)
            # The provider's 8 seconds give way to the 2 left.
            self.assertTrue(all(0 < value <= 2 for value in request.extensions["timeout"].values()))

    def test_request_after_the_deadline_is_refused(self):
        import time
        from apps.providers import http_client
        provider = self.provider("anilist", ["anime"])
        with http_client.deadline(time.monotonic() - 1), http_client.client(provider) as client:
            request = client.build_request("GET", "https://graphql.anilist.co")
            with self.assertRaises(http_client.DeadlineExceeded):
                for hook in client.event_hooks["request"]:
                    hook(request)


class ProviderCredentialTests(AdapterTestCase):
    def test_keyless_providers_need_nothing_and_others_name_the_missing_key(self):
        self.assertEqual(missing_required_credentials(self.provider("anilist", ["anime"])), "")
        self.assertEqual(missing_required_credentials(self.provider("open-library", ["book"])), "")
        self.assertIn("certification key", missing_required_credentials(self.provider("national-library-korea", ["book"])))
        self.assertIn("API key", missing_required_credentials(self.provider("yes24", ["book"])))


class AniListAdapterTests(AdapterTestCase):
    request = httpx.Request("POST", "https://graphql.anilist.co")

    def test_retryable_status_is_raised_as_is(self):
        response = httpx.Response(503, json={"errors": [{"message": "Service unavailable"}]}, request=self.request)
        with self.assertRaises(httpx.HTTPStatusError):
            anilist_payload(response, "fallback")

    def test_unreadable_body_is_reported_unavailable(self):
        response = httpx.Response(200, content=b"not-json", request=self.request)
        with self.assertRaisesMessage(ProviderUnavailableError, "fallback"):
            anilist_payload(response, "fallback")

    def test_outage_message_in_errors_is_reported_as_an_outage(self):
        response = httpx.Response(
            200,
            json={"errors": [{"message": "Temporarily disabled due to severe stability issues"}]},
            request=self.request,
        )
        with self.assertRaisesMessage(ProviderUnavailableError, ANILIST_OUTAGE_MESSAGE):
            anilist_payload(response, "fallback")

    @patch("apps.providers.http_client.client")
    def test_search_during_an_outage_reports_the_outage_message(self, client):
        provider = self.provider("anilist", ["anime"])
        response = httpx.Response(
            403,
            request=self.request,
            json={
                "errors": [{
                    "message": "The AniList API has been temporarily disabled due to severe stability issues.",
                    "status": 403,
                }],
                "data": None,
            },
        )
        stub = StubClient()
        stub.responses.append(response)
        client.return_value = stub

        with self.assertRaisesRegex(ProviderSearchError, "서비스 안정성 문제로 API가 일시 중단"):
            search_anilist(provider, "title", ["anime"])

    @patch("apps.providers.http_client.client")
    def test_upcoming_section_asks_for_unreleased_non_adult_titles(self, client):
        provider = self.provider("anilist", ["anime", "manga"])
        client.return_value = StubClient({
            "data": {"Page": {"media": [{
                "id": 11,
                "title": {"english": "Upcoming", "native": "新作"},
                "startDate": {"year": 2027},
                "coverImage": {"large": "https://example.com/anime.jpg"},
                "siteUrl": "https://anilist.co/anime/11",
            }]}}
        })

        results = discover_anilist_section(provider, "anime", "upcoming", limit=12)

        self.assertEqual(results[0].title, "Upcoming")
        variables = client.return_value.calls[0][2]["json"]["variables"]
        self.assertEqual(variables["status"], "NOT_YET_RELEASED")
        self.assertEqual(variables["sort"], ["POPULARITY_DESC"])
        self.assertEqual(variables["perPage"], 12)
        self.assertIn("isAdult: false", client.return_value.calls[0][2]["json"]["query"])

    @patch("apps.providers.http_client.client")
    def test_section_without_filters_sends_no_empty_variables(self, client):
        provider = self.provider("anilist", ["anime", "manga"])
        client.return_value = StubClient({"data": {"Page": {"media": []}}})

        discover_anilist_section(provider, "anime", "trending", limit=5)

        request = client.return_value.calls[0][2]["json"]
        self.assertNotIn("status", request["variables"])
        self.assertNotIn("startDateGreater", request["variables"])

    @patch("apps.providers.http_client.client")
    def test_details_ask_for_one_full_page_of_characters(self, client):
        from apps.providers.adapters.anilist import ANILIST_CHARACTERS_PER_PAGE, fetch_anilist_detail
        client.return_value = StubClient({"data": {"Media": {"id": 5}}})
        fetch_anilist_detail(self.provider("anilist", ["anime", "manga"]), "5", "anime")
        detail = client.return_value.calls[0][2]["json"]
        self.assertEqual((ANILIST_CHARACTERS_PER_PAGE, detail["variables"]["charactersPerPage"]), (25, 25))

    @patch("apps.providers.http_client.client")
    def test_search_asks_for_no_characters(self, client):
        # Search results show only their cards.
        client.return_value = StubClient({"data": {"Page": {"media": []}}})
        search_anilist(self.provider("anilist", ["anime", "manga"]), "orbit", ["anime"])
        self.assertNotIn("characters", client.return_value.calls[0][2]["json"]["query"])

    @patch("apps.providers.http_client.client")
    def test_search_prefers_the_english_title(self, client):
        provider = self.provider("anilist", ["anime"])
        client.return_value = StubClient(
            {
                "data": {
                    "Page": {
                        "media": [
                            {
                                "id": 1,
                                "type": "ANIME",
                                "title": {
                                    "english": "English Title",
                                    "userPreferred": "Romaji Title",
                                    "romaji": "Romaji Title",
                                    "native": "Native Title",
                                },
                                "startDate": {"year": 2024},
                                "coverImage": {"large": "https://example.com/poster.jpg"},
                            }
                        ]
                    }
                }
            }
        )
        result = search_anilist(provider, "title", ["anime"]).results[0]
        self.assertEqual(result.title, "English Title")
        self.assertEqual(result.original_title, "Native Title")

    def test_character_dates_that_name_no_calendar_day_are_left_out(self):
        from apps.providers.characters import _anilist_date
        # February 29 is a birthday without a year; a date that never was is no date at all.
        self.assertEqual(_anilist_date({"year": None, "month": 2, "day": 29}), {"value": "--02-29", "precision": "month_day", "basis": "reported"})
        self.assertIsNone(_anilist_date({"year": None, "month": 2, "day": 30}))
        self.assertIsNone(_anilist_date({"year": 2023, "month": 2, "day": 29}))
        self.assertEqual(_anilist_date({"year": 1999, "month": None, "day": None}), {"value": "1999", "precision": "year", "basis": "reported"})

    @patch("apps.providers.characters.client")
    def test_character_detail_reads_height_and_keeps_spoiler_names(self, client):
        self.provider("anilist", ["anime"])
        client.return_value = StubClient({
            "data": {
                "Character": {
                    "id": 10,
                    "name": {
                        "full": "Hero",
                        "native": "勇者",
                        "alternative": [f"Alias {index}" for index in range(12)],
                        "alternativeSpoiler": ["Secret A", "Secret B"],
                    },
                    "image": {"large": "https://example.com/hero.jpg"},
                    "description": "**Height:** 161 cm\n[Hero](https://example.com) is _brave_. ~!Secret past.!~",
                    "gender": "Female",
                    "dateOfBirth": {"year": None, "month": 3, "day": 4},
                    "age": "45-",
                    "siteUrl": "https://anilist.co/character/10",
                    "media": {
                        "edges": [{
                            "characterRole": "MAIN",
                            "node": {
                                "id": 1,
                                "type": "ANIME",
                                "title": {"userPreferred": "Show", "native": "作品"},
                                "coverImage": {"medium": "https://example.com/show.jpg"},
                                "startDate": {"year": 2024},
                                "siteUrl": "https://anilist.co/anime/1",
                            },
                        }],
                    },
                },
            },
        })

        detail = fetch_character_detail("anilist", entity_id="10")

        self.assertEqual(detail["description"], "Hero is brave. ~!Secret past.!~")
        self.assertEqual(detail["height"], "161 cm")
        self.assertEqual(detail["age"], "45")
        self.assertEqual(
            detail["alternative_names"],
            [
                *[{"text": f"Alias {index}", "spoiler": False} for index in range(10)],
                {"text": "Secret A", "spoiler": True},
                {"text": "Secret B", "spoiler": True},
            ],
        )
        # A birthday without its year is a date as far as AniList knows it, not text to parse again.
        self.assertEqual(detail["birth_date"], {"value": "--03-04", "precision": "month_day", "basis": "reported"})
        self.assertNotIn("provider_key", detail)
        self.assertIsNone(detail["blood_type"])
        self.assertNotIn("performer", detail)
        self.assertEqual(detail["appearances"][0]["title"], "Show")
        self.assertEqual(detail["appearances"][0]["classification"]["automatic"], detail["appearances"][0]["media_type"])


class TmdbAdapterTests(AdapterTestCase):
    @patch("apps.providers.http_client.client")
    def test_section_uses_its_endpoint_and_skips_adult_or_posterless_items(self, client):
        provider = self.provider("tmdb", ["movie", "tv"], {"api_key": "key"})
        client.return_value = StubClient({
            "results": [
                {"id": 1, "title": "Adult", "poster_path": "/adult.jpg", "adult": True},
                {"id": 2, "title": "No poster", "poster_path": None},
                {"id": 3, "title": "Movie", "poster_path": "/movie.jpg", "release_date": "2026-10-02"},
            ]
        })

        results = discover_tmdb_section(provider, "movie", "upcoming", limit=10)

        self.assertEqual([item.title for item in results], ["Movie"])
        call = client.return_value.calls[0]
        self.assertTrue(call[1].endswith("/movie/upcoming"))
        self.assertEqual(call[2]["params"]["region"], "KR")

    @patch("apps.providers.http_client.client")
    def test_popular_mixes_movies_and_tv_and_skips_unsafe_items(self, client):
        provider = self.provider("tmdb", ["movie", "tv"], {"api_key": "key"})
        http = StubClient(
            {
                "results": [
                    {"id": 1, "title": "Adult", "poster_path": "/adult.jpg", "adult": True},
                    {"id": 2, "title": "Movie", "poster_path": "/movie.jpg", "release_date": "2025-01-02"},
                ]
            },
            {
                "results": [
                    {"id": 3, "name": "No Poster", "poster_path": None},
                    {"id": 4, "name": "TV", "poster_path": "/tv.jpg", "first_air_date": "2024-04-05"},
                ]
            },
        )
        client.return_value = http

        results = popular_tmdb(provider, ["movie", "tv"], limit=2)

        self.assertEqual([(item.media_type, item.title) for item in results], [("movie", "Movie"), ("tv", "TV")])
        self.assertEqual([call[1] for call in http.calls], ["https://api.themoviedb.org/3/movie/popular", "https://api.themoviedb.org/3/tv/popular"])
        self.assertTrue(all(item.poster_url.startswith("https://image.tmdb.org/t/p/w342/") for item in results))

    @patch("apps.providers.http_client.client")
    def test_popular_retries_a_transient_timeout(self, client):
        provider = self.provider("tmdb", ["movie"], {"api_key": "key"})
        http = StubClient(
            httpx.ReadTimeout("timed out"),
            {"results": [{"id": 2, "title": "Movie", "poster_path": "/movie.jpg"}]},
        )
        client.return_value = http

        results = popular_tmdb(provider, ["movie"], limit=1)

        self.assertEqual(results[0].title, "Movie")
        self.assertEqual(len(http.calls), 2)

    @patch("apps.providers.http_client.client")
    def test_tv_detail_asks_for_aggregate_credits(self, client):
        provider = self.provider("tmdb", ["tv"], {"api_key": "secret"})
        stub = StubClient({"id": 7, "overview": "Overview", "number_of_episodes": 12})
        client.return_value = stub
        detail = fetch_tmdb_detail(provider, "7", "tv")
        self.assertEqual(detail["number_of_episodes"], 12)
        self.assertTrue(stub.calls[0][1].endswith("/tv/7"))
        self.assertEqual(stub.calls[0][2]["params"]["append_to_response"], "aggregate_credits")

    @patch("apps.providers.characters.client")
    def test_person_dates_keep_the_precision_tmdb_gives(self, client):
        self.provider("tmdb", ["tv"], {"api_key": "key"})
        # A year alone is all TMDB knows of some people; it stays a year, and an odd form stays as text.
        for given, expected in (
            ("1952", {"value": "1952", "precision": "year", "basis": "reported"}),
            ("1952-00-00", {"value": "1952-00-00", "precision": "text", "basis": "reported"}),
            (None, None),
        ):
            with self.subTest(birthday=given):
                cache.clear()
                client.return_value = StubClient({"id": 31, "name": "Actor", "biography": "Biography", "birthday": given, "deathday": given})
                detail = fetch_character_detail("tmdb", entity_id="31")
                self.assertEqual((detail["birth_date"], detail["death_date"]), (expected, expected))

    person = {
        "id": 30,
        "name": "Actor",
        "original_name": "Actor",
        "profile_path": "/actor.jpg",
        "biography": "Biography",
        "birthday": "1990-01-02",
        "place_of_birth": "Seoul",
        "known_for_department": "Acting",
        "gender": 1,
        "combined_credits": {
            "cast": [{
                "id": 99,
                "name": "Another Show",
                "media_type": "tv",
                "character": "Other Role",
                "credit_id": "other-credit",
                "first_air_date": "2024-01-01",
                "poster_path": "/show.jpg",
                "popularity": 20,
            }],
        },
    }

    @patch("apps.providers.characters.client")
    def test_person_detail_describes_the_person_not_the_role(self, client):
        self.provider("tmdb", ["tv"], {"api_key": "key"})
        client.return_value = StubClient(self.person)

        detail = fetch_character_detail("tmdb", entity_id="30")

        # The role in the opened work stays in the work's credits.
        self.assertEqual(detail["name"], "Actor")
        self.assertEqual(detail["ref"]["entity_type"], "person")
        self.assertEqual((detail["description"], detail["gender"], detail["home_town"]), ("Biography", "Female", "Seoul"))
        self.assertIsNone(detail["death_date"])
        # The age depends on the day it is read, so the screen works it out from the birthday.
        self.assertEqual(detail["birth_date"], {"value": "1990-01-02", "precision": "day", "basis": "reported"})
        self.assertFalse({"age", "provider_key"} & detail.keys())
        for field in ("performer", "episode_count", "role", "height", "alternative_names"):
            self.assertNotIn(field, detail)
        self.assertEqual(detail["appearances"][0]["title"], "Another Show")
        self.assertEqual(detail["appearances"][0]["classification"]["automatic"], detail["appearances"][0]["media_type"])
        self.assertTrue(client.return_value.calls[0][1].endswith("/person/30"))

    @patch("apps.providers.characters.client")
    def test_person_detail_is_fetched_once_while_cached(self, client):
        self.provider("tmdb", ["tv"], {"api_key": "key"})
        stub = StubClient(self.person)
        client.return_value = stub
        detail = fetch_character_detail("tmdb", entity_id="30")
        self.assertEqual(fetch_character_detail("tmdb", entity_id="30"), detail)
        self.assertEqual(len(stub.calls), 1)


class IgdbAdapterTests(AdapterTestCase):
    @patch("apps.providers.http_client.client")
    def test_popular_section_keeps_popularity_order_and_skips_addons(self, client):
        provider = self.provider("igdb", ["game"], {"client_id": "client", "access_token": "token"})
        client.return_value = StubClient(
            [
                {"game_id": 2, "value": 10},
                {"game_id": 1, "value": 9},
                {"game_id": 3, "value": 8},
            ],
            [
                {"id": 1, "name": "Second", "cover": {"image_id": "one"}, "game_type": {"type": "Main Game"}},
                {"id": 2, "name": "First", "cover": {"image_id": "two"}, "game_type": {"type": "Main Game"}},
                {"id": 3, "name": "DLC", "cover": {"image_id": "three"}, "game_type": {"type": "DLC Addon"}},
            ],
        )

        results = discover_igdb_section(provider, "popular", limit=10)

        self.assertEqual([item.title for item in results], ["First", "Second"])
        self.assertTrue(client.return_value.calls[0][1].endswith("/popularity_primitives"))
        self.assertIn("popularity_type = 1", client.return_value.calls[0][2]["content"])
        self.assertTrue(client.return_value.calls[1][1].endswith("/games"))

    @patch("apps.providers.http_client.client")
    def test_detail_asks_for_nested_fields_and_playtime(self, client):
        provider = self.provider("igdb", ["game"], {"client_id": "client", "access_token": "token"})
        stub = StubClient(
            [{"id": 9, "name": "Game", "first_release_date": 1_700_000_000}],
            [{"game_id": 9, "hastily": 36_000, "normally": 54_000, "completely": 72_000, "count": 120}],
        )
        client.return_value = stub
        detail = fetch_igdb_detail(provider, "9")
        self.assertEqual(detail["name"], "Game")
        # IGDB leaves out empty lists, so a game without companies has confirmed none.
        self.assertEqual(detail["involved_companies"], [])
        self.assertEqual(detail["_time_to_beat"]["normally"], 54_000)
        body = stub.calls[0][2]["content"]
        self.assertIn("genres.name", body)
        self.assertIn("involved_companies.company.name", body)
        self.assertIn("where id = 9", body)
        self.assertEqual(stub.calls[1][1], "https://api.igdb.com/v4/game_time_to_beats")
        self.assertIn("where game_id = 9", stub.calls[1][2]["content"])

    def with_secret(self):
        return self.provider("igdb", ["game"], {"client_id": "client", "client_secret": "secret"})

    @patch("apps.providers.http_client.client")
    def test_secret_without_a_token_fetches_one_and_sends_it(self, client):
        stub = StubClient({"access_token": "fetched", "expires_in": 3600}, [{"id": 9, "name": "Game"}], [])
        client.return_value = stub
        fetch_igdb_detail(self.with_secret(), "9")
        token_call, detail_call = stub.calls[0], stub.calls[1]
        self.assertEqual(token_call[1], "https://id.twitch.tv/oauth2/token")
        self.assertEqual(token_call[2]["params"], {"client_id": "client", "client_secret": "secret", "grant_type": "client_credentials"})
        self.assertEqual(detail_call[2]["headers"]["Authorization"], "Bearer fetched")

    @patch("apps.providers.http_client.client")
    def test_fetched_token_is_reused_while_cached(self, client):
        stub = StubClient({"access_token": "fetched", "expires_in": 3600})
        client.return_value = stub
        provider = self.with_secret()
        self.assertEqual(fetch_igdb_token(provider, "client", "secret"), "fetched")
        self.assertEqual(fetch_igdb_token(provider, "client", "secret"), "fetched")
        self.assertEqual(len(stub.calls), 1)

    @patch("apps.providers.http_client.client")
    def test_token_response_without_a_token_is_an_error(self, client):
        client.return_value = StubClient({"expires_in": 3600})
        with self.assertRaisesMessage(ProviderSearchError, "access_token"):
            fetch_igdb_token(self.with_secret(), "client", "secret")


class Yes24AdapterTests(AdapterTestCase):
    @patch("apps.providers.http_client.client")
    def test_bestseller_section_uses_the_category_api_and_skips_adult_items(self, client):
        provider = self.provider("yes24", ["book"], {"api_key": "key"})
        client.return_value = StubClient({
            "success": True,
            "data": {"items": [
                {"itemId": 1, "title": "Adult", "adultYn": "Y"},
                {
                    "itemId": 2,
                    "title": "Book",
                    "author": "Writer",
                    "adultYn": "N",
                    "cover": "https://example.com/book.jpg",
                },
            ]},
        })

        results = discover_yes24_section(provider, "bestseller", limit=10)

        self.assertEqual([item.title for item in results], ["Book"])
        call = client.return_value.calls[0]
        self.assertTrue(call[1].endswith("/category/bestseller"))
        self.assertEqual(call[2]["params"]["categoryId"], "001")
        self.assertEqual(call[2]["params"]["pageSize"], 10)

    @patch("apps.providers.http_client.client")
    def test_search_asks_for_extended_data_and_maps_the_item(self, client):
        provider = self.provider("yes24", ["book"], {"api_key": "key"})
        client.return_value = StubClient(
            {
                "success": True,
                "data": {
                    "items": [
                        {
                            "itemId": 12345678,
                            "title": "Book",
                            "author": "Writer",
                            "publisher": "Press",
                            "publishDate": "2024-02-03",
                            "pages": 584,
                            "cover": "https://image.yes24.com/goods/12345678/L",
                            "link": "https://www.yes24.com/product/goods/12345678",
                            "contentDetail": {"bookSummary": "Synopsis"},
                        }
                    ]
                },
            }
        )

        result = search_yes24_books(provider, "Book").results[0]

        self.assertEqual(result.provider_id, "12345678")
        self.assertEqual(result.year, 2024)
        self.assertEqual(result.total, 584)
        self.assertEqual(result.raw["contentDetail"]["bookSummary"], "Synopsis")
        call = client.return_value.calls[0]
        self.assertTrue(call[1].endswith("/goods/itemList"))
        self.assertEqual(
            call[2]["params"],
            {"query": "Book", "category": "BOOK", "page": 1, "pageSize": 20, "detail": "Y"},
        )
        self.assertEqual(call[2]["headers"], {"X-Api-Key": "key"})

    @patch("apps.providers.http_client.client")
    def test_search_without_results_returns_nothing(self, client):
        provider = self.provider("yes24", ["book"], {"api_key": "key"})
        stub = StubClient()
        stub.responses.append(httpx.Response(
            404,
            request=httpx.Request("GET", "https://apis.yes24.com/v1/goods/itemList"),
            json={"success": False, "errorCode": "SEARCH_001", "message": "검색 결과가 없습니다."},
        ))
        client.return_value = stub

        self.assertEqual(search_yes24_books(provider, "Unknown book").results, [])

    @patch("apps.providers.http_client.client")
    def test_other_http_errors_are_raised(self, client):
        provider = self.provider("yes24", ["book"], {"api_key": "key"})
        for status, content in [
            (401, b'{"errorCode": "AUTH_002"}'),
            (429, b'{"errorCode": "RATE_LIMIT"}'),
            (500, b'{"errorCode": "SEARCH_001"}'),
            (404, b'{"errorCode": "UNKNOWN"}'),
            (404, b'<html>Not found</html>'),
        ]:
            with self.subTest(status=status, content=content):
                stub = StubClient()
                stub.responses.append(httpx.Response(
                    status,
                    request=httpx.Request("GET", "https://apis.yes24.com/v1/goods/itemList"),
                    content=content,
                ))
                client.return_value = stub

                with self.assertRaises(httpx.HTTPStatusError):
                    search_yes24_books(provider, "Book")

    @patch("apps.providers.http_client.client")
    def test_detail_looks_up_the_item_id_with_extended_data(self, client):
        provider = self.provider("yes24", ["book"], {"api_key": "key"})
        client.return_value = StubClient(
            {
                "success": True,
                "data": {"items": [{"itemId": 12345678, "title": "Book", "pages": 584}]},
            }
        )

        detail = fetch_yes24_detail(provider, "12345678")

        self.assertEqual(detail["pages"], 584)
        call = client.return_value.calls[0]
        self.assertTrue(call[1].endswith("/goods/itemDetail"))
        self.assertEqual(
            call[2]["params"],
            {"searchType": "ItemId", "query": "12345678", "detail": "Y"},
        )


class NationalLibraryAdapterTests(AdapterTestCase):
    @patch("apps.providers.http_client.client")
    def test_search_maps_the_official_response(self, client):
        provider = self.provider("national-library-korea", ["book"], {"cert_key": "key"})
        client.return_value = StubClient(
            {
                "docs": [
                    {
                        "TITLE": "Book",
                        "AUTHOR": "Writer",
                        "PUBLISHER": "Press",
                        "EA_ISBN": "9788900000016",
                        "PUBLISH_PREDATE": "2024-02-03",
                        "PAGE": "312",
                        "TITLE_URL": "https://example.com/cover.jpg",
                    }
                ]
            }
        )
        result = search_national_library_korea(provider, "Book").results[0]
        self.assertEqual(result.title, "Book")
        self.assertEqual(result.total, 312)
        self.assertEqual(result.year, 2024)
        self.assertEqual(client.return_value.calls[0][2]["params"]["cert_key"], "key")

    @patch("apps.providers.http_client.client")
    def test_search_keeps_the_whole_statement_for_contributors(self, client):
        provider = self.provider("national-library-korea", ["book"], {"cert_key": "key"})
        raw = {"TITLE": "가상 만화", "AUTHOR": "저자: Mizuki Haruno ;역자: 윤바다"}
        client.return_value = StubClient({"docs": [raw]})
        result = search_national_library_korea(provider, "가상만화").results[0]
        self.assertEqual(result.raw, raw)
        people = response_contributors("national-library-korea", "book", result.raw)["people"]["items"]
        self.assertEqual([(item["person"]["name"], item["roles"]) for item in people], [("Mizuki Haruno", ["author"]), ("윤바다", ["translator"])])


class OpenLibraryAdapterTests(AdapterTestCase):
    work = {"title": "Work", "authors": [{"author": {"key": "/authors/OL1A"}}]}

    @patch("apps.providers.http_client.client")
    def test_detail_picks_an_edition_with_a_page_count(self, client):
        provider = self.provider("open-library", ["book"])
        stub = StubClient(
            {"title": "Work"},
            {"docs": []},
            {
                "entries": [
                    {"title": "No pages", "languages": [{"key": "/languages/eng"}]},
                    {"title": "Edition", "number_of_pages": 240, "languages": [{"key": "/languages/eng"}]},
                ]
            },
        )
        client.return_value = stub
        detail = fetch_open_library_detail(provider, "/works/OL1W")
        self.assertEqual(detail["_edition"]["number_of_pages"], 240)
        self.assertTrue(stub.calls[2][1].endswith("/works/OL1W/editions.json"))

    @patch("apps.providers.http_client.client")
    def test_detail_reads_author_names_in_one_search_lookup(self, client):
        provider = self.provider("open-library", ["book"])
        found = {"docs": [{"key": "/works/OL1W", "author_name": ["First Author", "Second Author"]}]}
        stub = StubClient(self.work, found, {"entries": []})
        client.return_value = stub
        detail = fetch_open_library_detail(provider, "/works/OL1W")
        self.assertEqual(detail["author_name"], ["First Author", "Second Author"])
        self.assertEqual(stub.calls[1][2]["params"]["q"], "key:/works/OL1W")
        self.assertEqual(len(stub.calls), 3)  # one lookup, however many authors
        self.assertEqual(creator_names(normalize_metadata("open-library", "book", detail)), ["First Author", "Second Author"])

    @patch("apps.providers.http_client.client")
    def test_failed_or_ambiguous_author_lookup_keeps_the_stored_names(self, client):
        provider = self.provider("open-library", ["book"])
        for result in (httpx.ConnectError("down"), {"docs": []}, {"docs": [{"key": "/works/OL2W", "author_name": ["Other"]}]}):
            with self.subTest(result=result):
                client.return_value = StubClient(self.work, result, {"entries": []})
                self.assertNotIn("author_name", fetch_open_library_detail(provider, "/works/OL1W"))

    @patch("apps.providers.http_client.client")
    def test_edition_detail_looks_up_authors_by_its_edition_key(self, client):
        provider = self.provider("open-library", ["book"])
        stub = StubClient({"title": "Edition"}, {"docs": [{"key": "/works/OL1W", "author_name": ["Edition Author"]}]})
        client.return_value = stub
        self.assertEqual(fetch_open_library_detail(provider, "/books/OL1M")["author_name"], ["Edition Author"])
        self.assertEqual(stub.calls[1][2]["params"]["q"], "edition_key:OL1M")

    @patch("apps.providers.http_client.client")
    def test_work_the_index_lists_without_authors_has_none(self, client):
        provider = self.provider("open-library", ["book"])
        client.return_value = StubClient(self.work, {"docs": [{"key": "/works/OL1W"}]}, {"entries": []})
        self.assertEqual(fetch_open_library_detail(provider, "/works/OL1W")["author_name"], [])


class KakaoAdapterTests(AdapterTestCase):
    @patch("apps.providers.http_client.client")
    def test_search_keeps_the_official_book_fields(self, client):
        kakao = self.provider("kakao-books", ["book"], {"api_key": "key"})
        client.return_value = StubClient(
            {
                "documents": [
                    {
                        "title": "Book",
                        "authors": ["Author"],
                        "publisher": "Press",
                        "contents": "Intro",
                        "isbn": "123",
                    }
                ]
            }
        )
        result = search_kakao_books(kakao, "Book").results[0]
        self.assertEqual(result.raw["publisher"], "Press")
