import json
import threading
import time
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings

from apps.core.models import get_user_preferences
import httpx

from apps.providers import http_client
from apps.providers.search import LATE_PROVIDER_MESSAGE, search_enabled_providers
from apps.providers.types import ProviderSearchResult, ProviderSearchResults

from .models import ProviderConfig


@override_settings(CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}})
class SearchSourceTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="source-user")
        self.client.force_login(self.user)
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value
        for key, types in [("tmdb", ["movie", "tv"]), ("anilist", ["anime", "manga"]), ("kakao-books", ["book"])]:
            ProviderConfig.objects.update_or_create(
                provider_key=key,
                defaults={"display_name": key, "media_types": types, "capabilities": ["search"], "enabled": True},
            )

    def save_sources(self, sources):
        return self.client.patch(
            "/api/auth/preferences", data=json.dumps({"search_sources": sources}),
            content_type="application/json", HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_preferences_merge_validate_and_export(self):
        self.assertEqual(self.save_sources({"movie": ["anilist"]}).status_code, 200)
        response = self.save_sources({"anime": ["tmdb"]})
        self.assertEqual(response.json()["search_sources"]["movie"], ["anilist"])
        self.assertEqual(get_user_preferences(self.user).search_sources["anime"], ["tmdb"])
        for invalid in [{"movie": ["igdb"]}, {"unknown": []}, {"tv": ["tmdb", "tmdb"]}, None]:
            self.assertEqual(self.save_sources(invalid).status_code, 400)
        exported = self.client.get("/api/auth/data/export").json()
        self.assertEqual(exported["preferences"]["search_sources"]["movie"], ["anilist"])

    def test_options_are_available_to_regular_users_without_provider_settings(self):
        response = self.client.get("/api/providers/search-sources")
        self.assertEqual(response.status_code, 200)
        categories = {item["media_type"]: item for item in response.json()}
        movie_sources = {item["provider_key"]: item for item in categories["movie"]["sources"]}
        book_sources = {item["provider_key"]: item for item in categories["book"]["sources"]}
        self.assertTrue(movie_sources["anilist"]["available"])
        self.assertFalse(movie_sources["tmdb"]["available"])
        self.assertEqual(set(movie_sources["tmdb"]), {"provider_key", "display_name", "available"})
        self.assertEqual(book_sources["yes24"]["display_name"], "YES24")
        self.assertFalse(book_sources["yes24"]["available"])
        self.assertEqual(categories["movie"]["default_sources"], ["tmdb"])
        self.assertEqual(categories["tv"]["default_sources"], ["tmdb"])
        self.assertEqual(categories["anime"]["default_sources"], ["anilist"])
        self.assertEqual(categories["manga"]["default_sources"], ["yes24", "anilist"])
        self.assertEqual(categories["game"]["default_sources"], ["igdb"])
        self.assertEqual(categories["book"]["default_sources"], ["yes24", "open-library"])
        self.assertEqual(self.client.get("/api/providers").status_code, 403)

    @patch("apps.providers.search.missing_required_credentials", return_value="")
    @patch("apps.providers.search.search_provider_cached")
    def test_cross_category_search_keeps_native_identity_and_filters_genre(self, search, credentials):
        search.return_value = ProviderSearchResults([
            ProviderSearchResult("tmdb", "TMDB", "1", "movie", "Animated", raw={"genre_ids": [16]}),
            ProviderSearchResult("tmdb", "TMDB", "2", "tv", "Drama", raw={"genre_ids": [18]}),
        ])
        self.save_sources({"anime": ["tmdb"]})
        response = self.client.get("/api/media/search", {"query": "test", "media_type": "anime"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual([(item["source"]["id"], item["media_type"]) for item in response.json()["results"]], [("1", "movie")])
        self.assertEqual(search.call_args.args[2], ["movie", "tv"])

    @patch("apps.providers.search.missing_required_credentials", return_value="")
    @patch("apps.providers.search.search_provider_cached")
    def test_movie_anilist_only_includes_films(self, search, credentials):
        search.return_value = ProviderSearchResults([
            ProviderSearchResult("anilist", "AniList", "1", "anime", "Film", raw={"format": "MOVIE"}),
            ProviderSearchResult("anilist", "AniList", "2", "anime", "Series", raw={"format": "TV"}),
        ])
        results, _, _ = search_enabled_providers("test", "movie", search_sources={"movie": ["anilist"]})
        self.assertEqual([item.provider_id for item in results.results], ["1"])
        self.assertEqual(search.call_args.args[2], ["anime"])

    @patch("apps.providers.search.search_provider_cached")
    def test_yes24_can_be_selected_for_manga_without_duplicate_all_search_results(self, search):
        provider, _ = ProviderConfig.objects.update_or_create(
            provider_key="yes24",
            defaults={"display_name": "YES24", "enabled": True, "media_types": ["book"], "capabilities": ["search", "details"]},
        )
        provider.set_credentials({"api_key": "key"})
        provider.save()
        search.return_value = ProviderSearchResults([ProviderSearchResult("yes24", "YES24", "123", "book", "Comic")])
        options = self.client.get("/api/providers/search-sources").json()
        manga = next(item for item in options if item["media_type"] == "manga")
        self.assertTrue(next(item for item in manga["sources"] if item["provider_key"] == "yes24")["available"])
        self.assertEqual(manga["default_sources"], ["yes24", "anilist"])
        selections = {"movie": [], "tv": [], "anime": [], "manga": ["yes24"], "game": [], "book": ["yes24"]}
        self.assertEqual(self.save_sources(selections).status_code, 200)

        for params in [{"media_type": "manga"}, {}]:
            with self.subTest(params=params):
                search.reset_mock()
                response = self.client.get("/api/media/search", {"query": "Comic", **params})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(
                    [(item["source"]["id"], item["media_type"]) for item in response.json()["results"]],
                    [("123", "book")],
                )
                search.assert_called_once()
                self.assertEqual(search.call_args.args[2], ["book"])

    @patch("apps.providers.search.missing_required_credentials", return_value="")
    @patch("apps.providers.search.search_provider_cached")
    def test_category_search_respects_selected_source_priority(self, search, credentials):
        ProviderConfig.objects.filter(provider_key="anilist").update(priority=20)
        ProviderConfig.objects.update_or_create(
            provider_key="yes24",
            defaults={
                "display_name": "YES24",
                "enabled": True,
                "priority": 50,
                "media_types": ["book"],
                "capabilities": ["search", "details"],
            },
        )
        search.side_effect = lambda provider, query, media_types, **kwargs: ProviderSearchResults([
            ProviderSearchResult(
                provider.provider_key,
                provider.display_name,
                provider.provider_key,
                "book" if provider.provider_key == "yes24" else "manga",
                provider.display_name,
            )
        ])

        results, _, _ = search_enabled_providers(
            "test",
            "manga",
            search_sources={"manga": ["yes24", "anilist"]},
        )

        self.assertEqual([item.provider_key for item in results.results], ["yes24", "anilist"])
        # Providers are asked at once, so only the answer, not the calls, follows the priority.
        self.assertCountEqual([call.args[0].provider_key for call in search.call_args_list], ["yes24", "anilist"])

    @patch("apps.providers.search.missing_required_credentials", return_value="")
    @patch("apps.providers.search.search_provider_cached")
    def test_all_search_calls_shared_source_once_and_respects_disabled_categories(self, search, credentials):
        search.return_value = ProviderSearchResults([ProviderSearchResult("kakao-books", "Kakao Books", "isbn", "book", "Book")])
        selections = {"movie": [], "tv": [], "anime": [], "manga": ["kakao-books"], "game": [], "book": ["kakao-books"]}
        results, _, _ = search_enabled_providers("test", search_sources=selections)
        self.assertEqual(len(results.results), 1)
        search.assert_called_once()
        search.reset_mock()
        results, _, _ = search_enabled_providers("test", "movie", search_sources=selections)
        self.assertEqual(results.results, [])
        search.assert_not_called()

    def manga_sources(self):
        ProviderConfig.objects.update_or_create(
            provider_key="yes24",
            defaults={"display_name": "YES24", "enabled": True, "media_types": ["book"], "capabilities": ["search"]},
        )
        return {"manga": ["yes24", "anilist"]}

    @staticmethod
    def answer(provider):
        media_type = "book" if provider.provider_key == "yes24" else "manga"
        return ProviderSearchResults([ProviderSearchResult(provider.provider_key, provider.display_name, "1", media_type, "Harbor Lights")])

    @patch("apps.providers.search.missing_required_credentials", return_value="")
    @patch("apps.providers.search.search_provider_cached")
    def test_providers_are_asked_at_once_and_answer_in_priority_order(self, search, credentials):
        # Each provider waits for the other, which only works when both are asked at the same time.
        both_asked = threading.Barrier(2, timeout=5)
        finished = []
        def meet_then_answer(provider, query, media_types, **kwargs):
            both_asked.wait()
            # The first in priority answers last.
            if provider.provider_key == "yes24":
                while not finished:
                    time.sleep(0.01)
            finished.append(provider.provider_key)
            return self.answer(provider)
        search.side_effect = meet_then_answer
        results, problems, _ = search_enabled_providers("test", "manga", search_sources=self.manga_sources())
        self.assertEqual(finished, ["anilist", "yes24"])
        self.assertEqual([item.provider_key for item in results.results], ["yes24", "anilist"])
        self.assertEqual(problems, [])

    @patch("apps.providers.search.SEARCH_DEADLINE_SECONDS", 0.2)
    @patch("apps.providers.search.SEARCH_DEADLINE_GRACE_SECONDS", 0.1)
    @patch("apps.providers.search.missing_required_credentials", return_value="")
    @patch("apps.providers.search.search_provider_cached")
    def test_a_late_provider_is_reported_and_the_rest_answer_by_the_deadline(self, search, credentials):
        released = threading.Event()
        def late_anilist(provider, query, media_types, **kwargs):
            if provider.provider_key == "anilist":
                released.wait(5)
            return self.answer(provider)
        search.side_effect = late_anilist
        try:
            started = time.monotonic()
            results, problems, _ = search_enabled_providers("test", "manga", search_sources=self.manga_sources())
            self.assertLess(time.monotonic() - started, 1)
        finally:
            released.set()
        self.assertEqual([item.provider_key for item in results.results], ["yes24"])
        self.assertEqual([(problem.provider_key, problem.message) for problem in problems], [("anilist", LATE_PROVIDER_MESSAGE)])

    @patch("apps.providers.search.missing_required_credentials", return_value="")
    @patch("apps.providers.search.search_provider_cached")
    def test_each_provider_call_carries_the_search_deadline(self, search, credentials):
        deadlines = []
        def note_deadline(provider, query, media_types, **kwargs):
            deadlines.append(http_client._deadline.get())
            return self.answer(provider)
        search.side_effect = note_deadline
        started = time.monotonic()
        search_enabled_providers("test", "manga", search_sources=self.manga_sources())
        self.assertEqual(len(deadlines), 2)
        for deadline in deadlines:
            self.assertAlmostEqual(deadline - started, 10, delta=1)
        # The deadline belongs to the provider calls, not to the request that asked for them.
        self.assertIsNone(http_client._deadline.get())

    @patch("apps.providers.search.SEARCH_DEADLINE_SECONDS", 0.1)
    @patch("apps.providers.search.missing_required_credentials", return_value="")
    @patch("apps.providers.search.search_provider_cached")
    def test_a_request_cut_off_at_the_deadline_is_reported_as_late(self, search, credentials):
        def cut_off(provider, query, media_types, **kwargs):
            if provider.provider_key == "anilist":
                time.sleep(0.2)
                raise httpx.ReadTimeout("cut off at the deadline")
            return self.answer(provider)
        search.side_effect = cut_off
        results, problems, _ = search_enabled_providers("test", "manga", search_sources=self.manga_sources())
        self.assertEqual([item.provider_key for item in results.results], ["yes24"])
        self.assertEqual([(problem.provider_key, problem.message) for problem in problems], [("anilist", LATE_PROVIDER_MESSAGE)])
