from django.conf import settings
from django.test import override_settings
from django.test.runner import DiscoverRunner


class IsolatedCacheTestRunner(DiscoverRunner):
    """Tests must never clear or increment the running app's Redis cache."""

    def setup_test_environment(self, **kwargs):
        super().setup_test_environment(**kwargs)
        from django.test import SimpleTestCase
        from plot.test_client import CatalogClient
        self.original_client_class = SimpleTestCase.client_class
        SimpleTestCase.client_class = CatalogClient
        self.cache_settings = override_settings(CACHES={
            alias: {
                "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
                "LOCATION": f"plot-tests-{alias}",
            }
            for alias in settings.CACHES
        })
        self.cache_settings.enable()

    def teardown_test_environment(self, **kwargs):
        try:
            super().teardown_test_environment(**kwargs)
        finally:
            from django.test import SimpleTestCase
            SimpleTestCase.client_class = self.original_client_class
            self.cache_settings.disable()
