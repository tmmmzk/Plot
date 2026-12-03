"""Exercise the activity a user's records leave: a work's history, the timeline and the activity heatmap."""

from datetime import UTC, date, datetime, timedelta
from unittest.mock import patch

from django.db import connection
from django.test import override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from plot.test_client import CatalogClient as Client

from .models import EpisodeWatch, MediaItem, MediaStructureSnapshot, TrackingEntry, TrackingEvent
from .stats import activity_counts_by_day
from .test_support import MediaApiTestCase, tv_season
from .tracking import create_tracking_entry
from .tracking_schemas import TrackingEntryCreateIn


def at_local_hour(day, hour):
    return timezone.make_aware(datetime.combine(day, datetime.min.time()), timezone.get_current_timezone()) + timedelta(hours=hour)


class WorkActivityApiTests(MediaApiTestCase):
    def edit_every_field(self):
        response = self.patch_entry({
            "score": 8.5,
            "progress": {"value": 20},
            "status": "paused",
            "dates": {"started": {"date": "2025-01-02"}},
            "notes": "changed",
        })
        self.assertEqual(response.status_code, 200)
        events = self.client.get(f"/api/media/items/{self.media.id}/events").json()
        return {event["kind"]: event for event in events if event["record"]["id"] == self.entry.id}

    def test_a_new_playthrough_logs_its_starting_values(self):
        created = self.post_json(f"/api/media/trackings/{self.entry.id}/playthroughs", {"status": "planned", "score": 7, "progress": {"value": 1}})
        self.assertEqual(created.status_code, 200)
        event = TrackingEvent.objects.get(entry_id=created.json()["entry_id"], kind="created")
        self.assertIsNone(event.payload["from"])
        self.assertEqual((event.payload["to"]["score"], event.payload["to"]["playthrough"]), (7.0, 2))

    def test_an_edit_logs_each_field_before_and_after(self):
        by_kind = self.edit_every_field()
        self.assertEqual(by_kind["score_changed"]["change"], {"before": None, "after": 8.5})
        self.assertEqual(by_kind["progress_changed"]["change"], {"before": 12, "after": 20})
        self.assertEqual(by_kind["status_changed"]["change"]["after"], "paused")
        self.assertEqual(by_kind["started_on_changed"]["change"]["after"], "2025-01-02")

    def test_a_note_change_answers_only_whether_there_is_a_note(self):
        notes_changed = self.edit_every_field()["notes_changed"]
        self.assertEqual(notes_changed["change"], {"before": False, "after": True})
        self.assertNotIn("payload", notes_changed)
        # The stored change keeps the note for backups.
        self.assertEqual(TrackingEvent.objects.get(id=notes_changed["id"]).payload["to"], "changed")

    def test_the_history_names_each_record_without_reading_notes(self):
        created = self.post_json(f"/api/media/trackings/{self.entry.id}/playthroughs", {"status": "planned"})
        self.edit_every_field()

        with CaptureQueriesContext(connection) as queries:
            events = self.client.get(f"/api/media/items/{self.media.id}/events").json()

        self.assertNotIn('"notes"', "\n".join(query["sql"] for query in queries))
        # Each activity names its record the way the timeline does.
        self.assertEqual({event["record"]["id"] for event in events}, {self.entry.id, created.json()["entry_id"]})
        self.assertEqual({event["record"]["playthrough"] for event in events}, {1, 2})
        self.assertFalse({"entry_id", "media_id", "playthrough"} & events[0].keys())

    def test_another_user_can_neither_see_nor_delete_the_history(self):
        event_id = self.edit_every_field()["notes_changed"]["id"]
        other_client = Client()
        other_client.force_login(self.other_user)
        self.assertEqual(other_client.get(f"/api/media/items/{self.media.id}/events").json(), [])
        self.assertEqual(other_client.delete(f"/api/media/events/{event_id}").status_code, 404)
        self.assertTrue(TrackingEvent.objects.filter(id=event_id).exists())

    def test_an_activity_can_be_deleted(self):
        event_id = self.edit_every_field()["notes_changed"]["id"]
        deleted = self.client.delete(f"/api/media/events/{event_id}", HTTP_X_CSRFTOKEN=self.csrf)
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json(), {"ok": True})
        self.assertFalse(TrackingEvent.objects.filter(id=event_id).exists())


