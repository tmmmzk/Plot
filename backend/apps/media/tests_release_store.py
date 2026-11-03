from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from threading import Barrier
from unittest.mock import patch

from django.db import IntegrityError, close_old_connections, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.db.models.query import QuerySet
from django.test import TestCase, TransactionTestCase, skipUnlessDBFeature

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


class EpisodeRowTests(TestCase):
    def setUp(self):
        self.media = MediaItem.objects.create(media_type="tv", title="Episode identity")
        self.refreshed_at = datetime(2026, 9, 1, tzinfo=UTC)

    def episode(self, source_event_id, airs_at, *, episode_number=3):
        return {
            "source_event_id": source_event_id,
            "kind": "episode",
            "season_number": 2,
            "episode_number": episode_number,
            "label": "",
            "precision": "datetime",
            "airs_at": airs_at,
            "release_date": None,
        }

    def test_an_episode_given_a_new_id_keeps_its_row(self):
        persist_release_definitions(
            self.media, "tmdb", [self.episode("tv-episode:old", datetime(2026, 9, 10, 12, tzinfo=UTC))], self.refreshed_at,
        )
        row = ReleaseEvent.objects.get()

        persist_release_definitions(
            self.media, "tmdb", [self.episode("tv-episode:new", datetime(2026, 9, 24, 12, tzinfo=UTC))], self.refreshed_at,
        )

        row.refresh_from_db()
        self.assertEqual(ReleaseEvent.objects.count(), 1)
        self.assertEqual((row.source_event_id, row.airs_at), ("tv-episode:new", datetime(2026, 9, 24, 12, tzinfo=UTC)))

    def test_an_id_that_moved_to_another_episode_gives_way_to_that_episodes_row(self):
        airs_at = datetime(2026, 9, 10, 12, tzinfo=UTC)
        persist_release_definitions(self.media, "tmdb", [
            self.episode("tv-episode:a", airs_at, episode_number=3),
            self.episode("tv-episode:b", airs_at, episode_number=4),
        ], self.refreshed_at)
        episode_four = ReleaseEvent.objects.get(episode_number=4)

        persist_release_definitions(self.media, "tmdb", [
            self.episode("tv-episode:a", airs_at, episode_number=4),
        ], self.refreshed_at)

        self.assertEqual(list(ReleaseEvent.objects.values_list("id", "source_event_id", "episode_number")), [
            (episode_four.id, "tv-episode:a", 4),
        ])

    def test_episodes_that_trade_ids_in_one_refresh_both_keep_their_rows(self):
        airs_at = datetime(2026, 9, 10, 12, tzinfo=UTC)
        persist_release_definitions(self.media, "tmdb", [
            self.episode("tv-episode:a", airs_at, episode_number=3),
            self.episode("tv-episode:b", airs_at, episode_number=4),
        ], self.refreshed_at)
        rows = dict(ReleaseEvent.objects.values_list("episode_number", "id"))

        persist_release_definitions(self.media, "tmdb", [
            self.episode("tv-episode:b", airs_at, episode_number=3),
            self.episode("tv-episode:a", airs_at, episode_number=4),
        ], self.refreshed_at)

        self.assertEqual(sorted(ReleaseEvent.objects.values_list("id", "source_event_id", "episode_number")), sorted([
            (rows[3], "tv-episode:b", 3),
            (rows[4], "tv-episode:a", 4),
        ]))

    def test_a_second_row_for_the_same_episode_is_refused(self):
        for season_number in (2, None):
            with self.subTest(season_number=season_number):
                ReleaseEvent.objects.all().delete()
                fields = {"media": self.media, "source": "anilist", "season_number": season_number, "episode_number": 1}
                ReleaseEvent.objects.create(source_event_id="first", airs_at=self.refreshed_at, **fields)
                with self.assertRaises(IntegrityError), transaction.atomic():
                    ReleaseEvent.objects.create(source_event_id="second", airs_at=self.refreshed_at, **fields)


class EpisodeRowMigrationTests(TransactionTestCase):
    def test_startup_keeps_each_episodes_latest_row_and_then_refuses_another(self):
        previous = ("media", "0069_unique_media_slugs")
        current = ("media", "0071_unique_release_episode")
        executor = MigrationExecutor(connection)
        executor.migrate([previous])
        old_apps = executor.loader.project_state([previous]).apps
        OldMedia = old_apps.get_model("media", "MediaItem")
        OldEvent = old_apps.get_model("media", "ReleaseEvent")
        media = OldMedia.objects.create(title="Duplicated schedule", slug="duplicated-schedule", media_type="anime")
        airs_at = datetime(2026, 9, 10, 12, tzinfo=UTC)
        older = OldEvent.objects.create(media=media, source="anilist", source_event_id="older", episode_number=1, airs_at=airs_at)
        latest = OldEvent.objects.create(media=media, source="anilist", source_event_id="latest", episode_number=1, airs_at=airs_at)
        other = OldEvent.objects.create(media=media, source="anilist", source_event_id="other", episode_number=2, airs_at=airs_at)
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([current])
            self.assertEqual(set(ReleaseEvent.objects.values_list("id", flat=True)), {latest.id, other.id})
            self.assertFalse(ReleaseEvent.objects.filter(id=older.id).exists())
            with self.assertRaises(IntegrityError), transaction.atomic():
                ReleaseEvent.objects.create(media_id=media.id, source="anilist", source_event_id="again", episode_number=1, airs_at=airs_at)
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())
