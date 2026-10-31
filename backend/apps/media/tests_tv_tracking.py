"""Exercise series records through the API: the season records under them and the episode watches under those."""

from datetime import date, timedelta
from unittest.mock import patch

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase
from django.utils import timezone
from plot.test_client import CatalogClient as Client

from apps.core.data_transfer import export_user_data, import_user_data
from apps.core.models import get_user_preferences
from apps.providers.models import ProviderConfig
from apps.providers.types import ProviderSearchError

from .episode_watches import fill_completed_episode_watches
from .activity import user_events
from .models import MediaItem, MediaStructureSnapshot, TrackingEntry, TrackingEvent
from .structures import store_structure_snapshot, structure_revision
from .test_support import OLD_TV_CASES, MediaApiTestCase, kept_values, stored_details
from .tracking_rows import create_tracking_entry
from .tracking_schemas import TrackingEntryCreateIn
from .tracking_totals import reconcile_entry_totals
from .tv_records import create_first_season, create_season_entry
from .tracking_contract import representative_seasons


def season(number, item_count, released="2020-01-01", **fields):
    """One season group as a provider structure lists it."""
    released_at = {"value": released, "precision": "day", "basis": "reported"} if released else None
    return {"id": str(number), "number": number, "title": f"시즌 {number}", "item_count": item_count, "poster_url": "", "released_at": released_at, **fields}


class TvApiTestCase(MediaApiTestCase):
    def make_tv(self, provider_id, title="A Series"):
        return MediaItem.objects.create(media_type="tv", title=title, primary_provider="tmdb", primary_provider_id=provider_id)

    def make_season(self, parent, number=1, **fields):
        return TrackingEntry.objects.create(
            user=self.user, media=parent.media, parent_entry=parent, season_number=number, season_title=f"시즌 {number}", **fields,
        )