@override_settings(TIME_ZONE="Asia/Seoul")
class TimelineApiTests(MediaApiTestCase):
    def three_kinds_of_activity(self):
        """A dated episode watch, an anime progress change and a book finished without a completion event."""
        # Yesterday evening, which has passed whenever the test runs.
        self.day = timezone.localdate() - timedelta(days=1)
        watched_at = at_local_hour(self.day, 21)
        self.tv = MediaItem.objects.create(
            media_type="tv", title="Timeline Show", primary_provider="tmdb", primary_provider_id="88421",
            metadata={"progress_unit": "episode", "duration_minutes": 45},
        )
        self.parent = TrackingEntry.objects.create(user=self.user, media=self.tv, status="completed", finished_on=self.day)
        self.season = TrackingEntry.objects.create(
            user=self.user, media=self.tv, parent_entry=self.parent, season_number=1, season_title="Season One",
            status="completed", finished_on=self.day, total=2, progress=2,
        )
        EpisodeWatch.objects.create(entry=self.season, episode_number=2, provider_episode_id="episode-2", watched_at=watched_at)
        EpisodeWatch.objects.create(entry=self.season, episode_number=1, watched_at_unknown=True)
        MediaStructureSnapshot.objects.create(
            media=self.tv, group_key="1",
            payload={"kind": "episodes", "items": [{"id": "episode-2", "number": 2, "title": "The Second Day", "duration_minutes": 52}]},
        )
        # The season's progress moved with the watch; the watch already shows it.
        self.season_progress = TrackingEvent.objects.create(
            entry=self.season, kind="progress_changed", payload={"from": 1, "to": 2, "source": "progress_adjustment"},
        )
        TrackingEvent.objects.filter(pk=self.season_progress.pk).update(occurred_at=watched_at + timedelta(hours=1))

        self.anime = MediaItem.objects.create(
            media_type="anime", title="Timeline Anime", primary_provider="anilist", primary_provider_id="99214",
            metadata={"progress_unit": "episode"},
        )
        self.anime_entry = TrackingEntry.objects.create(user=self.user, media=self.anime, status="in_progress", progress=4)
        anime_event = TrackingEvent.objects.create(
            entry=self.anime_entry, kind="progress_changed", payload={"from": 3, "to": 4, "source": "progress_adjustment"},
        )
        TrackingEvent.objects.filter(pk=anime_event.pk).update(occurred_at=watched_at - timedelta(hours=1))

        self.entry.status = "completed"
        self.entry.finished_on = self.day - timedelta(days=1)
        self.entry.save(update_fields=["status", "finished_on"])

        self.other_season = tv_season(self.other_user, self.tv, 2)
        EpisodeWatch.objects.create(entry=self.other_season, episode_number=1, watched_at=watched_at)

        response = self.client.get("/api/media/timeline")
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_activities_come_newest_first_and_name_each_work_once(self):
        timeline = self.three_kinds_of_activity()
        self.assertEqual([record["kind"] for record in timeline["records"]], ["episode", "progress_changed", "completed"])
        self.assertEqual(
            [record["record"]["id"] for record in timeline["records"]], [self.season.id, self.anime_entry.id, self.entry.id],
        )
        self.assertEqual(sorted(item["id"] for item in timeline["items"]), sorted([self.tv.id, self.anime.id, self.media.id]))

    def test_an_episode_watch_names_its_season_and_episode(self):
        episode = self.three_kinds_of_activity()["records"][0]
        self.assertEqual((episode["item_id"], episode["record"]["id"], episode["record"]["season_number"]), (self.tv.id, self.season.id, 1))
        self.assertEqual(episode["record"]["season"]["title"], "Season One")
        self.assertEqual(episode["occurred_on"], self.day.isoformat())
        self.assertEqual(episode["episode"], {"number": 2, "title": "The Second Day"})
        self.assertIsNone(episode["change"])

    def test_a_progress_change_is_its_value_before_and_after(self):
        timeline = self.three_kinds_of_activity()
        anime_progress = timeline["records"][1]
        items = {item["id"]: item for item in timeline["items"]}
        # The screen reads episodes from the change by the work's unit.
        self.assertEqual((anime_progress["episode"], anime_progress["change"]), (None, {"before": 3, "after": 4}))
        self.assertEqual((items[self.anime.id]["media_type"], items[self.anime.id]["progress_unit"], items[self.anime.id]["slug"]), ("anime", "episode", self.anime.slug))

    def test_progress_and_series_records_the_watches_already_show_are_left_out(self):
        records = self.three_kinds_of_activity()["records"]
        self.assertNotIn(f"activity-{self.season_progress.id}", {record["id"] for record in records})
        self.assertNotIn(self.parent.id, {record["record"]["id"] for record in records})

    def test_another_users_watches_are_left_out(self):
        records = self.three_kinds_of_activity()["records"]
        self.assertNotIn(self.other_season.id, {record["record"]["id"] for record in records})

    def test_the_heatmap_counts_the_same_activities(self):
        self.three_kinds_of_activity()
        activity = self.client.get("/api/media/stats/activity").json()
        counts = {row["date"]: row["count"] for row in activity["days"]}
        self.assertEqual(counts[self.day.isoformat()], 2)
        self.assertEqual(counts[(self.day - timedelta(days=1)).isoformat()], 1)

    def test_a_completion_keeps_its_finish_date_once_the_record_moves_on(self):
        finished_on = timezone.localdate() - timedelta(days=30)
        media = MediaItem.objects.create(media_type="movie", title="Completed on another day")
        entry = create_tracking_entry(self.user, media, TrackingEntryCreateIn(status="completed", finished_on=finished_on))

        response = self.client.get("/api/media/timeline")

        self.assertEqual(response.status_code, 200)
        records = [record for record in response.json()["records"] if record["record"]["id"] == entry.id]
        self.assertEqual({record["kind"] for record in records}, {"created", "completed"})
        completion = next(record for record in records if record["kind"] == "completed")
        self.assertEqual(completion["occurred_on"], finished_on.isoformat())
        self.assertIsNone(completion["occurred_at"])

        entry.status = TrackingEntry.Status.IN_PROGRESS
        entry.save(update_fields=["status"])
        records = self.client.get("/api/media/timeline").json()["records"]
        self.assertIn(f"completion-{entry.id}", {record["id"] for record in records})

    def test_a_note_change_is_summarized_without_reading_notes(self):
        self.entry.notes = "x" * 10_000
        self.entry.save(update_fields=["notes"])
        event = TrackingEvent.objects.create(entry=self.entry, kind="notes_changed", payload={"from": "", "to": self.entry.notes, "source": "patch"})

        with CaptureQueriesContext(connection) as queries:
            response = self.client.get("/api/media/timeline")

        self.assertEqual(response.status_code, 200)
        self.assertNotIn('"notes"', "\n".join(query["sql"] for query in queries))
        record = next(record for record in response.json()["records"] if record["id"] == f"activity-{event.id}")
        self.assertEqual(record["change"], {"before": False, "after": True})

    def read_pages(self):
        pages, cursor = [], ""
        # A cursor that goes nowhere would read the same page forever.
        for _ in range(50):
            response = self.client.get("/api/media/timeline", {"cursor": cursor} if cursor else {})
            self.assertEqual(response.status_code, 200)
            pages.append(response.json())
            cursor = pages[-1]["next_cursor"]
            if cursor is None:
                return pages
        self.fail("The pages did not end")

    def test_the_timeline_comes_in_pages_of_a_hundred(self):
        events = TrackingEvent.objects.bulk_create([
            TrackingEvent(entry=self.entry, kind="progress_changed", payload={"from": offset, "to": offset + 1, "source": "patch"})
            for offset in range(205)
        ])

        pages = self.read_pages()

        self.assertEqual([len(page["records"]) for page in pages], [100, 100, 5])
        ids = [record["id"] for page in pages for record in page["records"]]
        self.assertEqual(ids, [f"activity-{event.id}" for event in reversed(events)])
        # The month headings count the whole timeline, so only the first page carries them.
        self.assertEqual(pages[0]["months"][0]["activity_count"], 205)
        self.assertEqual([page["months"] for page in pages[1:]], [None, None])
        self.assertEqual([item["id"] for item in pages[2]["items"]], [self.media.id])

    def test_pages_keep_the_order_of_activities_at_the_same_moment(self):
        day = timezone.localdate() - timedelta(days=2)
        day_start = at_local_hour(day, 0)
        tv = MediaItem.objects.create(media_type="tv", title="Midnight Show")
        season = tv_season(self.user, tv, 1)
        for number in (1, 2):
            EpisodeWatch.objects.create(entry=season, episode_number=number, watched_at=day_start)
        for kind in ("score_changed", "notes_changed"):
            event = TrackingEvent.objects.create(entry=self.entry, kind=kind, payload={"source": "patch"})
            TrackingEvent.objects.filter(pk=event.pk).update(occurred_at=day_start)
        for title in ("Finished First", "Finished Second"):
            media = MediaItem.objects.create(media_type="movie", title=title)
            TrackingEntry.objects.create(user=self.user, media=media, status="completed", finished_on=day)
        late = TrackingEvent.objects.create(entry=self.entry, kind="score_changed", payload={"source": "patch"})
        TrackingEvent.objects.filter(pk=late.pk).update(occurred_at=at_local_hour(day, 9))

        whole = [record["id"] for record in self.read_pages()[0]["records"]]
        self.assertEqual([record_id.split("-")[0] for record_id in whole[1:]], ["episode"] * 2 + ["activity"] * 2 + ["completion"] * 2)
        for size in (1, 2, 3):
            with self.subTest(size=size), patch("apps.media.activity.TIMELINE_PAGE_SIZE", size):
                self.assertEqual([record["id"] for page in self.read_pages() for record in page["records"]], whole)

    @override_settings(TIME_ZONE="America/Havana")
    def test_pages_go_past_completions_on_a_day_whose_midnight_repeats(self):
        # Havana's clocks went back from 1:00 to 0:00 on this day, so its midnight came twice.
        day = date(2025, 11, 2)
        finished = []
        for title in ("Finished First", "Finished Second", "Finished Third"):
            media = MediaItem.objects.create(media_type="movie", title=title)
            finished.append(TrackingEntry.objects.create(user=self.user, media=media, status="completed", finished_on=day))

        with patch("apps.media.activity.TIMELINE_PAGE_SIZE", 1):
            ids = [record["id"] for page in self.read_pages() for record in page["records"]]

        self.assertEqual(ids, [f"completion-{entry.id}" for entry in reversed(finished)])

    @override_settings(TIME_ZONE="America/St_Johns")
    def test_activities_follow_the_day_they_show_on_when_the_clock_goes_back_past_midnight(self):
        # St. John's clocks went back a minute after midnight: 7 November began at 02:30 UTC, and from 02:31 UTC the
        # clocks showed the 6th again, so the watches after it show before the one just past midnight.
        tv = MediaItem.objects.create(media_type="tv", title="Late Show")
        season = tv_season(self.user, tv, 1)
        past_midnight, later, latest = (
            EpisodeWatch.objects.create(entry=season, episode_number=number, watched_at=watched_at)
            for number, watched_at in enumerate(
                (datetime(2010, 11, 7, 2, 30, 30, tzinfo=UTC), datetime(2010, 11, 7, 2, 50, tzinfo=UTC), datetime(2010, 11, 7, 3, tzinfo=UTC)),
                start=1,
            )
        )
        media = MediaItem.objects.create(media_type="movie", title="Finished at Midnight")
        finished = TrackingEntry.objects.create(user=self.user, media=media, status="completed", finished_on=date(2010, 11, 7))

        whole = [record["id"] for record in self.read_pages()[0]["records"]]
        with patch("apps.media.activity.TIMELINE_PAGE_SIZE", 1):
            paged = [record["id"] for page in self.read_pages() for record in page["records"]]

        self.assertEqual(whole, [
            f"episode-{past_midnight.id}", f"completion-{finished.id}", f"episode-{latest.id}", f"episode-{later.id}",
        ])
        self.assertEqual(paged, whole)

    def test_pages_go_past_a_completion_on_the_first_day_a_date_can_hold(self):
        media = MediaItem.objects.create(media_type="movie", title="Finished Long Ago")
        oldest = TrackingEntry.objects.create(user=self.user, media=media, status="completed", finished_on=date.min)
        newer = TrackingEntry.objects.create(user=self.user, media=MediaItem.objects.create(media_type="movie", title="Finished Later"), status="completed", finished_on=date(2020, 1, 1))

        with patch("apps.media.activity.TIMELINE_PAGE_SIZE", 1):
            ids = [record["id"] for page in self.read_pages() for record in page["records"]]

        self.assertEqual(ids, [f"completion-{newer.id}", f"completion-{oldest.id}"])

    def test_pages_and_days_come_from_the_day_the_database_puts_an_activity_on(self):
        # Python's zone rules may disagree with the database's; the cursor must follow the database, which cuts pages.
        days = [timezone.localdate() - timedelta(days=offset) for offset in (3, 4)]
        events = []
        for day in days:
            event = TrackingEvent.objects.create(entry=self.entry, kind="score_changed", payload={"source": "patch"})
            TrackingEvent.objects.filter(pk=event.pk).update(occurred_at=at_local_hour(day, 12))
            events.append(event)

        with patch("apps.media.activity.TIMELINE_PAGE_SIZE", 1), patch("apps.media.activity.timezone.localdate", return_value=date(2000, 1, 1)):
            records = [record for page in self.read_pages() for record in page["records"]]

        self.assertEqual([(record["id"], record["occurred_on"]) for record in records], [
            (f"activity-{event.id}", day.isoformat()) for event, day in zip(events, days)
        ])

    def test_a_cursor_the_timeline_did_not_give_is_refused(self):
        for cursor in ("not-a-cursor", "x" * 600):
            with self.subTest(cursor=cursor[:12]):
                self.assertEqual(self.client.get("/api/media/timeline", {"cursor": cursor}).status_code, 400)


