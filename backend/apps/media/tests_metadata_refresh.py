"""Exercise provider refreshes together with the tracking records they can change."""

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from threading import Event
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import close_old_connections, connection
from django.test import TestCase, TransactionTestCase, skipUnlessDBFeature
from django.utils import timezone

from apps.providers.models import ProviderConfig

from . import metadata
from .api_routes.items import refresh_item
from .models import MediaItem, TrackingEntry
from .tracking import adjust_library_progress
from .tracking_schemas import ProgressAdjustmentIn
from .tracking_totals import sync_entry_total


class MetadataRefreshTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="refresh-owner")
        self.other = get_user_model().objects.create_user(username="refresh-other")
        for key in ("anilist", "tmdb"):
            ProviderConfig.objects.update_or_create(provider_key=key, defaults={
                "display_name": key, "enabled": True, "capabilities": ["details"],
            })

    def make_media(self, provider_id, *, tv=False):
        return MediaItem.objects.create(
            title=f"Refresh {provider_id}", media_type="tv" if tv else "anime",
            primary_provider="tmdb" if tv else "anilist", primary_provider_id=provider_id,
            metadata={"raw": {"number_of_episodes" if tv else "episodes": 12}},
        )

    def refresh(self, mode, entry, detail):
        title_source = {"original_name": None} if entry.media.media_type == "tv" else {"title": {"native": None}}
        detail = {**title_source, **detail}
        with patch("apps.providers.search.fetch_provider_detail", return_value=detail), patch(
            "apps.media.api_routes.items.fetch_structure", return_value={"groups": []},
        ):
            if mode == "manual":
                return refresh_item(self.user, entry.media_id)
            if mode == "worker":
                metadata.refresh_due_media_details(limit=20)
            else:
                metadata.enrich_media_for_detail(entry.media)

    def test_all_refresh_paths_reconcile_all_users_and_preserve_custom_totals(self):
        for mode in ("manual", "worker", "detail"):
            with self.subTest(mode=mode):
                media = self.make_media(mode)
                following = TrackingEntry.objects.create(user=self.user, media=media, total=12, progress=5)
                completed = TrackingEntry.objects.create(
                    user=self.other, media=media, total=12, progress=12, status="completed",
                )
                custom = TrackingEntry.objects.create(user=self.other, media=media, playthrough=2, total=10, progress=3)
                missing = TrackingEntry.objects.create(user=self.other, media=media, playthrough=3)
                result = self.refresh(mode, following, {"episodes": 24})
                if mode == "manual":
                    self.assertEqual(result.total, 24)
                for entry, expected in ((following, (24, 5)), (completed, (24, 24)), (custom, (10, 3)), (missing, (24, 0))):
                    entry.refresh_from_db()
                    self.assertEqual((entry.total, entry.progress), expected)
                self.assertFalse(custom.events.exists())
                self.assertTrue(following.events.filter(payload__source="metadata_refresh").exists())

    def test_all_refresh_paths_preserve_tv_season_and_parent_totals(self):
        for mode in ("manual", "worker", "detail"):
            with self.subTest(mode=mode):
                media = self.make_media(mode, tv=True)
                parent = TrackingEntry.objects.create(user=self.user, media=media, total=12, progress=12, status="completed")
                season = TrackingEntry.objects.create(
                    user=self.user, media=media, parent_entry=parent, season_number=1,
                    total=12, progress=12, status="completed",
                )
                self.refresh(mode, parent, {"number_of_episodes": 24})
                for entry in (parent, season):
                    entry.refresh_from_db()
                    self.assertEqual((entry.total, entry.progress, entry.status), (12, 12, "completed"))
                    self.assertFalse(entry.events.exists())

    def test_missing_tv_season_total_is_not_filled_from_the_whole_series(self):
        media = self.make_media("unknown-season", tv=True)
        parent = TrackingEntry.objects.create(user=self.user, media=media, progress=3)
        TrackingEntry.objects.create(user=self.user, media=media, parent_entry=parent, season_number=1, progress=3)
        sync_entry_total(parent)
        self.assertIsNone(parent.total)
        self.refresh("manual", parent, {"number_of_episodes": 24})
        parent.refresh_from_db()
        self.assertEqual((parent.total, parent.progress), (None, 3))

    def test_unattached_tv_record_can_still_follow_provider_total(self):
        media = self.make_media("unattached", tv=True)
        entry = TrackingEntry.objects.create(user=self.user, media=media, total=12, progress=3)
        self.refresh("detail", entry, {"number_of_episodes": 24})
        entry.refresh_from_db()
        self.assertEqual((entry.total, entry.progress), (24, 3))

    def test_reading_a_work_leaves_a_missing_total_to_its_records(self):
        media = self.make_media("lazy-total")
        entry = TrackingEntry.objects.create(user=self.user, media=media, progress=3)
        self.client.force_login(self.user)
        with patch("apps.media.metadata.needs_detail_enrichment", return_value=False):
            # The work's response carries no totals, so it has nothing new for the screen to fetch again.
            self.assertFalse(self.client.get(f"/api/media/items/{media.id}").json()["refreshed"])
            entry.refresh_from_db()
            self.assertIsNone(entry.total)
            records = self.client.get(f"/api/media/items/{media.id}/trackings").json()
        self.assertEqual(records[0]["progress"]["total"], 12)

    def test_filling_missing_total_preserves_a_newer_user_edit(self):
        media = self.make_media("edited")
        stale = TrackingEntry.objects.create(user=self.user, media=media, progress=2)
        TrackingEntry.objects.filter(pk=stale.pk).update(total=9, progress=6)
        sync_entry_total(stale)
        self.assertEqual((stale.total, stale.progress), (9, 6))
        stale.refresh_from_db()
        self.assertEqual((stale.total, stale.progress), (9, 6))
        self.assertFalse(stale.events.exists())

    def test_failure_after_detail_save_rolls_back_details_and_totals_before_retry(self):
        media = self.make_media("rollback")
        entry = TrackingEntry.objects.create(user=self.user, media=media, total=12, progress=5)
        with patch("apps.providers.search.fetch_provider_detail", return_value={"episodes": 24}), patch(
            "apps.media.tracking_totals.record_change_events", side_effect=RuntimeError("event write failed"),
        ), self.assertLogs("apps.media.metadata", level="ERROR"):
            metadata.refresh_due_media_details(limit=5)
        media.refresh_from_db()
        entry.refresh_from_db()
        self.assertEqual(media.metadata["raw"]["episodes"], 12)
        self.assertNotIn("detail_refreshed_at", media.metadata)
        self.assertEqual(media.metadata["detail_refresh_failures"], 1)
        self.assertGreater(media.detail_refresh_due_at, timezone.now())
        self.assertEqual((entry.total, entry.progress), (12, 5))
        self.assertFalse(entry.events.exists())
        self.assertEqual(metadata.refresh_due_media_details(limit=5), 0)

    def test_a_failure_recorded_during_a_manual_refresh_does_not_block_it(self):
        media = self.make_media("failure-first")
        entry = TrackingEntry.objects.create(user=self.user, media=media, total=12)

        def fail_meanwhile(*args, **kwargs):
            metadata.mark_detail_refresh_failed(media.pk, media.updated_at)
            return {"episodes": 24, "title": {"native": None}}

        with patch("apps.providers.search.fetch_provider_detail", side_effect=fail_meanwhile), patch(
            "apps.media.api_routes.items.fetch_structure", return_value={"groups": []},
        ):
            refreshed = refresh_item(self.user, entry.media_id)
        self.assertEqual(refreshed.total, 24)
        media.refresh_from_db()
        self.assertNotIn("detail_refresh_failed_at", media.metadata)

    def test_unexpected_fetch_failure_does_not_mark_a_concurrently_saved_media(self):
        media = self.make_media("concurrent-failure")
        TrackingEntry.objects.create(user=self.user, media=media)

        def save_then_fail(*args, **kwargs):
            current = MediaItem.objects.get(pk=media.pk)
            metadata.update_media_from_detail(current, {"episodes": 24, "title": {"native": None}})
            raise RuntimeError("late failure")

        with patch("apps.providers.search.fetch_provider_detail", side_effect=save_then_fail), self.assertLogs(
            "apps.media.metadata", level="ERROR",
        ):
            metadata.refresh_due_media_details(limit=5)
        media.refresh_from_db()
        self.assertEqual(media.metadata["raw"]["episodes"], 24)
        self.assertNotIn("detail_refresh_failed_at", media.metadata)


class DueDetailRefreshTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="due-refresh")
        for key in ["anilist", "tmdb"]:
            ProviderConfig.objects.update_or_create(provider_key=key, defaults={
                "display_name": key, "enabled": True, "capabilities": ["search", "details"],
            })

    def media(self, provider_id, *, provider="anilist", status=TrackingEntry.Status.PLANNED, refreshed_hours_ago=None):
        stored = {"raw": {"status": "RELEASING"}}
        if refreshed_hours_ago is not None:
            stored["detail_refreshed_at"] = (timezone.now() - timedelta(hours=refreshed_hours_ago)).isoformat()
        media = MediaItem.objects.create(
            media_type="anime", title=f"Due {provider_id}", primary_provider=provider,
            primary_provider_id=provider_id, metadata=stored,
        )
        if status:
            TrackingEntry.objects.create(user=self.user, media=media, status=status)
        return media

    @patch("apps.media.metadata.enrich_media_for_detail")
    def test_refreshes_due_library_works_most_overdue_first(self, enrich):
        never = self.media("1")
        stale = self.media("2", refreshed_hours_ago=48)
        self.media("3", refreshed_hours_ago=1)
        self.media("4", status=TrackingEntry.Status.DROPPED)
        self.media("5", status=None)
        ProviderConfig.objects.filter(provider_key="tmdb").update(enabled=False)
        self.media("6", provider="tmdb")

        self.assertEqual(metadata.refresh_due_media_details(limit=5), 2)
        self.assertEqual([call.args[0].pk for call in enrich.call_args_list], [never.pk, stale.pk])
        enrich.reset_mock()
        self.assertEqual(metadata.refresh_due_media_details(limit=1), 1)
        self.assertEqual(enrich.call_args.args[0].pk, never.pk)

    @patch("apps.media.metadata.provider_search.fetch_provider_detail", return_value={"status": "RELEASING", "title": {"native": None}})
    def test_fetches_fresh_details_even_when_the_stored_due_time_is_outdated(self, fetch):
        media = self.media("1", refreshed_hours_ago=1)
        # A due time computed earlier (e.g. while a grace period applied) that a fresh check would not give.
        MediaItem._base_manager.filter(pk=media.pk).update(detail_refresh_due_at=timezone.now() - timedelta(hours=1))

        self.assertEqual(metadata.refresh_due_media_details(limit=5), 1)
        fetch.assert_called_once_with("anilist", "1", "anime", force=True)
        media.refresh_from_db()
        self.assertGreater(media.detail_refresh_due_at, timezone.now() + timedelta(hours=23))
        self.assertEqual(metadata.refresh_due_media_details(limit=5), 0)

    @patch("apps.media.metadata.provider_search.fetch_provider_detail")
    def test_repeated_failures_back_off_until_a_fetch_succeeds(self, fetch):
        media = self.media("1")
        fetch.return_value = {}
        for failures in (1, 2):
            MediaItem._base_manager.filter(pk=media.pk).update(detail_refresh_due_at=timezone.now())
            metadata.refresh_due_media_details(limit=5)
            media.refresh_from_db()
            self.assertEqual(media.metadata["detail_refresh_failures"], failures)
        failed_at = datetime.fromisoformat(media.metadata["detail_refresh_failed_at"])
        self.assertEqual(media.detail_refresh_due_at, failed_at + timedelta(minutes=10))
        fetch.return_value = {"status": "RELEASING", "title": {"native": None}}
        MediaItem._base_manager.filter(pk=media.pk).update(detail_refresh_due_at=timezone.now())
        metadata.refresh_due_media_details(limit=5)
        media.refresh_from_db()
        self.assertNotIn("detail_refresh_failures", media.metadata)

    def test_a_refresh_saved_during_the_fetch_wins_over_a_late_result_or_failure(self):
        for late in ({"status": "FINISHED"}, {}):
            with self.subTest(late=late):
                media = self.media(f"saved-{bool(late)}")

                def refresh_meanwhile(*args, **kwargs):
                    metadata.update_media_from_detail(MediaItem.objects.get(pk=media.pk), {"status": "HIATUS", "title": {"native": None}})
                    return late

                with patch("apps.media.metadata.provider_search.fetch_provider_detail", side_effect=refresh_meanwhile):
                    metadata.refresh_due_media_details(limit=1)
                media.refresh_from_db()
                self.assertEqual(media.metadata["raw"]["status"], "HIATUS")
                self.assertNotIn("detail_refresh_failed_at", media.metadata)