@patch("apps.media.structures.fetch_provider_structure")
class SeasonRecordApiTests(TvApiTestCase):
    def start_season_two(self, fetch_structure):
        tv = self.make_tv("77")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress", progress=3, total=18)
        fetch_structure.return_value = {
            "kind": "episodes", "provider": "tmdb", "selected_group": "2",
            "groups": [season(2, 8, released="2025-01-01", poster_url="https://example.com/season-2.jpg")],
            "items": [], "related": [],
        }
        created = self.post_json(f"/api/media/trackings/{parent.id}/seasons/2", {"status": "in_progress", "progress": {"value": 3}})
        self.assertEqual(created.status_code, 200)
        return parent, created

    def replay(self, season_record):
        replayed = self.post_json(f"/api/media/trackings/{season_record['id']}/playthroughs", {"status": "completed", "progress": {"value": 1}})
        self.assertEqual(replayed.status_code, 200)
        return replayed

    def test_recording_a_season_goes_under_the_series_record(self, fetch_structure):
        parent, created = self.start_season_two(fetch_structure)
        record = self.record(created)
        self.assertEqual(record["scope"]["season_number"], 2)
        self.assertEqual(record["scope"]["season"]["title"], "시즌 2")
        self.assertEqual(record["progress"]["total"], 8)
        self.assertEqual(record["scope"]["playthrough"], 1)
        self.assertEqual(record["scope"]["parent_id"], parent.id)
        # The change carries every record of the work and their library summaries.
        self.assertEqual({row["id"] for row in created.json()["trackings"]}, {parent.id, record["id"]})
        self.assertEqual({row["id"] for row in created.json()["library"]}, {parent.id, record["id"]})

    def test_every_response_names_the_season_changed_last(self, fetch_structure):
        tv = self.make_tv("77")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress", total=16)
        season_one = self.make_season(parent, 1, status="completed", progress=8, total=8)
        # Season 2 comes later, so it has the later playthrough order; season 1 is changed after it.
        self.make_season(parent, 2, status="in_progress", progress=1, total=8)

        changed = self.patch_entry({"score": 8}, season_one)

        self.assertEqual(changed.status_code, 200)
        series_rows = (
            self.record(changed, parent.id),
            self.summary(changed, parent.id),
            next(row for row in self.client.get(f"/api/media/items/{parent.media_id}/trackings").json() if row["id"] == parent.id),
        )
        for row in series_rows:
            self.assertEqual(row["scope"]["summary"]["entry_id"], season_one.id)

    def test_a_season_the_user_adds_is_their_activity_and_the_series_following_it_is_not(self, fetch_structure):
        tv = self.make_tv("added-season-tv")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned")
        fetch_structure.return_value = {"kind": "episodes", "provider": "tmdb", "groups": [season(2, 8, released="2025-01-01")]}
        created = self.post_json(f"/api/media/trackings/{parent.id}/seasons/2", {"status": "in_progress", "progress": {"value": 3}})
        self.assertEqual(created.status_code, 200)

        # Each carries what the user did; who made the change is the origin alone.
        events = TrackingEvent.objects.filter(entry__media=tv)
        self.assertEqual(set(events.values_list("entry__kind", "origin")), {("tv_season", "user"), ("tv_series", "season")})
        self.assertEqual(set(events.values_list("payload__source", flat=True)), {"season_tracking_created"})
        self.assertEqual(
            list(user_events(self.user).filter(entry__media=tv).values_list("entry_id", "kind")),
            [(self.record(created)["id"], "created")],
        )

    def test_watching_a_season_again_counts_only_that_seasons_playthroughs(self, fetch_structure):
        parent, created = self.start_season_two(fetch_structure)
        season_one = self.make_season(parent, 1, status="completed", progress=8, total=8)

        repeat = self.record(self.replay(self.record(created)))
        self.assertEqual((repeat["scope"]["season_number"], repeat["scope"]["playthrough"]), (2, 2))
        self.assertEqual(repeat["progress"]["value"], 8)
        self.assertEqual(repeat["scope"]["parent_id"], parent.id)
        season_one.refresh_from_db()
        self.assertEqual(season_one.playthrough, 1)

        parent.refresh_from_db()
        self.assertEqual(parent.playthrough, 1)
        self.assertEqual(TrackingEntry.objects.filter(user=self.user, media=parent.media, season_number__isnull=True).count(), 1)
        # Season 2 is the only released season the provider lists, so completing it again completes the series; its
        # progress is still each season's furthest playthrough, season 1's eight and season 2's eight.
        self.assertEqual((parent.status, float(parent.progress)), ("completed", 16))

    def test_deleting_a_season_keeps_the_series_and_its_other_seasons(self, fetch_structure):
        parent, created = self.start_season_two(fetch_structure)
        season_one = self.make_season(parent, 1, status="completed", progress=8, total=8)

        deleted = self.client.delete(f"/api/media/trackings/{self.record(created)['id']}", HTTP_X_CSRFTOKEN=self.csrf)

        self.assertEqual(deleted.status_code, 200)
        self.assertEqual({row["id"] for row in deleted.json()["trackings"]}, {parent.id, season_one.id})
        parent.refresh_from_db()
        self.assertEqual(float(parent.progress), 8)

    def test_a_series_keeping_its_own_progress_keeps_it_through_edits_and_specials(self, fetch_structure):
        tv = self.make_tv("own-progress-tv", "Own Progress TV")
        series = TrackingEntry.objects.create(
            user=self.user, media=tv, status="in_progress", progress=3, total=10,
            series_progress=TrackingEntry.SeriesProgress.OWN,
        )
        fetch_structure.return_value = {"groups": [season(0, 2, title="스페셜"), season(1, 8)]}

        for request, progress in (
            (lambda: self.patch_entry({"score": 8, "notes": "메모"}, series), 3),
            (lambda: self.post_json(f"/api/media/trackings/{series.id}/progress", {"delta": 1}), 4),
            (lambda: self.patch_entry({"progress": {"value": 7}}, series), 7),
        ):
            self.assertEqual(request().status_code, 200)
            series.refresh_from_db()
            self.assertEqual(float(series.progress), progress)
        self.assertFalse(series.season_entries.exists())

        # A special watched and its record deleted again leave the series as it was.
        watched = self.post_json(
            f"/api/media/trackings/{series.id}/seasons/0/episode-watches",
            {"episode_number": 1, "watched_at": "2026-07-12T20:00:00+09:00"},
        )
        self.assertEqual(watched.status_code, 200)
        series.refresh_from_db()
        self.assertEqual((float(series.progress), series.series_progress), (7, "own"))
        self.client.delete(f"/api/media/trackings/{watched.json()['entry_id']}", HTTP_X_CSRFTOKEN=self.csrf)
        series.refresh_from_db()
        self.assertEqual((float(series.progress), series.series_progress), (7, "own"))

        # Its first regular season makes it count its seasons from then on.
        self.post_json(
            f"/api/media/trackings/{series.id}/seasons/1/episode-watches",
            {"episode_number": 2, "watched_at": "2026-07-13T20:00:00+09:00"},
        )
        series.refresh_from_db()
        self.assertEqual((float(series.progress), series.series_progress), (2, "seasons"))

    def test_a_series_record_cannot_be_replayed_without_choosing_a_season(self, _fetch_structure):
        tv = MediaItem.objects.create(media_type="tv", title="Season Required TV")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned")

        response = self.post_json(f"/api/media/trackings/{parent.id}/playthroughs", {"status": "completed"})

        self.assertEqual(response.status_code, 400)
        self.assertEqual(TrackingEntry.objects.filter(user=self.user, media=tv, season_number__isnull=True).count(), 1)

    def test_a_series_counting_its_seasons_keeps_counting_after_its_last_one_is_deleted(self, fetch_structure):
        tv = self.make_tv("last-season-tv", "Last Season TV")
        series = TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress", progress=3, total=8)
        fetch_structure.return_value = {"groups": [season(1, 8)]}
        only = self.make_season(series, 1, status="in_progress", progress=3, total=8)

        response = self.client.delete(f"/api/media/trackings/{only.id}", HTTP_X_CSRFTOKEN=self.csrf)

        self.assertEqual(response.status_code, 200)
        series.refresh_from_db()
        self.assertEqual((float(series.progress), series.series_progress), (0, "seasons"))
        # A backup keeps where its progress comes from, though it has no season to show it.
        between_user = get_user_model().objects.create_user(username="no-season-restore")
        import_user_data(
            between_user, export_user_data(self.user), validate_home_sections=lambda value: value,
            validate_avatar=lambda value: value,
        )
        between = TrackingEntry.objects.get(user=between_user, kind=TrackingEntry.Kind.TV_SERIES, media=tv)
        self.assertEqual((float(between.progress), between.series_progress), (0, "seasons"))
        # The quick control starts season 1 again rather than counting on the series itself.
        self.assertEqual(self.post_json(f"/api/media/trackings/{series.id}/progress", {"delta": 1}).status_code, 200)
        series.refresh_from_db()
        restarted = TrackingEntry.objects.get(parent_entry=series, season_number=1)
        self.assertEqual((float(series.progress), float(restarted.progress)), (1, 1))

        # A backup of it restores the same way.
        restored_user = get_user_model().objects.create_user(username="last-season-restore")
        import_user_data(
            restored_user, export_user_data(self.user), validate_home_sections=lambda value: value,
            validate_avatar=lambda value: value,
        )
        restored = TrackingEntry.objects.get(user=restored_user, kind=TrackingEntry.Kind.TV_SERIES, media=tv)
        self.assertEqual((float(restored.progress), restored.series_progress), (1, "seasons"))

    def test_deleting_the_series_deletes_its_seasons(self, _fetch_structure):
        tv = MediaItem.objects.create(media_type="tv", title="Delete Series TV")
        parent = TrackingEntry.objects.create(user=self.user, media=tv)
        seasons = [self.make_season(parent, 1), self.make_season(parent, 1, playthrough=2), self.make_season(parent, 2)]

        response = self.client.delete(f"/api/media/trackings/{parent.id}", HTTP_X_CSRFTOKEN=self.csrf)

        self.assertEqual(response.status_code, 200)
        self.assertFalse(TrackingEntry.objects.filter(id__in=[parent.id, *(season.id for season in seasons)]).exists())

    def test_a_season_keeps_its_own_last_score_apart_from_the_series(self, _fetch_structure):
        tv = MediaItem.objects.create(media_type="tv", title="Season Score TV")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, score=9)
        self.make_season(parent, 1, score=7)
        self.make_season(parent, 1, playthrough=2)

        records = self.client.get(f"/api/media/items/{tv.id}/trackings").json()

        self.assertEqual(
            sorted((record["scope"]["season_number"] or 0, record["scope"]["playthrough"], record["last_score"]) for record in records),
            [(0, 1, 9.0), (1, 1, 7.0), (1, 2, 7.0)],
        )

    def test_notes_and_score_do_not_load_the_provider_structure(self, fetch_structure):
        self.media.media_type = "tv"
        self.media.save(update_fields=["media_type"])
        response = self.patch_entry({
            "notes": "메모", "score": 8,
            "status": self.entry.status, "progress": {"value": float(self.entry.progress)},
        })
        self.assertEqual(response.status_code, 200)
        self.entry.refresh_from_db()
        self.assertEqual((self.entry.notes, self.entry.score), ("메모", 8))
        fetch_structure.assert_not_called()