class ActivityHeatmapApiTests(MediaApiTestCase):
    @override_settings(TIME_ZONE="Asia/Seoul")
    def test_a_users_own_activity_is_counted_by_local_day(self):
        today = timezone.localdate()

        def create_event_on(target_date, *, entry=self.entry, source="patch", origin="user"):
            event = TrackingEvent.objects.create(entry=entry, kind="progress_changed", payload={"source": source}, origin=origin)
            TrackingEvent.objects.filter(pk=event.pk).update(occurred_at=at_local_hour(target_date, 12))

        create_event_on(today)
        create_event_on(today)
        create_event_on(today - timedelta(days=1))
        create_event_on(today, source="metadata_sync", origin="provider")
        create_event_on(today - timedelta(days=371))
        create_event_on(today, entry=TrackingEntry.objects.create(user=self.other_user, media=self.media, progress=1))

        response = self.client.get("/api/media/stats/activity")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["start_date"], (today - timedelta(days=370)).isoformat())
        self.assertEqual(payload["end_date"], today.isoformat())
        # Only the days with activity, earliest first; the heatmap draws the rest as none.
        self.assertEqual(payload["days"], [
            {"date": (today - timedelta(days=1)).isoformat(), "count": 1}, {"date": today.isoformat(), "count": 2},
        ])
        self.assertEqual((payload["total_count"], payload["active_days"], payload["max_count"]), (3, 2, 2))

    def test_counting_reads_only_the_fields_it_counts(self):
        today = timezone.localdate()
        self.media.metadata = {"raw": {"payload": "x" * 10_000}}
        self.media.save(update_fields=["metadata", "updated_at"])
        self.entry.notes = "x" * 10_000
        self.entry.save(update_fields=["notes", "updated_at"])
        TrackingEvent.objects.create(entry=self.entry, kind="progress_changed", payload={"from": 11, "to": 12, "source": "patch"})

        with CaptureQueriesContext(connection) as queries:
            counts = activity_counts_by_day(self.user, start_date=today, end_date=today)

        sql = "\n".join(query["sql"] for query in queries)
        self.assertEqual(len(queries), 3)
        self.assertNotIn('"metadata"', sql)
        self.assertNotIn('"notes"', sql)
        self.assertEqual(counts[today], 1)
