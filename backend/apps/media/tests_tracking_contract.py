"""Current record contracts preserve stored history, identity, and user boundaries."""

import copy
import json
import uuid
from datetime import date, timedelta
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import IntegrityError, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import Client, TestCase, TransactionTestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.core.data_transfer import export_user_data, import_user_data

from .contract import CATALOG_CONTRACT
from .models import (
    MAX_NOTES_LENGTH, MAX_PROGRESS, EpisodeWatch, MediaItem, MediaList, MediaListItem, TrackingEntry, TrackingEvent,
    latest_day_on_earth, latest_watch_time,
)
from .test_support import library_list, tv_season


class TrackingContractTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="tracking-contract")
        self.other = get_user_model().objects.create_user(username="other-tracking-contract")
        self.client.force_login(self.user)
        enrichment = patch("apps.media.api_routes.items.metadata.enrich_media_for_detail", return_value=False)
        enrichment.start()
        self.addCleanup(enrichment.stop)

    def patch_entry(self, entry, values):
        response = self.client.patch(f"/api/media/trackings/{entry.id}", json.dumps(values), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def set_category(self, media, category):
        response = self.client.patch(f"/api/media/items/{media.id}", json.dumps({"library_category_override": category}), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["item"]

    def assert_classification(self, item, automatic, override, effective):
        self.assertEqual(item["classification"], {"automatic": automatic, "override": override, "effective": effective})
        self.assertNotIn("library_category", item)
        self.assertNotIn("classification_basis", item)

    def test_pin_current_automatic_category_then_return_to_auto_for_all_own_records(self):
        media = MediaItem.objects.create(title="Book", media_type="book", primary_provider="yes24", metadata={"raw": {"goodsType": "만화"}})
        first = TrackingEntry.objects.create(user=self.user, media=media)
        second = TrackingEntry.objects.create(user=self.user, media=media, playthrough=2)
        other = TrackingEntry.objects.create(user=self.other, media=media)

        pinned = self.set_category(media, "manga")
        self.assert_classification(pinned, "manga", "manga", "manga")
        media.metadata = {"raw": {"goodsType": "도서"}}
        media.save()
        detail = self.client.get(f"/api/media/items/{media.id}").json()
        self.assert_classification(detail, "book", "manga", "manga")
        self.assertEqual((detail["media_type"], detail["progress_unit"]), ("book", "page"))

        automatic = self.set_category(media, None)
        self.assert_classification(automatic, "book", None, "book")
        self.assertEqual(set(TrackingEntry.objects.filter(user=self.user, media=media).values_list("library_category", flat=True)), {""})
        other.refresh_from_db()
        self.assertEqual(other.library_category, "")

    def test_new_playthrough_keeps_the_works_category_unless_the_save_sets_it(self):
        media = MediaItem.objects.create(title="Book", media_type="book")
        first = TrackingEntry.objects.create(user=self.user, media=media, library_category="manga", repeats=7)

        def add(payload):
            response = self.client.post(f"/api/media/trackings/{first.id}/playthroughs", json.dumps(payload), content_type="application/json")
            self.assertEqual(response.status_code, 200, response.content)
            return response.json()

        kept = add({})
        self.assertEqual(TrackingEntry.objects.get(pk=kept["entry_id"]).library_category, "manga")
        self.assertEqual(kept["library"][-1]["item"]["classification"]["override"], "manga")
        self.assertIsNone(kept["item"])
        # Sent with the record, null returns the whole work to its automatic category.
        automatic = add({"library_category_override": None})
        self.assert_classification(automatic["item"], "book", None, "book")
        self.assertEqual(set(TrackingEntry.objects.filter(user=self.user, media=media).values_list("library_category", flat=True)), {""})
        first.refresh_from_db()
        self.assertEqual((first.playthrough, first.repeats), (1, 7))

    def test_record_save_sets_the_works_category_with_the_record(self):
        media = MediaItem.objects.create(title="Series", media_type="tv")
        series = TrackingEntry.objects.create(user=self.user, media=media, score=5)
        season = TrackingEntry.objects.create(user=self.user, media=media, parent_entry=series, season_number=1)
        other = TrackingEntry.objects.create(user=self.other, media=media)

        def categories():
            return set(TrackingEntry.objects.filter(user=self.user, media=media).values_list("library_category", flat=True))

        saved = self.patch_entry(series, {"score": 8, "library_category_override": "anime"})
        self.assert_classification(saved["item"], "tv", "anime", "anime")
        series.refresh_from_db()
        self.assertEqual(series.score, 8)
        self.assertEqual(categories(), {"anime"})
        other.refresh_from_db()
        self.assertEqual(other.library_category, "")
        # A record the server refuses leaves the category as it was.
        response = self.client.patch(
            f"/api/media/trackings/{season.id}",
            json.dumps({"progress": None, "library_category_override": "movie"}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(categories(), {"anime"})
        # Without the category the record saves alone.
        self.assertIsNone(self.patch_entry(series, {"score": 9})["item"])
        self.assertEqual(categories(), {"anime"})
        # The category alone leaves the record, and when it was last updated, as they were.
        series.refresh_from_db()
        updated_at = series.updated_at
        only_category = self.patch_entry(series, {"library_category_override": None})
        self.assert_classification(only_category["item"], "tv", None, "tv")
        self.assertEqual(categories(), {""})
        series.refresh_from_db()
        self.assertEqual((series.updated_at, series.score), (updated_at, 9))

    def test_summary_detail_list_and_anonymous_share_keep_native_identity_and_classification(self):
        media = MediaItem.objects.create(title="Book", media_type="book", primary_provider="yes24", metadata={"raw": {"goodsType": "만화"}})
        entry = TrackingEntry.objects.create(user=self.user, media=media, library_category="game", notes="private notes", score=9)
        TrackingEntry.objects.create(user=self.other, media=media, library_category="movie")
        media_list = MediaList.objects.create(user=self.user, title="List", share_token=uuid.uuid4())
        MediaListItem.objects.create(media_list=media_list, media=media, position=0)
        responses = [
            library_list(self.client, self.user)[0]["item"],
            self.client.get(f"/api/media/items/{media.id}").json(),
            self.client.get(f"/api/media/lists/{media_list.id}").json()["items"][0],
        ]
        public = Client().get(f"/api/shared-lists/{media_list.share_token}")
        self.assertEqual(public.status_code, 200)
        self.assertEqual(public["Cache-Control"], "no-store")
        shared = public.json()["items"][0]
        self.assertEqual(set(shared), {"title", "release_year", "media_type", "classification", "images"})
        for item in [*responses, shared]:
            self.assert_classification(item, "manga", "game", "game")
            self.assertEqual(item["media_type"], "book")
        self.client.force_login(self.other)
        self.assert_classification(library_list(self.client, self.user)[0]["item"], "manga", "movie", "movie")

    def test_catalog_only_list_and_share_have_no_user_override(self):
        media = MediaItem.objects.create(title="TV", media_type="tv", primary_provider="tmdb", metadata={"raw": {"genres": [{"id": 16}]}})
        media_list = MediaList.objects.create(user=self.user, title="List", share_token=uuid.uuid4())
        MediaListItem.objects.create(media_list=media_list, media=media, position=0)
        for item in [
            self.client.get(f"/api/media/lists/{media_list.id}").json()["items"][0],
            Client().get(f"/api/shared-lists/{media_list.share_token}").json()["items"][0],
        ]:
            self.assert_classification(item, "anime", None, "anime")
            self.assertEqual(item["media_type"], "tv")

    def test_parent_scope_names_its_own_linked_season_even_when_numbers_differ(self):
        media = MediaItem.objects.create(title="Series", media_type="tv")
        standalone = TrackingEntry.objects.create(user=self.user, media=MediaItem.objects.create(title="Film", media_type="movie"))
        parent = TrackingEntry.objects.create(user=self.user, media=media, repeats=8, progress=2, total=4)
        season = TrackingEntry.objects.create(user=self.user, media=media, parent_entry=parent, season_number=3, playthrough=2, repeats=5, progress=2, total=4)
        foreign_parent = TrackingEntry.objects.create(user=self.other, media=media)
        TrackingEntry.objects.create(user=self.other, media=media, parent_entry=foreign_parent, season_number=1)
        summary = {item["id"]: item for item in library_list(self.client, self.user)}
        trackings = {item["id"]: item for item in self.client.get(f"/api/media/items/{media.id}/trackings").json()}
        # A library row and the records request give a record's scope the same way.
        self.assertEqual(trackings[parent.id]["scope"], {
            "kind": "season_group", "playthrough": 1, "season_number": None, "parent_id": None, "season": None, "counts_seasons": True,
        })
        self.assertEqual(summary[parent.id]["scope"], trackings[parent.id]["scope"])
        self.assertEqual(trackings[season.id]["scope"]["parent_id"], parent.id)
        for item in [summary[parent.id], trackings[parent.id]]:
            self.assertNotIn("repeats", item)
        self.assertEqual((summary[standalone.id]["scope"]["kind"], summary[standalone.id]["scope"]["counts_seasons"]), ("work", False))
        self.assertEqual((summary[season.id]["scope"]["kind"], summary[season.id]["scope"]["parent_id"]), ("season", parent.id))
        self.assertNotIn("notes", summary[parent.id])
        self.assertNotIn(foreign_parent.id, summary)

    def test_tv_summary_scopes_have_constant_queries_without_loading_metadata_json(self):
        def create(number):
            media = MediaItem.objects.create(title=f"Series {number}", media_type="tv")
            parent = TrackingEntry.objects.create(user=self.user, media=media)
            TrackingEntry.objects.create(user=self.user, media=media, parent_entry=parent, season_number=number)
        # Season cards, and the series records that group them as the works unit gives them.
        urls = [f"/api/media/library/page?grouping=none&locale=ko-KR&unit={unit}" for unit in ("cards", "works")]
        create(1)
        one = {}
        for url in urls:
            with CaptureQueriesContext(connection) as queries:
                self.client.get(url)
            one[url] = len(queries)
        for number in range(2, 5):
            create(number)
        for url in urls:
            with self.subTest(url=url), CaptureQueriesContext(connection) as many:
                response = self.client.get(url)
                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(len(response.json()["items"]), 4)
            self.assertEqual(one[url], len(many))
            self.assertFalse(any('"media_mediaitem"."metadata"' in query["sql"] for query in many.captured_queries))

    def test_a_season_keeps_its_series_records_user_and_work(self):
        media = MediaItem.objects.create(title="Series", media_type="tv")
        other_media = MediaItem.objects.create(title="Another series", media_type="tv")
        parent = TrackingEntry.objects.create(user=self.user, media=media)
        for user, season_media in ((self.other, media), (self.user, other_media)):
            with self.subTest(user=user.username, media=season_media.title), self.assertRaises(IntegrityError), transaction.atomic():
                TrackingEntry.objects.create(user=user, media=season_media, parent_entry=parent, season_number=0)
                # Checked at commit, which a test never reaches; ask for it now.
                connection.cursor().execute("SET CONSTRAINTS ALL IMMEDIATE")
        # A record linked to a series record is one of its seasons.
        with self.assertRaises(IntegrityError), transaction.atomic():
            TrackingEntry.objects.create(user=self.user, media=media, parent_entry=parent)
        season = TrackingEntry.objects.create(user=self.user, media=media, parent_entry=parent, season_number=1)
        # A season is no series record to link another season to.
        with self.assertRaises(IntegrityError), transaction.atomic():
            TrackingEntry.objects.create(user=self.user, media=media, parent_entry=season, season_number=1)
            connection.cursor().execute("SET CONSTRAINTS ALL IMMEDIATE")

    def test_a_record_holds_only_values_the_app_saves(self):
        media = MediaItem.objects.create(title="Book", media_type="book")
        ahead = latest_day_on_earth() + timedelta(days=1)
        for values in (
            {"status": "watching"}, {"library_category": "podcast"}, {"score": Decimal("10.5")}, {"score": -1},
            {"progress": -1}, {"progress": MAX_PROGRESS + 1}, {"total": MAX_PROGRESS + 1}, {"progress": 3, "total": 2},
            {"status": "completed", "progress": 1, "total": 2},
            {"started_on": date(2026, 9, 28), "finished_on": date(2026, 9, 1)},
            {"started_on": date(2026, 9, 1), "started_on_unknown": True},
            {"finished_on": date(2026, 9, 1), "finished_on_unknown": True},
            {"started_on": ahead}, {"finished_on": ahead},
            {"notes": "x" * (MAX_NOTES_LENGTH + 1)},
        ):
            with self.subTest(values=sorted(values)), self.assertRaises(IntegrityError), transaction.atomic():
                TrackingEntry.objects.create(user=self.user, media=media, **values)
        # The edges of each rule are values the app saves.
        TrackingEntry.objects.create(
            user=self.user, media=media, status="completed", library_category="manga", score=10, progress=MAX_PROGRESS,
            total=MAX_PROGRESS, started_on=date(2026, 9, 1), finished_on=date(2026, 9, 1), notes="x" * MAX_NOTES_LENGTH,
        )
        TrackingEntry.objects.create(
            user=self.user, media=media, playthrough=2, status="completed", score=0, started_on_unknown=True,
            finished_on_unknown=True,
        )
        # Today wherever it is today, and a watch timed now on a clock a little fast.
        TrackingEntry.objects.create(
            user=self.user, media=media, playthrough=3, started_on=latest_day_on_earth(), finished_on=latest_day_on_earth(),
        )
        today_ahead = tv_season(self.user, MediaItem.objects.create(title="Series", media_type="tv"), 1)
        EpisodeWatch.objects.create(entry=today_ahead, episode_number=1, watched_at=timezone.now() + timedelta(minutes=4))
        with self.assertRaises(IntegrityError), transaction.atomic():
            EpisodeWatch.objects.create(entry=today_ahead, episode_number=2, watched_at=latest_watch_time() + timedelta(minutes=1))

    def test_each_kind_of_record_keeps_its_shape(self):
        tv = MediaItem.objects.create(title="Series", media_type="tv")
        book = TrackingEntry.objects.create(user=self.user, media=MediaItem.objects.create(title="Book", media_type="book"))
        series = TrackingEntry.objects.create(user=self.user, media=tv)
        season = TrackingEntry.objects.create(user=self.user, media=tv, parent_entry=series, season_number=1)
        self.assertEqual(
            (book.kind, series.kind, season.kind),
            (TrackingEntry.Kind.WORK, TrackingEntry.Kind.TV_SERIES, TrackingEntry.Kind.TV_SEASON),
        )
        for make in (
            # A TV work has one series record, watched again by season.
            lambda: TrackingEntry.objects.create(user=self.user, media=tv),
            lambda: TrackingEntry.objects.create(user=self.other, media=tv, playthrough=2),
            # A season sits under a TV series record, never alone or under another work's record.
            lambda: TrackingEntry.objects.create(user=self.user, media=tv, season_number=2),
            lambda: TrackingEntry.objects.create(user=self.user, media=book.media, parent_entry=book, season_number=1),
            # Watches are a TV season's.
            lambda: EpisodeWatch.objects.create(entry=book, episode_number=1, watched_at_unknown=True),
            lambda: EpisodeWatch.objects.create(entry=series, episode_number=1, watched_at_unknown=True),
        ):
            with self.assertRaises(IntegrityError), transaction.atomic():
                make()
                # The links are checked at commit, which a test never reaches; ask for it now.
                connection.cursor().execute("SET CONSTRAINTS ALL IMMEDIATE")
        EpisodeWatch.objects.create(entry=season, episode_number=1, watched_at_unknown=True)

    def test_a_progress_change_holds_numbers_or_nothing(self):
        media = MediaItem.objects.create(title="Book", media_type="book")
        entry = TrackingEntry.objects.create(user=self.user, media=media)
        for payload in ({"from": 1, "to": 2.5}, {"from": None, "to": 3}, {"field": "progress"}, {"from": 0, "to": MAX_PROGRESS}):
            TrackingEvent.objects.create(entry=entry, kind="progress_changed", payload=payload)
        for payload in (
            {"from": "1", "to": 2}, {"from": 1, "to": True}, {"from": -1, "to": 2}, {"from": 1, "to": 10**309},
            # The same range as a record's progress.
            {"from": 1, "to": MAX_PROGRESS + 0.5},
        ):
            with self.subTest(payload=payload), self.assertRaises(IntegrityError), transaction.atomic():
                TrackingEvent.objects.create(entry=entry, kind="progress_changed", payload=payload)
        # Other changes keep their own plain values; only a record's creation holds a whole record.
        TrackingEvent.objects.create(entry=entry, kind="status_changed", payload={"from": "planned", "to": "completed"})
        TrackingEvent.objects.create(entry=entry, kind="created", payload={"from": None, "to": {"status": "planned"}})
        for kind, payload in (("status_changed", {"from": "planned", "to": {"status": "completed"}}), ("notes_changed", ["note"])):
            with self.subTest(kind=kind), self.assertRaises(IntegrityError), transaction.atomic():
                TrackingEvent.objects.create(entry=entry, kind=kind, payload=payload)

    def test_editing_tv_parent_keeps_distinct_legacy_counts_and_episode_history(self):
        media = MediaItem.objects.create(title="Series", media_type="tv")
        parent = TrackingEntry.objects.create(user=self.user, media=media, repeats=8, progress=2, total=4, status="in_progress")
        season = TrackingEntry.objects.create(user=self.user, media=media, parent_entry=parent, season_number=0, repeats=5, progress=2, total=4, status="in_progress")
        watch = EpisodeWatch.objects.create(entry=season, episode_number=2, watched_at=timezone.now())
        self.patch_entry(parent, {"score": 9, "repeats": 99, "playthrough": 99})
        parent.refresh_from_db()
        season.refresh_from_db()
        self.assertEqual((parent.repeats, season.repeats, parent.playthrough, season.playthrough), (8, 5, 1, 1))
        self.assertEqual((parent.score, season.score), (9, None))
        self.assertTrue(EpisodeWatch.objects.filter(pk=watch.pk, entry=season).exists())
        self.assertFalse(TrackingEvent.objects.filter(entry__in=[parent, season], kind="repeats_changed").exists())

    def test_backup_v1_v2_restore_both_legacy_counts_and_original_times_without_new_events(self):
        media = MediaItem.objects.create(title="Series", media_type="tv")
        parent = TrackingEntry.objects.create(user=self.user, media=media, repeats=8, library_category="anime")
        season = TrackingEntry.objects.create(user=self.user, media=media, parent_entry=parent, season_number=0, playthrough=2, repeats=5, library_category="anime")
        original_time = timezone.now() - timedelta(days=30)
        TrackingEntry.objects.filter(pk__in=[parent.id, season.id]).update(created_at=original_time, updated_at=original_time)
        event_payload = {"field": "repeats", "from": 3, "to": 5, "playthrough": 2}
        TrackingEvent.objects.create(entry=season, kind="repeats_changed", payload=event_payload)
        document = export_user_data(self.user)
        self.assertEqual({item["season_number"]: (item["playthrough"], item["repeats"]) for item in document["trackings"]}, {None: (1, 8), 0: (2, 5)})
        for version in (1, 2):
            restored = get_user_model().objects.create_user(username=f"restored-tracking-{version}")
            backup = copy.deepcopy(document)
            backup["version"] = version
            for _ in range(2):
                import_user_data(restored, backup, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)
                exported = export_user_data(restored)["trackings"]
                self.assertEqual(exported, document["trackings"])
                self.assertEqual(TrackingEntry.objects.filter(user=restored).count(), 2)
                self.assertEqual(TrackingEvent.objects.filter(entry__user=restored).count(), 1)

    def test_old_header_is_rejected_before_read_or_input_validation(self):
        bare = Client(HTTP_X_PLOT_CATALOG_CONTRACT=CATALOG_CONTRACT.rsplit(",", 1)[0])
        bare.force_login(self.user)
        for path, method, payload in [
            ("/api/media/library?media_id=1", "get", None),
            # The app's first request, so an old tab is told to refresh before reading anything else.
            ("/api/bootstrap", "get", None),
            ("/api/media/timeline", "get", None),
            ("/api/media/stats/summary", "get", None),
            ("/api/media/stats/ranking", "get", None),
            ("/api/media/stats/replay?year=2025", "get", None),
            ("/api/notifications/settings", "get", None),
            ("/api/notifications/settings/excluded", "post", {"media_id": 1}),
            ("/api/notifications/settings/excluded", "get", None),
            ("/api/media/library", "post", {"library_category": "book"}),
            ("/api/media/episode-watches/1", "delete", None),
        ]:
            response = getattr(bare, method)(path, json.dumps(payload), content_type="application/json") if payload is not None else getattr(bare, method)(path)
            self.assertEqual(response.status_code, 409, response.content)
            self.assertEqual(response.json()["code"], "contract_mismatch")
            # A page from before error codes reads only the detail.
            self.assertTrue(response.json()["detail"])
        self.assertEqual(Client().get("/api/media/library?media_id=1").status_code, 401)
        self.assertEqual(Client().get("/api/bootstrap").status_code, 401)
        current = Client(HTTP_X_PLOT_CATALOG_CONTRACT=CATALOG_CONTRACT)
        current.force_login(self.user)
        self.assertEqual(current.get("/api/bootstrap").status_code, 200)


class StorageRulesMigrationTests(TransactionTestCase):
    def test_dates_ahead_of_now_are_tidied_before_they_are_refused(self):
        previous = ("media", "0061_tracking_value_constraints")
        current = ("media", "0063_date_bounds_constraints")
        executor = MigrationExecutor(connection)
        executor.migrate([previous])
        old = executor.loader.project_state([previous]).apps
        OldMedia, OldEntry, OldWatch = (old.get_model("media", name) for name in ("MediaItem", "TrackingEntry", "EpisodeWatch"))
        owner = get_user_model().objects.create_user(username="dates-ahead")
        series = OldMedia.objects.create(title="미리 적은 드라마", slug="dates-ahead-series", media_type="tv")
        today, ahead = timezone.localdate(), timezone.localdate() + timedelta(days=3)
        finished_ahead = OldEntry.objects.create(user_id=owner.id, media=series, started_on=today, finished_on=ahead)
        both_ahead = OldEntry.objects.create(user_id=owner.id, media=series, playthrough=2, started_on=ahead, finished_on=ahead)
        watched_now = OldWatch.objects.create(entry=finished_ahead, episode_number=1, watched_at=timezone.now())
        watched_ahead = OldWatch.objects.create(entry=finished_ahead, episode_number=2, watched_at=timezone.now() + timedelta(days=1))
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([current])
            new = executor.loader.project_state([current]).apps
            Entry, Watch = new.get_model("media", "TrackingEntry"), new.get_model("media", "EpisodeWatch")

            def stored(model, row, *fields):
                return model.objects.values_list(*fields).get(pk=row.pk)

            self.assertEqual(stored(Entry, finished_ahead, "started_on", "finished_on"), (today, None))
            self.assertEqual(stored(Entry, both_ahead, "started_on", "finished_on"), (None, None))
            self.assertEqual(stored(Watch, watched_now, "watched_at", "watched_at_unknown"), (watched_now.watched_at, False))
            self.assertEqual(stored(Watch, watched_ahead, "watched_at", "watched_at_unknown"), (None, True))
            with self.assertRaises(IntegrityError), transaction.atomic():
                Entry.objects.filter(pk=both_ahead.pk).update(finished_on=ahead)
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())