@patch("apps.media.structures.fetch_provider_structure")
class SeriesAdditionApiTests(TvApiTestCase):
    def add_synced_tv(self, fetch_structure):
        ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={
                "display_name": "TMDB", "enabled": True, "media_types": ["movie", "tv"],
                "capabilities": ["search", "details"],
            },
        )
        fetch_structure.return_value = {
            "kind": "episodes", "provider": "tmdb", "selected_group": "1",
            "groups": [season(1, 8, released=None), season(2, 10, released=None)],
            "items": [], "related": [],
        }
        response = self.add_entry({
            "provider_key": "tmdb", "provider_id": "501", "media_type": "tv", "title": "Synced TV",
            "status": "in_progress", "progress": {"value": 3},
        })
        self.assertEqual(response.status_code, 200)
        fetch_structure.reset_mock(return_value=True)
        return response

    def test_adding_a_series_records_only_its_first_season(self, fetch_structure):
        response = self.add_synced_tv(fetch_structure)
        parent = TrackingEntry.objects.get(id=response.json()["entry_id"])
        self.assertEqual(response.json()["item"]["id"], parent.media_id)
        first = TrackingEntry.objects.get(user=self.user, media=parent.media, season_number=1)
        self.assertEqual((first.status, float(first.progress), first.total), ("in_progress", 3, 8))
        initial_watches = list(first.episode_watches.order_by("episode_number"))
        self.assertEqual([watch.episode_number for watch in initial_watches], [1, 2, 3])
        self.assertTrue(all(watch.watched_at_unknown for watch in initial_watches))
        self.assertFalse(TrackingEntry.objects.filter(user=self.user, media=parent.media, season_number=2).exists())
        # The series keeps its own values; season 1 counts its progress.
        self.assertEqual((parent.status, float(parent.progress)), ("in_progress", 3))

    def test_a_series_already_in_the_library_is_not_added_again(self, fetch_structure):
        self.add_synced_tv(fetch_structure)
        media = MediaItem.objects.get(primary_provider="tmdb", primary_provider_id="501")

        response = self.add_entry({"provider_key": "tmdb", "provider_id": "501", "media_type": "tv", "title": media.title})

        self.assertEqual(response.status_code, 409)
        self.assertEqual(TrackingEntry.objects.filter(user=self.user, media=media, season_number__isnull=True).count(), 1)

    def test_adding_again_keeps_the_current_structure_and_season_snapshots(self, fetch_structure):
        self.add_synced_tv(fetch_structure)
        media = MediaItem.objects.get(primary_provider="tmdb", primary_provider_id="501")
        TrackingEntry.objects.filter(user=self.user, media=media).delete()
        media.metadata = {**media.metadata, "detail_refreshed_at": "new-revision"}
        media.save()
        latest = {"groups": [{"id": "1", "number": 1, "item_count": 15}]}
        MediaStructureSnapshot.objects.update_or_create(
            media=media, group_key="", defaults={"payload": latest, "revision": structure_revision(media)},
        )
        MediaStructureSnapshot.objects.create(media=media, group_key="2", payload={"items": []}, revision=structure_revision(media))

        response = self.add_entry({"provider_key": "tmdb", "provider_id": "501", "media_type": "tv", "title": media.title})

        self.assertEqual(response.status_code, 200)
        fetch_structure.assert_not_called()
        self.assertEqual(MediaStructureSnapshot.objects.get(media=media, group_key="").payload, latest)
        self.assertTrue(MediaStructureSnapshot.objects.filter(media=media, group_key="2").exists())
        self.assertEqual(TrackingEntry.objects.filter(media=media, season_number=1).latest("id").total, 15)

    def test_adding_without_the_current_seasons_starts_no_season(self, fetch_structure):
        self.add_synced_tv(fetch_structure)
        media = MediaItem.objects.get(primary_provider="tmdb", primary_provider_id="501")
        TrackingEntry.objects.filter(user=self.user, media=media).delete()
        # The stored seasons belong to an older revision of the work, and reading them again fails.
        MediaStructureSnapshot.objects.filter(media=media, group_key="").update(revision="older")
        fetch_structure.side_effect = ProviderSearchError("unavailable")

        response = self.add_entry({"provider_key": "tmdb", "provider_id": "501", "media_type": "tv", "title": media.title})

        self.assertEqual(response.status_code, 200)
        self.assertTrue(TrackingEntry.objects.filter(user=self.user, media=media, season_number__isnull=True).exists())
        self.assertFalse(TrackingEntry.objects.filter(user=self.user, media=media, season_number__isnull=False).exists())

    def test_adding_is_refused_when_the_work_changes_while_its_seasons_are_read(self, fetch_structure):
        self.add_synced_tv(fetch_structure)
        media = MediaItem.objects.get(primary_provider="tmdb", primary_provider_id="501")
        media.metadata = {**media.metadata, "detail_refreshed_at": "before"}
        media.save()
        TrackingEntry.objects.filter(user=self.user, media=media).delete()

        def collect(*args, **kwargs):
            self.assertEqual(kwargs["cache_revision"], structure_revision(media))
            concurrent = MediaItem.objects.get(pk=media.pk)
            concurrent.metadata = {**media.metadata, "detail_refreshed_at": "after"}
            concurrent.save(update_fields=["metadata"])
            return {"groups": []}

        fetch_structure.side_effect = collect
        response = self.add_entry({"provider_key": "tmdb", "provider_id": "501", "media_type": "tv", "title": media.title})
        self.assertEqual(response.status_code, 409)
        self.assertFalse(TrackingEntry.objects.filter(media=media).exists())


