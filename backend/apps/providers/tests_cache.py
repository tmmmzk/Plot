"""How long provider answers are kept, and the search and discover caches."""

import json
from datetime import datetime, timezone as dt_timezone
from threading import Barrier
from unittest.mock import patch

import httpx
from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings

from apps.providers.cache import invalidate_search_cache, search_cache_namespace
from apps.providers.parsing import normalize_search_query
from apps.providers.search import popular_tmdb_cached, search_provider_cached
from apps.providers.types import (
    ProviderSearchError,
    ProviderSearchResult,
    ProviderSearchResults,
    ProviderUnavailableError,
    SearchCacheError,
    SearchCacheRateLimitError,
)

from .cache_policy import detail_cache_ttl, metadata_refresh_ttl, structure_cache_ttl
from .discover import discover_media_type, discover_section_cached
from .models import CatalogSettings, MetadataLanguage, ProviderConfig
from .test_support import CacheTestCase, LOCAL_CACHE, found, status_error


class ProviderCachePolicyTests(SimpleTestCase):
    @override_settings(PLOT_CACHE_ACTIVE_SECONDS=21_600, PLOT_DETAIL_STABLE_CACHE_SECONDS=15_552_000)
    def test_detail_cache_lasts_by_media_state(self):
        self.assertEqual(detail_cache_ttl("tmdb", "tv", {"status": "Returning Series"}), 21_600)
        self.assertEqual(detail_cache_ttl("tmdb", "tv", {"status": "Ended"}), 15_552_000)

    @override_settings(PLOT_CACHE_ACTIVE_SECONDS=21_600, TIME_ZONE="Asia/Seoul")
    def test_detail_cache_ends_when_its_next_episode_is_out(self):
        now = datetime(2027, 1, 3, 13, 0, tzinfo=dt_timezone.utc)
        airing = {"status": "RELEASING", "nextAiringEpisode": {"airingAt": int(now.timestamp()) + 3_600}}
        # 22:00 in Seoul, so the dated episode is out when the day ends two hours later.
        dated = {"status": "Returning Series", "next_episode_to_air": {"air_date": "2027-01-03"}}
        aired = {"status": "RELEASING", "nextAiringEpisode": {"airingAt": int(now.timestamp()) - 60}}
        with patch("apps.providers.cache_policy.django_timezone.now", return_value=now):
            self.assertEqual(detail_cache_ttl("anilist", "anime", airing), 3_600)
            self.assertEqual(detail_cache_ttl("tmdb", "tv", dated), 7_200)
            self.assertEqual(detail_cache_ttl("anilist", "anime", aired), 300)
            self.assertEqual(detail_cache_ttl("anilist", "anime", {"status": "RELEASING"}), 21_600)

    @override_settings(PLOT_METADATA_STABLE_REFRESH_SECONDS=15_552_000)
    def test_stable_work_refreshes_on_the_stable_interval(self):
        self.assertEqual(metadata_refresh_ttl("stable"), 15_552_000)

    @override_settings(
        PLOT_CACHE_ACTIVE_SECONDS=21_600,
        PLOT_STRUCTURE_STABLE_CACHE_SECONDS=31_536_000,
    )
    def test_finished_season_is_long_lived_even_while_show_is_active(self):
        structure = {
            "groups": [{"id": "1", "item_count": 2}],
            "items": [
                {"released_at": {"value": "2020-01-01", "precision": "day", "basis": "reported"}},
                {"released_at": {"value": "2020-01-08", "precision": "day", "basis": "reported"}},
            ],
        }
        ttl = structure_cache_ttl(
            "tmdb",
            "tv",
            "1",
            structure,
            {"status": "Returning Series"},
        )
        self.assertEqual(ttl, 31_536_000)


class SearchQueryTests(SimpleTestCase):
    def test_full_width_letters_and_extra_spaces_are_normalized(self):
        self.assertEqual(normalize_search_query("  Ｔｅｓｔ　 query\n"), "Test query")


