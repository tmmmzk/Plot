from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from unittest.mock import patch

from django.conf import settings
from django.core.cache import cache
from django.test import SimpleTestCase, override_settings
from apps.core.api_errors import ApiError

from .rate_limits import enforce_search_rate_limit


@override_settings(PLOT_SEARCH_REQUESTS_PER_MINUTE=2)
class SearchRateLimitTests(SimpleTestCase):
    def setUp(self):
        # This assertion runs before any cache mutation, including clear().
        self.assertEqual(settings.CACHES["default"]["BACKEND"],
                         "django.core.cache.backends.locmem.LocMemCache")
        cache.clear()

    def at(self, seconds):
        return patch("apps.media.rate_limits.timezone.now", return_value=datetime.fromtimestamp(seconds, tz=timezone.utc))

    def test_limit_is_per_account(self):
        with self.at(600):
            enforce_search_rate_limit(1)
            enforce_search_rate_limit(1)
            with self.assertRaises(ApiError) as error:
                enforce_search_rate_limit(1)
            self.assertEqual(error.exception.status_code, 429)
            enforce_search_rate_limit(2)

    def test_retries_do_not_extend_window_and_next_minute_recovers(self):
        with self.at(600):
            enforce_search_rate_limit(1)
            enforce_search_rate_limit(1)
        with self.at(659):
            for _ in range(3):
                with self.assertRaises(ApiError) as error:
                    enforce_search_rate_limit(1)
                self.assertEqual((error.exception.code, error.exception.params), ("search_rate_limited", {"seconds": 1}))
        with self.at(660):
            enforce_search_rate_limit(1)

    def test_legacy_permanent_counter_does_not_block_new_requests(self):
        cache.set("media-search-rate:1", 273, timeout=None)
        with self.at(600):
            enforce_search_rate_limit(1)
        self.assertEqual(cache.get("media-search-rate:1"), 273)

    def test_missing_ttl_cannot_block_future_windows(self):
        cache.set("media-search-rate:v2:1:10", 273, timeout=None)
        with self.at(659):
            with self.assertRaises(ApiError):
                enforce_search_rate_limit(1)
        with self.at(660):
            enforce_search_rate_limit(1)

    def test_counter_expires_after_its_active_window(self):
        with self.at(659), patch("apps.media.rate_limits.cache.add", wraps=cache.add) as add:
            enforce_search_rate_limit(1)
        add.assert_called_once_with("media-search-rate:v2:1:10", 1, timeout=120)

    @override_settings(PLOT_SEARCH_REQUESTS_PER_MINUTE=30)
    def test_simultaneous_requests_share_one_limit(self):
        def attempt(_):
            try:
                enforce_search_rate_limit(1)
                return True
            except ApiError:
                return False
        with self.at(600), ThreadPoolExecutor(max_workers=8) as pool:
            self.assertEqual(sum(pool.map(attempt, range(50))), 30)

    def test_cache_outage_does_not_break_search(self):
        with patch("apps.media.rate_limits.cache.add", side_effect=ConnectionError):
            enforce_search_rate_limit(1)