@patch("apps.media.structures.fetch_provider_structure")
class SeriesStatusApiTests(TvApiTestCase):
    def three_seasons(self, fetch_structure, status="planned", **fields):
        """A series of two released seasons and one to come, with season 1 watched."""
        tv = self.make_tv("status-tv", "Status TV")
        fields.setdefault("progress", 26 if status == "completed" else 8)
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status=status, total=26, **fields)
        season_one = self.make_season(parent, status="completed", progress=8, total=8)
        # Its episodes as completing it in the app records them.
        fill_completed_episode_watches(season_one)
        fetch_structure.return_value = {
            "groups": [
                season(0, 2, title="스페셜"), season(1, 8), season(2, 8, released="2021-01-01"),
                season(3, 10, released="2999-01-01"),
            ],
        }
        return parent, season_one

    def watch(self, parent, season_number, episode_number):
        response = self.post_json(
            f"/api/media/trackings/{parent.id}/seasons/{season_number}/episode-watches",
            {"episode_number": episode_number, "watched_at": "2026-07-12T20:00:00+09:00"},
        )
        self.assertEqual(response.status_code, 200, response.content)
        parent.refresh_from_db()
        return response

    def test_a_status_set_on_the_series_stays_there(self, fetch_structure):
        parent, season_one = self.three_seasons(fetch_structure)
        for status in ("in_progress", "paused", "completed"):
            with self.subTest(status=status):
                self.assertEqual(self.patch_entry({"status": status}, parent).status_code, 200)
                parent.refresh_from_db()
                season_one.refresh_from_db()
                self.assertEqual((parent.status, season_one.status), (status, "completed"))
        self.assertFalse(TrackingEntry.objects.filter(user=self.user, media=parent.media, season_number=2).exists())

    def test_watching_a_regular_season_makes_the_series_watching(self, fetch_structure):
        for status in ("planned", "paused", "completed"):
            with self.subTest(status=status):
                MediaItem.objects.filter(primary_provider_id="status-tv").delete()
                parent, _season_one = self.three_seasons(fetch_structure, status)

                self.watch(parent, 2, 1)

                self.assertEqual((parent.status, parent.playthrough, float(parent.progress)), ("in_progress", 1, 9))
                season_two = TrackingEntry.objects.get(user=self.user, media=parent.media, season_number=2)
                self.assertEqual(parent.started_on, season_two.started_on)
                # Season 2 is a season of this series, not another record of the work.
                self.assertFalse(parent.events.filter(kind="created").exists())
                self.assertEqual(TrackingEntry.objects.filter(user=self.user, media=parent.media, season_number__isnull=True).count(), 1)

    def test_an_episode_watched_again_resumes_the_series_while_its_season_is_watched(self, fetch_structure):
        parent, season_one = self.three_seasons(fetch_structure, "paused")
        self.make_season(parent, 2, status="in_progress", progress=3, total=8)
        self.watch(parent, 2, 1)
        self.assertEqual(parent.status, "in_progress")

        # A finished season watched again leaves the finished series as it was.
        TrackingEntry.objects.filter(pk=parent.pk).update(status="completed", progress=26)
        self.watch(parent, 1, 3)
        season_one.refresh_from_db()
        self.assertEqual((parent.status, season_one.status), ("completed", "completed"))

    def test_a_dropped_series_stays_dropped_while_its_seasons_are_watched(self, fetch_structure):
        parent, _season_one = self.three_seasons(fetch_structure, "dropped")
        self.watch(parent, 2, 1)
        self.assertEqual(parent.status, "dropped")

        # Finishing the last released season leaves it dropped too.
        self.watch(parent, 2, 8)
        self.assertEqual(TrackingEntry.objects.get(media=parent.media, season_number=2).status, "completed")
        self.assertEqual((parent.status, float(parent.progress)), ("dropped", 16))

    def test_completing_the_last_released_season_completes_the_series(self, fetch_structure):
        parent, _season_one = self.three_seasons(fetch_structure, "in_progress", started_on=date(2026, 7, 1))
        self.make_season(parent, 2, status="in_progress", progress=7, total=8)

        self.watch(parent, 2, 8)

        # Finished with season 3 still to come, so short of the whole.
        self.assertEqual((parent.status, float(parent.progress), parent.finished_on), ("completed", 16, date(2026, 7, 12)))

    def test_seasons_stored_for_older_details_complete_nothing(self, fetch_structure):
        parent, _season_one = self.three_seasons(fetch_structure, "in_progress")
        self.make_season(parent, 2, status="in_progress", progress=7, total=8)
        # The stored seasons belong to details since refreshed, and reading them again fails.
        store_structure_snapshot(parent.media, fetch_structure.return_value)
        MediaStructureSnapshot.objects.filter(media=parent.media, group_key="").update(revision="older")
        fetch_structure.side_effect = ProviderSearchError("unavailable")

        self.watch(parent, 2, 8)

        self.assertEqual(TrackingEntry.objects.get(media=parent.media, season_number=2).status, "completed")
        self.assertEqual(parent.status, "in_progress")

    def test_a_special_moves_nothing_on_the_series(self, fetch_structure):
        parent, _season_one = self.three_seasons(fetch_structure, "completed", score=9)

        response = self.watch(parent, 0, 1)

        # Season 1's eight episodes; the special counts toward none of the series' progress.
        self.assertEqual((parent.status, float(parent.progress), parent.score), ("completed", 8, 9))
        self.assertEqual(TrackingEntry.objects.filter(user=self.user, media=parent.media, season_number__isnull=True).count(), 1)
        self.assertEqual(self.record(response, parent.id)["status"], "completed")

    def test_the_series_control_skips_specials_and_starts_the_next_season(self, fetch_structure):
        parent, _season_one = self.three_seasons(fetch_structure, "in_progress")
        specials = self.make_season(parent, 0, status="in_progress", progress=1, total=2)

        response = self.post_json(f"/api/media/trackings/{parent.id}/progress", {"delta": 1})

        self.assertEqual(response.status_code, 200)
        season_two = TrackingEntry.objects.get(user=self.user, media=parent.media, season_number=2)
        self.assertEqual((season_two.parent_entry_id, season_two.status, float(season_two.progress)), (parent.id, "in_progress", 1))
        specials.refresh_from_db()
        self.assertEqual(float(specials.progress), 1)
        parent.refresh_from_db()
        self.assertEqual(float(parent.progress), 9)

    def test_completing_a_series_can_complete_every_released_season(self, fetch_structure):
        tv = self.make_tv("503", "Completed TV")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress")
        preferences = get_user_preferences(self.user)
        preferences.complete_all_tv_seasons = True
        preferences.save(update_fields=["complete_all_tv_seasons"])
        fetch_structure.return_value = {
            "groups": [season(1, 8), season(2, 10, released="2021-01-01"), season(3, 12, released="2999-01-01"), season(4, 0, released=None)],
        }

        completed = self.patch_entry({"status": "completed"}, parent)

        self.assertEqual(completed.status_code, 200)
        self.assertEqual(completed.json()["synced_season_count"], 2)
        released = TrackingEntry.objects.filter(user=self.user, media=tv, season_number__in=[1, 2])
        self.assertEqual(released.count(), 2)
        self.assertTrue(all(entry.status == "completed" for entry in released))
        self.assertTrue(all(entry.progress == entry.total for entry in released))
        self.assertFalse(TrackingEntry.objects.filter(user=self.user, media=tv, season_number__in=[3, 4]).exists())

    def test_season_progress_dates_its_watches_and_moves_the_series(self, fetch_structure):
        fetch_structure.return_value = {"groups": [season(1, 2)]}
        tv = self.make_tv("automatic-episode-tv", "Automatic Episode TV")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned", total=2)
        season_one = self.make_season(parent, status="in_progress", total=2)

        self.assertEqual(self.post_json(f"/api/media/trackings/{season_one.id}/progress", {"delta": 1}).status_code, 200)
        first_watch = season_one.episode_watches.get(episode_number=1)
        self.assertFalse(first_watch.watched_at_unknown)
        self.assertIsNotNone(first_watch.watched_at)
        parent.refresh_from_db()
        self.assertEqual((parent.status, float(parent.progress)), ("in_progress", 1))

        self.assertEqual(self.patch_entry({"progress": {"value": 2}}, season_one).status_code, 200)
        season_one.refresh_from_db()
        second_watch = season_one.episode_watches.get(episode_number=2)
        self.assertFalse(second_watch.watched_at_unknown)
        self.assertIsNotNone(second_watch.watched_at)
        self.assertEqual(season_one.status, "completed")
        parent.refresh_from_db()
        self.assertEqual((parent.status, float(parent.progress)), ("completed", 2))

    def test_series_progress_steps_its_current_season_at_the_request_time(self, fetch_structure):
        fetch_structure.return_value = {"groups": [season(1, 3)]}
        tv = self.make_tv("parent-progress-tv", "Parent Progress TV")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress", total=3)
        season_one = self.make_season(parent, status="in_progress", total=3)

        requested_at = timezone.now()
        incremented = self.post_json(f"/api/media/trackings/{parent.id}/progress", {"delta": 1})
        completed_at = timezone.now()

        self.assertEqual(incremented.status_code, 200)
        self.assertEqual(incremented.json()["entry_id"], parent.id)
        self.assertEqual(self.record(incremented)["progress"]["value"], 1)
        # The series record shows the season it moved, and the library gets both summaries.
        self.assertEqual(self.record(incremented)["scope"]["summary"]["entry_id"], season_one.id)
        self.assertEqual({summary["id"] for summary in incremented.json()["library"]}, {parent.id, season_one.id})
        season_one.refresh_from_db()
        self.assertEqual(float(season_one.progress), 1)
        first_watch = season_one.episode_watches.get(episode_number=1)
        self.assertFalse(first_watch.watched_at_unknown)
        self.assertGreaterEqual(first_watch.watched_at, requested_at)
        self.assertLessEqual(first_watch.watched_at, completed_at)

        decremented = self.post_json(f"/api/media/trackings/{parent.id}/progress", {"delta": -1})
        self.assertEqual(decremented.status_code, 200)
        self.assertEqual(self.record(decremented)["progress"]["value"], 0)
        season_one.refresh_from_db()
        self.assertEqual(float(season_one.progress), 0)
        self.assertFalse(season_one.episode_watches.exists())

    def library_row(self, entry):
        return next(row for row in self.client.get("/api/media/library").json() if row["id"] == entry.id)

    def test_the_library_names_the_season_the_quick_control_moves(self, fetch_structure):
        fetch_structure.return_value = {"groups": [season(1, 10), season(2, 10)]}
        done = {"status": "completed", "progress": 10}
        cases = {
            "watching again": ({(1, 1): done, (1, 2): {"status": "in_progress", "progress": 3}, (2, 1): done}, (1, 2)),
            "the next season": ({(1, 1): done, (2, 1): {"status": "in_progress", "progress": 4}}, (2, 1)),
            "the watched one first": (
                {(1, 1): {"status": "planned"}, (2, 1): {"status": "paused", "progress": 2}}, (2, 1),
            ),
            "an older playthrough left open": (
                {(1, 1): {"status": "paused", "progress": 2}, (1, 2): done, (2, 1): done}, None,
            ),
            "a dropped season": ({(1, 1): {"status": "dropped", "progress": 2}, (2, 1): done}, None),
            "only a special open": ({(0, 1): {"status": "in_progress", "progress": 1}, (1, 1): done, (2, 1): done}, None),
        }
        for index, (name, (seasons, expected)) in enumerate(cases.items()):
            with self.subTest(name):
                tv = self.make_tv(f"quick-{index}")
                series = TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress", total=20)
                records = {
                    key: self.make_season(series, key[0], playthrough=key[1], total=10, **fields)
                    for key, fields in seasons.items()
                }
                target = self.library_row(series)["progress_target"]
                if expected is None:
                    self.assertIsNone(target)
                else:
                    record = records[expected]
                    self.assertEqual(target, {
                        "entry_id": record.id,
                        "season_number": expected[0],
                        "playthrough": expected[1],
                        "progress": {"value": float(record.progress), "total": 10, "unit": "episode"},
                    })

                before = {record.id: record.progress for record in records.values()}
                self.assertEqual(self.post_json(f"/api/media/trackings/{series.id}/progress", {"delta": 1}).status_code, 200)
                moved = [
                    record.id for record in TrackingEntry.objects.filter(id__in=before)
                    if record.progress != before[record.id]
                ]
                self.assertEqual(moved, [] if expected is None else [records[expected].id])

    def test_the_quick_control_lowers_only_the_season_it_shows(self, fetch_structure):
        fetch_structure.return_value = {"groups": [season(1, 10), season(2, 10)]}
        series = TrackingEntry.objects.create(user=self.user, media=self.make_tv("lower-shown"), status="in_progress", total=20)
        shown = self.make_season(series, status="in_progress", total=10)
        paused = self.make_season(series, 2, status="paused", progress=3, total=10)
        self.assertEqual(self.library_row(series)["progress_target"]["entry_id"], shown.id)

        self.assertEqual(self.post_json(f"/api/media/trackings/{series.id}/progress", {"delta": -1}).status_code, 200)
        paused.refresh_from_db()
        self.assertEqual(float(paused.progress), 3)

        # Moved by its own record, as the card does, a season moves the series like the series' control does.
        response = self.post_json(f"/api/media/trackings/{shown.id}/progress", {"delta": 1})
        self.assertEqual(response.status_code, 200)
        shown.refresh_from_db()
        self.assertEqual((float(shown.progress), shown.episode_watches.count()), (1, 1))
        self.assertEqual(self.record(response, series.id)["progress"]["value"], 4)

    def test_a_series_with_no_open_season_leaves_starting_the_next_to_the_control(self, fetch_structure):
        fetch_structure.return_value = {"groups": [season(1, 10), season(2, 10)]}
        series = TrackingEntry.objects.create(user=self.user, media=self.make_tv("next-season"), status="in_progress", total=20)
        self.make_season(series, status="completed", progress=10, total=10)

        self.assertIsNone(self.library_row(series)["progress_target"])
        self.assertEqual(self.post_json(f"/api/media/trackings/{series.id}/progress", {"delta": 1}).status_code, 200)
        target = self.library_row(series)["progress_target"]
        self.assertEqual((target["season_number"], target["progress"]["value"]), (2, 1))

    def test_a_series_that_counts_its_own_progress_has_no_season_to_move(self, fetch_structure):
        series = TrackingEntry.objects.create(
            user=self.user, media=self.make_tv("own-progress"), status="in_progress", series_progress="own",
        )
        self.make_season(series, status="in_progress")
        self.assertIsNone(self.library_row(series)["progress_target"])

    def test_a_special_is_never_the_season_a_series_shows(self, fetch_structure):
        series = TrackingEntry.objects.create(user=self.user, media=self.make_tv("special-summary"), status="in_progress")
        special = self.make_season(series, 0, status="in_progress")

        records = self.client.get(f"/api/media/items/{series.media_id}/trackings").json()
        for record in (self.library_row(series), next(record for record in records if record["id"] == series.id)):
            self.assertEqual((record["scope"]["kind"], record["scope"]["summary"]), ("work", None))

        regular = self.make_season(series, status="in_progress")
        special.progress = 1
        special.save()
        self.assertEqual(self.library_row(series)["scope"]["summary"]["entry_id"], regular.id)
        self.assertEqual(representative_seasons([series])[series.id]["id"], regular.id)


