from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from threading import Barrier
from unittest.mock import patch

from django.db import close_old_connections
from django.db.models.query import QuerySet
from django.test import TransactionTestCase, skipUnlessDBFeature

from .models import MediaItem, ReleaseEvent
from .release_dates import date_only_fields
from .release_store import persist_release_definitions


class ReleaseStoreConcurrencyTests(TransactionTestCase):
    @skipUnlessDBFeature("has_select_for_update")
    def test_concurrent_refreshes_create_one_event(self):
        media = MediaItem.objects.create(media_type="game", title="Concurrent release")
        refreshed_at = datetime(2026, 9, 23, tzinfo=UTC)
        definition = {
            "source_event_id": "game:77:2026-10-01",
            "kind": "release",
            **date_only_fields(date(2026, 10, 1)),
        }
        inserting = Barrier(2)
        original_create = QuerySet.create

        def simultaneous_create(queryset, **kwargs):
            if queryset.model is ReleaseEvent:
                inserting.wait(timeout=10)
            return original_create(queryset, **kwargs)

        def refresh():
            close_old_connections()
            try:
                return persist_release_definitions(media, "igdb", [definition], refreshed_at)
            finally:
                close_old_connections()

        with patch.object(QuerySet, "create", simultaneous_create):
            with ThreadPoolExecutor(max_workers=2) as executor:
                results = list(executor.map(lambda _: refresh(), range(2)))

        self.assertEqual(results, [(1, 0), (1, 0)])
        self.assertEqual(ReleaseEvent.objects.count(), 1)