@skipUnlessDBFeature("has_select_for_update")
class MetadataRefreshConcurrencyTests(TransactionTestCase):
    def test_progress_edit_waits_for_refresh_without_deadlocking(self):
        user = get_user_model().objects.create_user(username="refresh-concurrency")
        media = MediaItem.objects.create(
            media_type="anime", title="Concurrent refresh", primary_provider="anilist",
            primary_provider_id="1", metadata={"raw": {"episodes": 12}},
        )
        entry = TrackingEntry.objects.create(user=user, media=media, total=12, progress=2, status="in_progress")
        media_locked = Event()
        api_started = Event()
        api_pid = []
        reconcile = metadata.reconcile_entry_totals

        def reconcile_while_edit_waits(*args):
            media_locked.set()
            self.assertTrue(api_started.wait(timeout=5))
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                with connection.cursor() as cursor:
                    cursor.execute("SELECT cardinality(pg_blocking_pids(%s))", [api_pid[0]])
                    if cursor.fetchone()[0]:
                        break
                time.sleep(0.01)
            else:
                self.fail("Progress edit did not wait for the media lock")
            return reconcile(*args)

        def refresh():
            close_old_connections()
            try:
                with connection.cursor() as cursor:
                    cursor.execute("SET lock_timeout = '5s'")
                metadata.enrich_media_for_detail(MediaItem.objects.get(pk=media.pk))
            finally:
                close_old_connections()

        def edit():
            close_old_connections()
            try:
                self.assertTrue(media_locked.wait(timeout=5))
                with connection.cursor() as cursor:
                    cursor.execute("SET lock_timeout = '5s'")
                    cursor.execute("SELECT pg_backend_pid()")
                    api_pid.append(cursor.fetchone()[0])
                api_started.set()
                adjust_library_progress(user, entry.pk, ProgressAdjustmentIn(delta=1))
            finally:
                close_old_connections()

        with patch("apps.providers.search.fetch_provider_detail", return_value={"episodes": 24}), patch(
            "apps.media.metadata.reconcile_entry_totals", side_effect=reconcile_while_edit_waits,
        ), ThreadPoolExecutor(max_workers=2) as pool:
            refreshing = pool.submit(refresh)
            editing = pool.submit(edit)
            refreshing.result(timeout=15)
            editing.result(timeout=15)
        entry.refresh_from_db()
        self.assertEqual((entry.total, entry.progress), (24, 3))