class SeriesTotalTests(TvApiTestCase):
    """A series that counts its seasons has the provider's whole episode count, whatever else came with it."""

    def make_series(self, provider_id, episodes=20, **fields):
        tv = MediaItem.objects.create(
            media_type="tv", title="A Series", primary_provider="tmdb", primary_provider_id=provider_id, metadata=stored_details(episodes),
        )
        return TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress", **fields)

    def test_a_season_added_after_the_series_was_recorded_reaches_its_total_and_progress(self):
        for stored, seasons, counted in ((10, (9, 1), 10), (10, (8, 7), 15)):
            with self.subTest(seasons=seasons):
                series = self.make_series(f"grown-{counted}", total=stored, progress=min(sum(seasons), stored))
                for number, progress in enumerate(seasons, start=1):
                    self.make_season(series, number, status="in_progress", progress=progress, total=10)

                # A total that matches no provider total the work ever had is still no choice of the user's here.
                reconcile_entry_totals(series.media, previous_total=None)

                series.refresh_from_db()
                self.assertEqual((series.total, float(series.progress)), (20, counted))
                self.assertEqual(series.events.get(kind="total_changed").origin, TrackingEvent.Origin.PROVIDER)

    def add_with_seasons_unread(self, provider_id, progress):
        media = MediaItem.objects.create(
            media_type="tv", title="Added", primary_provider="tmdb", primary_provider_id=provider_id, metadata=stored_details(20),
        )
        payload = TrackingEntryCreateIn(status="in_progress", progress=progress)
        series = create_tracking_entry(self.user, media, payload)
        create_first_season(series, payload, [])
        return series

    def test_a_series_added_with_seasons_unread_keeps_the_progress_it_was_added_with(self):
        series = self.add_with_seasons_unread("seasons-unread", 3)
        self.assertEqual(series.series_progress, "own")

        self.assertEqual(self.patch_entry({"status": "paused"}, series).status_code, 200)
        series.media.metadata = stored_details(24)
        series.media.save(update_fields=["metadata"])
        reconcile_entry_totals(series.media, previous_total=20)
        restored_user = get_user_model().objects.create_user(username="unread-restore")
        import_user_data(
            restored_user, export_user_data(self.user), validate_home_sections=lambda value: value,
            validate_avatar=lambda value: value,
        )

        series.refresh_from_db()
        restored = TrackingEntry.objects.get(user=restored_user, media=series.media)
        for record in (series, restored):
            self.assertEqual((record.series_progress, record.total, float(record.progress)), ("own", 24, 3))

    def test_a_series_added_with_nothing_watched_waits_for_its_seasons(self):
        series = self.add_with_seasons_unread("nothing-watched", 0)

        self.assertTrue(series.counts_seasons)

    def test_a_total_the_user_keeps_stays_where_no_seasons_are_counted(self):
        series = self.make_series("own-total", total=5, progress=2, series_progress="own")
        movie = MediaItem.objects.create(media_type="movie", title="Film", metadata=stored_details(20))
        film = TrackingEntry.objects.create(user=self.user, media=movie, total=5)

        reconcile_entry_totals(series.media, previous_total=None)
        reconcile_entry_totals(movie, previous_total=None)

        series.refresh_from_db()
        film.refresh_from_db()
        self.assertEqual((series.total, float(series.progress), film.total), (5, 2, 5))

    def test_a_series_starting_to_count_seasons_takes_the_providers_total(self):
        series = self.make_series("first-season", total=5, progress=2, series_progress="own")

        create_season_entry(series, {"number": 1, "item_count": 10}, TrackingEntryCreateIn(status="in_progress", progress=3), source="test")

        series.refresh_from_db()
        self.assertEqual((series.series_progress, series.total, float(series.progress)), ("seasons", 20, 3))

    def test_adding_a_series_keeps_no_total_the_screen_sent(self):
        media = MediaItem.objects.create(
            media_type="tv", title="Added", primary_provider="tmdb", primary_provider_id="added", metadata=stored_details(20),
        )

        entry = create_tracking_entry(self.user, media, TrackingEntryCreateIn(status="planned", progress=9, total=10))

        self.assertEqual((entry.total, float(entry.progress)), (20, 9))


