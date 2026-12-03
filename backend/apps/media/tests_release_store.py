from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from threading import Barrier
from unittest.mock import patch

from django.conf import settings
from django.db import IntegrityError, close_old_connections, connection, connections, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import TestCase, TransactionTestCase, skipUnlessDBFeature
from django.utils import timezone

from .models import MediaItem, ReleaseEvent
from .release_dates import date_only_fields
from .release_providers.detail import store_detail_next_episode
from . import release_store
from .release_store import persist_release_definitions
from apps.notifications.models import ReleaseNotificationDelivery


class ReleaseStoreConcurrencyTests(TransactionTestCase):
    def write_at_once(self, media, definitions):
        """Two refreshes of one work, each with its own definitions, that reach the writer together."""
        refreshed_at = datetime(2026, 9, 23, tzinfo=UTC)
        arriving = Barrier(2)
        original_write = release_store.write_release_definitions

        def write_together(*args, **kwargs):
            arriving.wait(timeout=10)
            return original_write(*args, **kwargs)

        def refresh(definition):
            close_old_connections()
            try:
                return persist_release_definitions(media, "tmdb", [definition], refreshed_at)
            finally:
                connections.close_all()

        with patch.object(release_store, "write_release_definitions", write_together):
            with ThreadPoolExecutor(max_workers=2) as executor:
                return list(executor.map(refresh, definitions))

    @skipUnlessDBFeature("has_select_for_update")
    def test_concurrent_refreshes_create_one_event(self):
        media = MediaItem.objects.create(media_type="movie", title="Concurrent release")
        definition = {"source_event_id": "movie:77:release", "kind": "release", **date_only_fields(date(2026, 10, 1))}

        self.assertEqual(self.write_at_once(media, [definition, definition]), [(1, 0), (1, 0)])
        self.assertEqual(ReleaseEvent.objects.count(), 1)

    @skipUnlessDBFeature("has_select_for_update")
    def test_concurrent_writers_naming_one_episode_by_different_ids_keep_one_row(self):
        media = MediaItem.objects.create(media_type="tv", title="Concurrent episode")
        episode = {"kind": "episode", "season_number": 1, "episode_number": 2, "label": "", **date_only_fields(date(2026, 10, 1))}

        self.write_at_once(media, [
            {"source_event_id": "tv-episode:old", **episode},
            {"source_event_id": "tv-episode:new", **episode},
        ])

        self.assertEqual(ReleaseEvent.objects.filter(media=media).count(), 1)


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

    def test_details_naming_a_stored_episode_by_a_new_id_update_its_row(self):
        media = MediaItem.objects.create(media_type="tv", title="Added again", primary_provider="tmdb", primary_provider_id="9")
        air_date = timezone.localdate() + timedelta(days=5)
        row = ReleaseEvent.objects.create(
            media=media, source="tmdb", source_event_id="tv-episode:old", season_number=2, episode_number=3,
            **date_only_fields(air_date - timedelta(days=1)),
        )

        store_detail_next_episode(media, {"next_episode_to_air": {
            "id": 77, "season_number": 2, "episode_number": 3, "air_date": air_date.isoformat(), "name": "",
        }})

        row.refresh_from_db()
        self.assertEqual(ReleaseEvent.objects.filter(media=media).count(), 1)
        self.assertEqual((row.source_event_id, row.release_date), ("tv-episode:77", air_date))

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
        notifications = ("notifications", "0007_legacy_apprise_urls")
        executor = MigrationExecutor(connection)
        executor.migrate([previous, notifications])
        old_apps = executor.loader.project_state([previous, notifications]).apps
        OldMedia = old_apps.get_model("media", "MediaItem")
        OldEvent = old_apps.get_model("media", "ReleaseEvent")
        media = OldMedia.objects.create(title="Duplicated schedule", slug="duplicated-schedule", media_type="anime")
        airs_at = datetime(2026, 9, 10, 12, tzinfo=UTC)
        older = OldEvent.objects.create(media=media, source="anilist", source_event_id="older", episode_number=1, airs_at=airs_at)
        latest = OldEvent.objects.create(media=media, source="anilist", source_event_id="latest", episode_number=1, airs_at=airs_at)
        other = OldEvent.objects.create(media=media, source="anilist", source_event_id="other", episode_number=2, airs_at=airs_at)
        # Only the row about to go was announced; the kept row must carry that, or the episode goes out again.
        user = old_apps.get_model(*settings.AUTH_USER_MODEL.split(".")).objects.create(username="announced")
        entry = old_apps.get_model("media", "TrackingEntry").objects.create(user=user, media=media, status="in_progress", kind="work")
        channel = old_apps.get_model("notifications", "NotificationChannel").objects.create(
            user=user, name="Discord", provider="discord", encrypted_config="", destination_label="Discord",
        )
        rule = old_apps.get_model("notifications", "NotificationRule").objects.create(channel=channel, name="Before")
        sent = old_apps.get_model("notifications", "ReleaseNotificationDelivery").objects.create(
            channel=channel, rule=rule, release_event=older, tracking_entry=entry, scheduled_for=airs_at, status="sent",
        )
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([current])
            # The model as of this migration; later ones add columns this database does not have yet.
            ReleaseEvent = executor.loader.project_state([current]).apps.get_model("media", "ReleaseEvent")
            self.assertEqual(set(ReleaseEvent.objects.values_list("id", flat=True)), {latest.id, other.id})
            self.assertFalse(ReleaseEvent.objects.filter(id=older.id).exists())
            self.assertEqual(
                list(ReleaseNotificationDelivery.objects.values_list("id", "release_event_id", "status")),
                [(sent.id, latest.id, "sent")],
            )
            with self.assertRaises(IntegrityError), transaction.atomic():
                ReleaseEvent.objects.create(media_id=media.id, source="anilist", source_event_id="again", episode_number=1, airs_at=airs_at)
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())


