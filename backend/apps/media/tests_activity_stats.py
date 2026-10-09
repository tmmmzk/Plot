from collections import defaultdict
from datetime import datetime, time, timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from .models import EpisodeWatch, MediaItem, TrackingEntry, TrackingEvent


@override_settings(TIME_ZONE="Asia/Seoul")
class ActivityCountTests(TestCase):
    """The heatmap and the timeline count the same activities: one rule decides what an activity is."""

    def setUp(self):
        self.user = get_user_model().objects.create_user(username="activity-user")
        self.other_user = get_user_model().objects.create_user(username="activity-other")
        self.client.force_login(self.user)
        self.today = timezone.localdate()

    def at(self, days_ago, hour, minute=0):
        day = self.today - timedelta(days=days_ago)
        return timezone.make_aware(datetime.combine(day, time(hour, minute)), timezone.get_current_timezone())

    def event(self, entry, kind, occurred_at, **payload):
        event = TrackingEvent.objects.create(entry=entry, kind=kind, payload=payload)
        TrackingEvent.objects.filter(pk=event.pk).update(occurred_at=occurred_at)
        return event

    def build_scenario(self):
        series = MediaItem.objects.create(media_type="tv", title="몰아본 드라마")
        parent = TrackingEntry.objects.create(user=self.user, media=series, status="completed", finished_on=self.today)
        season = TrackingEntry.objects.create(
            user=self.user, media=series, parent_entry=parent, season_number=1, status="completed", finished_on=self.today,
        )
        # Two watches saved at the same moment are one activity.
        for number in (1, 2):
            EpisodeWatch.objects.create(entry=season, episode_number=number, watched_at=self.at(1, 21))
        EpisodeWatch.objects.create(entry=season, episode_number=3, watched_at=self.at(1, 22))
        EpisodeWatch.objects.create(entry=season, episode_number=4, watched_at_unknown=True)
        hidden = {
            # A season's progress follows its watches, so only going back counts.
            self.event(season, "progress_changed", self.at(1, 22, 1), source="episode_watch", **{"from": 2, "to": 3}),
            self.event(season, "progress_changed", self.at(1, 22, 2), source="patch", **{"from": 3, "to": 4}),
            self.event(season, "status_changed", self.at(1, 22, 3), source="episode_watch", **{"from": "in_progress", "to": "completed"}),
            # The series record copies its season.
            self.event(parent, "status_changed", self.at(1, 22, 4), source="season_patch", **{"from": "in_progress", "to": "completed"}),
        }
        visible = {
            self.event(season, "progress_changed", self.at(0, 9), source="patch", **{"from": 4, "to": 2}),
            self.event(season, "progress_changed", self.at(0, 10), source="progress_adjustment", **{"from": 2, "to": 1}),
            self.event(season, "score_changed", self.at(0, 11), source="patch", **{"from": None, "to": 8}),
        }

        movie = MediaItem.objects.create(media_type="movie", title="끝낸 영화")
        finished = TrackingEntry.objects.create(
            user=self.user, media=movie, status="completed", finished_on=self.today - timedelta(days=2),
        )
        # A finished record shows on its finishing day instead of its status change.
        hidden.add(self.event(finished, "status_changed", self.at(2, 20), source="patch", **{"from": "planned", "to": "completed"}))
        visible.add(self.event(finished, "score_changed", self.at(2, 20, 5), source="patch", **{"from": None, "to": 9}))

        book = MediaItem.objects.create(media_type="book", title="읽는 중인 책")
        reading = TrackingEntry.objects.create(user=self.user, media=book, status="in_progress", progress=30)
        hidden.add(self.event(reading, "progress_changed", self.at(2, 8), source="metadata_sync", **{"from": 0, "to": 30}))
        visible.add(self.event(reading, "progress_changed", self.at(3, 8), source="patch", **{"from": 10, "to": 30}))
        # Just after midnight in the server's zone is still that day, the day before in UTC.
        visible.add(self.event(reading, "notes_changed", self.at(0, 0, 30), source="patch", **{"from": "", "to": "메모"}))

        anime = MediaItem.objects.create(media_type="anime", title="회차를 기록한 애니")
        watched = TrackingEntry.objects.create(
            user=self.user, media=anime, status="completed", finished_on=self.today - timedelta(days=3),
        )
        # Its dated watches stand for it, so it has no finishing-day activity and its status change counts.
        EpisodeWatch.objects.create(entry=watched, episode_number=1, watched_at=self.at(3, 23))
        visible.add(self.event(watched, "status_changed", self.at(3, 23, 30), source="patch", **{"from": "in_progress", "to": "completed"}))

        undated = MediaItem.objects.create(media_type="movie", title="날짜를 모르는 영화")
        TrackingEntry.objects.create(user=self.user, media=undated, status="completed", finished_on_unknown=True)

        others = TrackingEntry.objects.create(user=self.other_user, media=book, progress=1)
        self.event(others, "progress_changed", self.at(0, 12), source="patch", **{"from": 0, "to": 1})
        EpisodeWatch.objects.create(
            entry=TrackingEntry.objects.create(user=self.other_user, media=series, season_number=1),
            episode_number=1,
            watched_at=self.at(0, 12),
        )
        return {
            "hidden": {f"activity-{event.id}" for event in hidden},
            "visible": {f"activity-{event.id}" for event in visible},
            "completion": f"completion-{finished.id}",
        }

    def test_heatmap_counts_the_timeline_activities_of_each_day(self):
        scenario = self.build_scenario()

        records = self.client.get("/api/media/timeline").json()["records"]
        activity = self.client.get("/api/media/stats/activity").json()

        ids = {record["id"] for record in records}
        self.assertTrue(scenario["visible"] <= ids)
        self.assertFalse(scenario["hidden"] & ids)
        self.assertIn(scenario["completion"], ids)
        keys_by_day = defaultdict(set)
        for record in records:
            keys_by_day[record["occurred_on"]].add(record["activity_key"])
        counts = {day["date"]: day["count"] for day in activity["days"] if day["count"]}
        self.assertEqual(counts, {day: len(keys) for day, keys in keys_by_day.items()})
        self.assertEqual(counts, {
            self.today.isoformat(): 4,
            (self.today - timedelta(days=1)).isoformat(): 2,
            (self.today - timedelta(days=2)).isoformat(): 2,
            (self.today - timedelta(days=3)).isoformat(): 3,
        })
        self.assertEqual((activity["total_count"], activity["active_days"], activity["max_count"]), (11, 4, 4))

    def test_month_headings_count_the_timeline_records_of_each_month(self):
        self.build_scenario()
        # Just after midnight on the 1st in the server's zone is still the previous month in UTC.
        first_of_month = self.today.day - 1
        boundary = TrackingEntry.objects.create(
            user=self.user, media=MediaItem.objects.create(media_type="anime", title="월초에 본 애니"), progress=1,
        )
        EpisodeWatch.objects.create(entry=boundary, episode_number=1, watched_at=self.at(first_of_month, 0, 30))
        self.event(boundary, "score_changed", self.at(first_of_month, 0, 40), source="patch", **{"from": None, "to": 7})
        long_ago = TrackingEntry.objects.create(
            user=self.user, media=MediaItem.objects.create(media_type="movie", title="예전에 본 영화"),
            status="completed", finished_on=self.today - timedelta(days=400),
        )

        timeline = self.client.get("/api/media/timeline").json()

        expected = defaultdict(lambda: {"keys": set(), "works": set(), "episodes": 0})
        for record in timeline["records"]:
            month = expected[record["occurred_on"][:7]]
            month["keys"].add(record["activity_key"])
            month["works"].add(record["item_id"])
            month["episodes"] += record["kind"] == "episode"
        self.assertEqual(
            [(month["month"], month["activity_count"], month["work_count"], month["episode_count"]) for month in timeline["months"]],
            [
                (key, len(month["keys"]), len(month["works"]), month["episodes"])
                for key, month in sorted(expected.items(), reverse=True)
            ],
        )
        self.assertIn(long_ago.finished_on.strftime("%Y-%m"), [month["month"] for month in timeline["months"]])

    def test_a_finished_record_counts_on_its_finishing_day_even_outside_the_heatmap(self):
        movie = MediaItem.objects.create(media_type="movie", title="오래전에 끝낸 영화")
        entry = TrackingEntry.objects.create(
            user=self.user, media=movie, status="completed", finished_on=self.today - timedelta(days=500),
        )
        # Marking it completed today is not a second activity: the timeline shows the finishing day instead.
        self.event(entry, "status_changed", self.at(0, 9), source="patch", **{"from": "planned", "to": "completed"})

        activity = self.client.get("/api/media/stats/activity").json()

        self.assertEqual(activity["total_count"], 0)

    def test_streak_and_weekday_come_from_the_counted_days(self):
        book = MediaItem.objects.create(media_type="book", title="매일 읽는 책")
        entry = TrackingEntry.objects.create(user=self.user, media=book, progress=0)
        for days_ago in (1, 2, 3, 5, 12):
            self.event(entry, "progress_changed", self.at(days_ago, 20), source="patch", **{"from": 0, "to": 1})

        activity = self.client.get("/api/media/stats/activity").json()

        # Nothing yet today keeps yesterday's run going.
        self.assertEqual(activity["current_streak"], 3)
        weekdays = [(self.today - timedelta(days=days_ago)).isoweekday() for days_ago in (1, 2, 3, 5, 12)]
        # Five days ago and twelve days ago share a weekday.
        self.assertEqual(activity["most_active_weekday"], (self.today - timedelta(days=5)).isoweekday())
        self.assertEqual(weekdays.count(activity["most_active_weekday"]), 2)

        self.event(entry, "progress_changed", self.at(0, 8), source="patch", **{"from": 1, "to": 2})
        self.assertEqual(self.client.get("/api/media/stats/activity").json()["current_streak"], 4)

    def test_without_activity_there_is_no_streak_or_weekday(self):
        activity = self.client.get("/api/media/stats/activity").json()

        self.assertEqual((activity["current_streak"], activity["most_active_weekday"]), (0, None))

    def test_a_season_going_back_counts_with_progress_written_as_text(self):
        # A restored backup may hold progress as text; it is read as the number it holds.
        series = MediaItem.objects.create(media_type="tv", title="백업에서 돌아온 드라마")
        season = TrackingEntry.objects.create(user=self.user, media=series, season_number=1, progress=5)
        back = {
            self.event(season, "progress_changed", self.at(0, hour), source="patch", **{"from": before, "to": after})
            for hour, (before, after) in enumerate([("1e1", 9), ("+10", "8"), (" 10 ", 7)], start=9)
        }
        self.event(season, "progress_changed", self.at(0, 13), source="patch", **{"from": "+7", "to": " 9 "})
        self.event(season, "progress_changed", self.at(0, 14), source="patch", **{"from": "많이", "to": 2})
        # NaN compares with no number, so it is not a step back either way.
        self.event(season, "progress_changed", self.at(0, 15), source="patch", **{"from": "NaN", "to": 1})
        self.event(season, "progress_changed", self.at(0, 16), source="patch", **{"from": 5, "to": "nan"})

        records = self.client.get("/api/media/timeline").json()["records"]

        self.assertEqual({record["id"] for record in records}, {f"activity-{event.id}" for event in back})