class EpisodeWatchApiTests(TvApiTestCase):
    def three_episode_season(self):
        tv = self.make_tv("episode-tv", "Episode TV")
        self.parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned")
        self.season = self.make_season(self.parent, status="planned", total=3)

    def watch(self, episode_number, watched_at, **fields):
        return self.post_json(
            f"/api/media/trackings/{self.parent.id}/seasons/1/episode-watches",
            {"episode_number": episode_number, "watched_at": watched_at, **fields},
        )

    def history(self):
        response = self.client.get(f"/api/media/items/{self.parent.media_id}/seasons/1/episode-watches")
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_a_rewatch_keeps_both_watches_but_counts_the_episode_once(self):
        self.three_episode_season()
        self.assertEqual(self.watch(1, "2026-07-10T20:00:00+09:00", provider_episode_id="ep-1").status_code, 200)
        self.assertEqual(self.watch(1, "2026-07-11T21:00:00+09:00", provider_episode_id="ep-1").status_code, 200)

        self.season.refresh_from_db()
        self.assertEqual((float(self.season.progress), self.season.status), (1, "in_progress"))
        # The list belongs to the work and season; recording goes through the series record.
        self.assertEqual([watch["episode_number"] for watch in self.history()], [1, 1])

    def test_a_watch_that_has_not_happened_yet_is_refused(self):
        self.three_episode_season()
        response = self.watch(2, (timezone.now() + timedelta(hours=1)).isoformat())
        self.assertEqual(response.status_code, 400)

    def test_the_finale_completes_the_season_and_fills_skipped_episodes(self):
        self.three_episode_season()
        self.watch(1, "2026-07-10T20:00:00+09:00", provider_episode_id="ep-1")

        finale = self.watch(3, "2026-07-12T22:00:00+09:00", provider_episode_id="ep-3")

        self.assertEqual(finale.status_code, 200)
        self.season.refresh_from_db()
        self.assertEqual((float(self.season.progress), self.season.status), (3, "completed"))
        self.assertTrue(self.season.episode_watches.get(episode_number=2).watched_at_unknown)
        # A watch answers like a record change: the work's records and library rows, with the season's watches.
        # Finishing the season filled in episode 2, so the list carries it as GET lists it.
        self.assertEqual((finale.json()["entry_id"], finale.json()["season_number"]), (self.season.id, 1))
        self.assertEqual(finale.json()["watches"], self.history())
        self.assertEqual(sorted(watch["episode_number"] for watch in finale.json()["watches"]), [1, 2, 3])
        self.assertEqual((self.record(finale)["progress"]["value"], self.record(finale)["status"]), (3, "completed"))
        self.assertIn(self.season.id, {row["id"] for row in finale.json()["library"]})

    def test_deleting_a_watch_moves_the_season_back(self):
        self.three_episode_season()
        self.watch(1, "2026-07-10T20:00:00+09:00")
        finale = self.watch(3, "2026-07-12T22:00:00+09:00")
        finale_watch = next(watch for watch in finale.json()["watches"] if watch["episode_number"] == 3)

        deleted = self.client.delete(f"/api/media/episode-watches/{finale_watch['id']}", HTTP_X_CSRFTOKEN=self.csrf)

        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(sorted(watch["episode_number"] for watch in deleted.json()["watches"]), [1, 2])
        self.season.refresh_from_db()
        self.assertEqual((float(self.season.progress), self.season.status), (2, "in_progress"))
        self.assertEqual(self.record(deleted, self.season.id)["progress"]["value"], 2)

    def test_dates_read_from_watches_keep_the_records_dates_in_order(self):
        tv = self.make_tv("backdated-tv", "Backdated TV")
        parent = TrackingEntry.objects.create(user=self.user, media=tv)
        path = f"/api/media/trackings/{parent.id}/seasons/1/episode-watches"
        # A finale dated before the start the user gave leaves the finish empty, and a first watch after the finish
        # the user gave leaves the start empty; the watch is saved either way.
        for given, watched_at, empty in (
            ({"started_on": date(2026, 9, 10)}, "2026-09-01T20:00:00+09:00", "finished_on"),
            ({"finished_on": date(2026, 9, 1)}, "2026-09-10T20:00:00+09:00", "started_on"),
        ):
            with self.subTest(given=sorted(given)):
                TrackingEntry.objects.filter(parent_entry=parent).delete()
                season_one = self.make_season(parent, status="in_progress", total=1, **given)
                response = self.post_json(path, {"episode_number": 1, "provider_episode_id": "ep-1", "watched_at": watched_at})
                self.assertEqual(response.status_code, 200, response.content)
                season_one.refresh_from_db()
                self.assertEqual((season_one.status, getattr(season_one, empty)), ("completed", None))
                self.assertEqual(season_one.episode_watches.count(), 1)

    def test_completing_a_season_records_its_episodes_with_unknown_dates(self):
        tv = MediaItem.objects.create(media_type="tv", title="Completed Episode TV")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress")
        season_one = self.make_season(parent, status="in_progress", progress=2, total=4)

        self.assertEqual(self.patch_entry({"status": "completed", "progress": {"value": 2}}, season_one).status_code, 200)

        watches = list(season_one.episode_watches.order_by("episode_number"))
        self.assertEqual([watch.episode_number for watch in watches], [1, 2, 3, 4])
        self.assertTrue(all(watch.watched_at is None and watch.watched_at_unknown for watch in watches))

        recorded = self.post_json(
            f"/api/media/trackings/{parent.id}/seasons/1/episode-watches",
            {"episode_number": 2, "watched_at": "2026-07-13T20:00:00+09:00"},
        )
        self.assertEqual(recorded.status_code, 200)
        self.assertFalse(next(watch for watch in recorded.json()["watches"] if watch["episode_number"] == 2)["watched_at_unknown"])
        self.assertEqual(season_one.episode_watches.count(), 4)
        episode_two = season_one.episode_watches.get(episode_number=2)
        self.assertFalse(episode_two.watched_at_unknown)
        self.assertIsNotNone(episode_two.watched_at)

    @patch("apps.media.structures.fetch_provider_structure")
    def test_a_first_watch_starts_its_season_record_for_that_user_only(self, fetch_structure):
        tv = self.make_tv("new-season-tv", "New Season TV")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned")
        fetch_structure.return_value = {"groups": [{"number": 2, "title": "두 번째 시즌", "poster_url": "", "item_count": 8}]}

        created = self.post_json(
            f"/api/media/trackings/{parent.id}/seasons/2/episode-watches",
            {"episode_number": 2, "watched_at": "2026-07-12T20:00:00+09:00"},
        )

        self.assertEqual(created.status_code, 200)
        season_two = TrackingEntry.objects.get(user=self.user, media=tv, season_number=2)
        self.assertEqual((season_two.season_title, season_two.total, float(season_two.progress)), ("두 번째 시즌", 8, 2))
        self.assertEqual(created.json()["entry_id"], season_two.id)

        other_client = Client()
        other_client.force_login(self.other_user)
        other_client.get("/api/auth/csrf")
        other_csrf = other_client.cookies["csrftoken"].value
        self.assertEqual(other_client.get(f"/api/media/items/{tv.id}/seasons/2/episode-watches").json(), [])
        self.assertEqual(len(self.client.get(f"/api/media/items/{tv.id}/seasons/2/episode-watches").json()), 1)
        watch_id = created.json()["watches"][0]["id"]
        self.assertEqual(other_client.delete(f"/api/media/episode-watches/{watch_id}", HTTP_X_CSRFTOKEN=other_csrf).status_code, 404)

    @patch("apps.media.structures.fetch_provider_structure")
    def test_a_specials_watch_starts_the_specials_record_from_its_season(self, fetch_structure):
        tv = self.make_tv("specials-tv", "Specials TV")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned")
        fetch_structure.return_value = {"groups": [season(0, 1, title="스페셜"), season(1, 8)]}

        created = self.post_json(
            f"/api/media/trackings/{parent.id}/seasons/0/episode-watches",
            {"episode_number": 1, "watched_at": "2026-07-12T20:00:00+09:00"},
        )

        self.assertEqual(created.status_code, 200)
        specials = TrackingEntry.objects.get(user=self.user, media=tv, season_number=0)
        self.assertEqual((specials.season_title, specials.total, specials.status), ("스페셜", 1, "completed"))
        self.assertEqual(len(self.client.get(f"/api/media/items/{tv.id}/seasons/0/episode-watches").json()), 1)