class ReleaseNameMigrationTests(TransactionTestCase):
    def test_saved_release_names_become_fields_and_an_unread_one_stays(self):
        previous = ("media", "0071_unique_release_episode")
        current = ("media", "0072_release_event_type_fields")
        executor = MigrationExecutor(connection)
        executor.migrate([previous])
        try:
            old_apps = executor.loader.project_state([previous]).apps
            media = old_apps.get_model("media", "MediaItem").objects.create(
                title="Named release", slug="named-release", media_type="movie",
            )
            day = {"precision": "date", "release_date": date(2027, 2, 12), "airs_at": datetime(2027, 2, 12, tzinfo=UTC)}
            labels = {
                "country": "한국 극장 개봉", "book": "출간", "platforms": "출시 · PC, PS5, Switch 외",
                "unread": "특별 상영", "episode": "에피소드 제목",
            }
            ids = {
                key: old_apps.get_model("media", "ReleaseEvent").objects.create(
                    media=media, source="tmdb", source_event_id=key, label=label,
                    kind="episode" if key == "episode" else "release",
                    episode_number=1 if key == "episode" else None, **day,
                ).id
                for key, label in labels.items()
            }
            executor = MigrationExecutor(connection)
            executor.migrate([current])
            Event = executor.loader.project_state([current]).apps.get_model("media", "ReleaseEvent")
            saved = {
                key: Event.objects.values_list("label", "release_type", "region", "platforms").get(id=pk)
                for key, pk in ids.items()
            }
            self.assertEqual(saved, {
                "country": ("", "theatrical", "KR", []),
                "book": ("", "", "", []),
                "platforms": ("", "", "", ["PC", "PS5", "Switch"]),
                "unread": ("특별 상영", "", "", []),
                # An episode's label is its own title.
                "episode": ("에피소드 제목", "", "", []),
            })
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())