@override_settings(CACHES=LOCAL_CACHE)
class SearchCacheTests(CacheTestCase):
    @patch("apps.providers.search.search_provider", return_value=ProviderSearchResults([found("Cached")]))
    def test_same_query_after_normalizing_is_asked_once(self, search_provider):
        first = search_provider_cached(self.provider, "  FOO　bar  ", ["book"])
        second = search_provider_cached(self.provider, "foo bar", ["book"])
        self.assertEqual([first.results[0].title, second.results[0].title], ["Cached", "Cached"])
        search_provider.assert_called_once_with(self.provider, "FOO bar", ["book"], page=1)

    @patch("apps.providers.search.search_provider", return_value=ProviderSearchResults([found("Cached")]))
    def test_other_media_types_are_asked_again(self, search_provider):
        search_provider_cached(self.provider, "foo bar", ["book"])
        search_provider_cached(self.provider, "foo bar", ["movie"])
        self.assertEqual(search_provider.call_count, 2)

    @patch("apps.providers.search.search_provider", return_value=ProviderSearchResults([found("Cached")]))
    def test_another_metadata_language_asks_only_providers_that_use_it(self, search_provider):
        open_library = ProviderConfig.objects.get(provider_key="open-library")
        for provider in (self.provider, open_library):
            search_provider_cached(provider, "foo bar", ["book"])
        CatalogSettings.objects.update_or_create(pk=1, defaults={"metadata_language": MetadataLanguage.JAPANESE})
        for provider in (self.provider, open_library):
            search_provider_cached(provider, "foo bar", ["book"])
        self.assertEqual([call.args[0] for call in search_provider.call_args_list], [self.provider, open_library, open_library])

    def test_users_who_never_refreshed_share_one_namespace(self):
        self.assertEqual(search_cache_namespace(101), search_cache_namespace(202))

    @patch("apps.providers.search.search_provider", return_value=ProviderSearchResults([found("Cached")]))
    def test_refreshing_moves_only_that_user_to_a_fresh_namespace(self, search_provider):
        cache.set("unrelated-cache-key", "keep", timeout=None)
        shared = search_cache_namespace(202)
        search_provider_cached(self.provider, "query", ["book"], cache_namespace=search_cache_namespace(101))

        invalidate_search_cache(101)
        search_provider_cached(self.provider, "query", ["book"], cache_namespace=search_cache_namespace(101))
        search_provider_cached(self.provider, "query", ["book"], cache_namespace=search_cache_namespace(202))

        self.assertEqual(search_provider.call_count, 2)
        self.assertEqual(search_cache_namespace(202), shared)
        self.assertEqual(cache.get("unrelated-cache-key"), "keep")

    def test_refreshing_again_within_the_cooldown_is_refused(self):
        invalidate_search_cache(101)
        with self.assertRaises(SearchCacheRateLimitError):
            invalidate_search_cache(101)
        # Another user's refresh is not held back.
        invalidate_search_cache(202)

    def test_cache_failure_while_refreshing_releases_the_cooldown(self):
        with patch.object(cache, "incr", side_effect=ConnectionError("cache down")):
            with self.assertRaises(SearchCacheError):
                invalidate_search_cache(101)
        invalidate_search_cache(101)


@override_settings(CACHES=LOCAL_CACHE)
class DiscoverCacheTests(CacheTestCase):
    def discover(self):
        return discover_section_cached(self.provider, "book", "popular", limit=10)

    @patch("apps.providers.discover._fetch_discover_section", return_value=[found("Discovered")])
    def test_section_is_fetched_once_while_cached(self, fetch_section):
        self.assertEqual([self.discover()[0].title, self.discover()[0].title], ["Discovered", "Discovered"])
        fetch_section.assert_called_once_with(self.provider, "book", "popular", limit=10)

    # The fresh copy is never kept, so every call after the first goes upstream.
    @override_settings(PLOT_DISCOVER_CACHE_SECONDS=0)
    @patch("apps.providers.discover._fetch_discover_section")
    def test_temporary_failure_serves_the_last_results(self, fetch_section):
        for error in [httpx.ReadTimeout("timed out"), status_error(503), ProviderUnavailableError("temporarily unavailable")]:
            with self.subTest(error=type(error).__name__):
                cache.clear()
                fetch_section.side_effect = [[found("Last good")], error]
                self.discover()
                self.assertEqual(self.discover()[0].title, "Last good")

    @override_settings(PLOT_DISCOVER_CACHE_SECONDS=0)
    @patch("apps.providers.discover._fetch_discover_section")
    def test_served_last_results_hold_off_the_next_fetch(self, fetch_section):
        fetch_section.side_effect = [[found("Last good")], httpx.ReadTimeout("timed out")]
        self.discover()
        self.discover()
        self.assertEqual(self.discover()[0].title, "Last good")
        self.assertEqual(fetch_section.call_count, 2)

    @override_settings(PLOT_DISCOVER_CACHE_SECONDS=0)
    @patch("apps.providers.discover._fetch_discover_section")
    def test_request_and_provider_errors_are_raised_not_hidden(self, fetch_section):
        for error in [status_error(401), ProviderSearchError("invalid request")]:
            with self.subTest(error=type(error).__name__):
                cache.clear()
                fetch_section.side_effect = [[found("Last good")], error]
                self.discover()
                with self.assertRaises(type(error)):
                    self.discover()