class SeasonTitleTests(TvApiTestCase):
    def structure(self, *groups):
        return {"kind": "episodes", "provider": "tmdb", "groups": list(groups), "items": [], "related": []}

    def season_added_in_english(self, parent, number):
        record = self.make_season(parent, number)
        TrackingEntry.objects.filter(pk=record.pk).update(season_title=f"Season {number}")
        return record

    def test_a_structure_fetched_again_brings_season_records_its_titles(self):
        for provider_id, group in (("88", season(1, 8)), ("87", season(1, 8, title=""))):
            with self.subTest(title=group["title"]):
                tv = self.make_tv(provider_id)
                parent = TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress")
                record = self.season_added_in_english(parent, 1)

                store_structure_snapshot(tv, self.structure(group))

                record.refresh_from_db()
                # A season without a title is named by its number, as when it was added.
                self.assertEqual(record.season_title, "시즌 1")

    def test_a_structure_fetched_again_brings_a_season_the_poster_it_has_since(self):
        tv = self.make_tv("poster-later")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned")
        record = self.make_season(parent)
        poster = "https://image.tmdb.org/t/p/w342/aired.jpg"

        store_structure_snapshot(tv, self.structure(season(1, 8, poster_url=poster)))
        record.refresh_from_db()
        self.assertEqual(record.season_poster_url, poster)

        # A structure without one leaves it, whichever request brought that.
        store_structure_snapshot(tv, self.structure(season(1, 8)))
        record.refresh_from_db()
        self.assertEqual(record.season_poster_url, poster)

    def test_a_structure_fetched_again_reaches_specials_too(self):
        tv = self.make_tv("special-later")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned")
        record = self.make_season(parent, 0, status="in_progress")
        TrackingEntry.objects.filter(pk=record.pk).update(season_title="Specials")
        poster = "https://image.tmdb.org/t/p/w342/special.jpg"

        store_structure_snapshot(tv, self.structure(season(0, 2, title="", poster_url=poster)))

        record.refresh_from_db()
        self.assertEqual((record.season_title, record.season_poster_url), ("스페셜", poster))

    def test_a_single_seasons_structure_leaves_the_titles_alone(self):
        tv = self.make_tv("89")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress")
        record = self.season_added_in_english(parent, 1)

        store_structure_snapshot(tv, self.structure(season(1, 8)), "1")

        record.refresh_from_db()
        self.assertEqual(record.season_title, "Season 1")