class DiscoverTests(TestCase):
    @patch("apps.providers.discover.discover_section_cached")
    def test_sections_are_fetched_at_once_and_kept_in_display_order(self, fetch_section):
        provider, _ = ProviderConfig.objects.update_or_create(
            provider_key="yes24",
            defaults={
                "display_name": "YES24",
                "enabled": True,
                "media_types": ["book"],
            },
        )
        provider.set_credentials({"api_key": "test"})
        provider.save()
        started = Barrier(3)

        def fetch(_provider, media_type, section_key, *, limit):
            started.wait(timeout=2)
            return [ProviderSearchResult(
                provider_key="yes24",
                provider_name="YES24",
                provider_id=section_key,
                media_type=media_type,
                title=section_key,
            )]

        fetch_section.side_effect = fetch

        sections, problems = discover_media_type("book", limit=10)

        self.assertEqual(problems, [])
        self.assertEqual([section.key for section in sections], ["realtime", "bestseller", "new"])
        self.assertEqual([section.items[0].title for section in sections], ["realtime", "bestseller", "new"])

    @patch("apps.providers.discover.discover_section_cached")
    def test_failed_sections_are_reported_once_and_the_rest_kept(self, fetch_section):
        ProviderConfig.objects.update_or_create(
            provider_key="anilist",
            defaults={"display_name": "AniList", "enabled": True},
        )
        result = ProviderSearchResult(
            provider_key="anilist", provider_name="AniList", provider_id="1",
            media_type="anime", title="Trending",
        )
        for error, message in [
            (ProviderSearchError("unavailable"), "unavailable"),
            (httpx.ReadTimeout("timed out"), "Network error: ReadTimeout"),
            (json.JSONDecodeError("invalid", "", 0), "공급자 응답을 읽지 못했습니다. 다시 시도해 주세요."),
        ]:
            with self.subTest(error=type(error).__name__):
                def fetch(_provider, media_type, section_key, *, limit):
                    if section_key == "trending":
                        return [result]
                    raise error

                fetch_section.side_effect = fetch
                sections, problems = discover_media_type("anime")

                self.assertEqual([section.key for section in sections], ["trending"])
                self.assertEqual(sections[0].items, [result])
                self.assertEqual([problem.message for problem in problems], [message])
                self.assertEqual(problems[0].provider_name, "AniList")


@override_settings(CACHES=LOCAL_CACHE)
class TmdbPopularCacheTests(CacheTestCase):
    def popular(self):
        return popular_tmdb_cached(self.provider, ["movie"], limit=30)

    @patch("apps.providers.search.popular_tmdb", return_value=[found("Popular", provider_key="tmdb", media_type="movie")])
    def test_popular_is_fetched_once_while_cached(self, popular):
        self.assertEqual([self.popular()[0].title, self.popular()[0].title], ["Popular", "Popular"])
        popular.assert_called_once_with(self.provider, ["movie"], limit=30)

    # The fresh copy is never kept, so every call after the first goes upstream.
    @patch("apps.providers.search.TMDB_POPULAR_CACHE_SECONDS", 0)
    @patch("apps.providers.search.popular_tmdb")
    def test_temporary_failure_serves_the_last_results(self, popular):
        for error in [httpx.ReadTimeout("timed out"), status_error(503)]:
            with self.subTest(error=type(error).__name__):
                cache.clear()
                popular.side_effect = [[found("Last good", provider_key="tmdb", media_type="movie")], error]
                self.popular()
                self.assertEqual(self.popular()[0].title, "Last good")

    @patch("apps.providers.search.TMDB_POPULAR_CACHE_SECONDS", 0)
    @patch("apps.providers.search.popular_tmdb")
    def test_request_errors_are_raised_not_hidden(self, popular):
        popular.side_effect = [[found("Last good", provider_key="tmdb", media_type="movie")], status_error(401)]
        self.popular()
        with self.assertRaises(httpx.HTTPStatusError):
            self.popular()