class OneSeriesMigrationTests(TransactionTestCase):
    """0066 merges the series records each season used to start into one per user and work (OLD_TV_CASES)."""

    migrate_from = ("media", "0065_drop_one_season_per_series")

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        old = executor.loader.project_state([self.migrate_from]).apps
        Entry = old.get_model("media", "TrackingEntry")
        Event = old.get_model("media", "TrackingEvent")
        Media = old.get_model("media", "MediaItem")
        user = old.get_model(*settings.AUTH_USER_MODEL.split(".")).objects.create(username="merged-series")
        self.season_ids = {}
        for case in OLD_TV_CASES:
            tv = Media.objects.create(
                media_type="tv", title=case["slug"], slug=case["slug"], primary_provider="tmdb",
                primary_provider_id=case["slug"], metadata=stored_details(case["episodes"]),
            )
            series = {}
            for playthrough, status, score, progress, total, days, source in case["series"]:
                entry = Entry.objects.create(
                    user=user, media=tv, playthrough=playthrough, status=status, score=score, progress=progress, total=total,
                )
                Entry.objects.filter(pk=entry.pk).update(created_at=timezone.now() - timedelta(days=days, hours=1))
                Event.objects.create(entry=entry, kind="created", payload={"from": None, "to": {}, "source": source})
                series[playthrough] = entry
            self.season_ids[case["slug"]] = [
                Entry.objects.create(
                    user=user, media=tv, parent_entry=series[parent], season_number=number, playthrough=playthrough,
                    status=status, progress=progress, total=total,
                ).id
                for parent, number, playthrough, status, progress, total in case["seasons"]
            ]
        # The user added the season themselves: its source shares the prefix a series record's changes its season
        # made had.
        Event.objects.create(
            entry_id=self.season_ids["merged-series"][1], kind="created",
            payload={"from": None, "to": {}, "source": "season_tracking_created"},
        )
        book = Media.objects.create(media_type="book", title="다시 읽은 책", slug="reread-book")
        for playthrough in (1, 2):
            Entry.objects.create(user=user, media=book, playthrough=playthrough)
        # Rows no kind fits, which the importer of the time kept: a season number on a book, and TV seasons no series
        # record holds, one of a work with a series record and one of a work without.
        self.book_season_id = Entry.objects.create(user=user, media=book, season_number=1, season_title="1권").id
        unheld = Media.objects.create(media_type="tv", title="상위 없는 시즌", slug="unheld-season")
        self.unheld_id = Entry.objects.create(
            user=user, media=unheld, season_number=1, status="completed", score=7, progress=6, total=6,
            library_category="anime", repeats=2,
        ).id
        Entry.objects.filter(pk=self.unheld_id).update(
            created_at=timezone.now() - timedelta(days=50, hours=1), updated_at=timezone.now() - timedelta(days=40, hours=1),
        )
        held = Media.objects.create(media_type="tv", title="연결이 끊긴 시즌", slug="stray-season")
        Entry.objects.create(user=user, media=held, status="in_progress")
        self.stray_id = Entry.objects.create(user=user, media=held, season_number=2, status="in_progress", progress=2, total=22).id
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def test_each_work_keeps_one_series_record_with_all_its_seasons(self):
        for case in OLD_TV_CASES:
            with self.subTest(case=case["slug"]):
                series = TrackingEntry.objects.get(kind=TrackingEntry.Kind.TV_SERIES, media__slug=case["slug"])
                self.assertEqual(kept_values(series), case["kept"])
                self.assertEqual(series.playthrough, 1)
                self.assertEqual(sorted(series.season_entries.values_list("id", flat=True)), sorted(self.season_ids[case["slug"]]))
        self.assertEqual(
            list(TrackingEntry.objects.filter(media__media_type="book").values_list("kind", "playthrough").order_by("playthrough")),
            [("work", 1), ("work", 2), ("work", 3)],
        )

    def test_each_event_keeps_who_made_it(self):
        self.assertEqual(
            sorted(
                TrackingEvent.objects.filter(entry__media__slug="merged-series", kind="created")
                .values_list("entry__kind", "payload__source", "origin")
            ),
            [
                ("tv_season", "season_tracking_created", "user"), ("tv_series", "migration", "user"),
                ("tv_series", "season_episode_watch", "season"), ("tv_series", "season_episode_watch", "season"),
            ],
        )

    def test_rows_no_kind_fits_become_ones_that_do(self):
        book_season = TrackingEntry.objects.get(pk=self.book_season_id)
        self.assertEqual((book_season.kind, book_season.season_number, book_season.season_title), ("work", None, ""))
        unheld = TrackingEntry.objects.get(pk=self.unheld_id)
        made = unheld.parent_entry
        self.assertEqual(
            (unheld.kind, made.kind, made.status, made.score, made.library_category, made.repeats),
            ("tv_season", "tv_series", "completed", 7, "anime", 2),
        )
        # Added when the season was and last changed when it was, not when the migration made the series record.
        self.assertEqual([(timezone.now() - made.created_at).days, (timezone.now() - made.updated_at).days], [50, 40])
        stray = TrackingEntry.objects.get(pk=self.stray_id)
        self.assertEqual(stray.parent_entry.media.slug, "stray-season")
        self.assertEqual(TrackingEntry.objects.filter(kind="tv_series", media__slug="stray-season").count(), 1)
