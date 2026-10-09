from collections import defaultdict
from datetime import datetime, time, timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from .details import ingest_details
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

    def test_watches_saved_together_are_one_activity_only_within_one_record(self):
        series = MediaItem.objects.create(media_type="tv", title="함께 본 두 시즌")
        moment = self.at(0, 21)
        for season_number in (1, 2):
            season = TrackingEntry.objects.create(user=self.user, media=series, season_number=season_number)
            for number in (1, 2):
                EpisodeWatch.objects.create(entry=season, episode_number=number, watched_at=moment)

        activity = self.client.get("/api/media/stats/activity").json()
        records = self.client.get("/api/media/timeline").json()["records"]

        self.assertEqual(activity["total_count"], 2)
        self.assertEqual(len({record["activity_key"] for record in records}), 2)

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



class StatsSummaryTests(TestCase):
    """The stats screen counts each work once by its latest record, and scores by the latest record with one."""

    def setUp(self):
        self.user = get_user_model().objects.create_user(username="stats-user")
        self.client.force_login(self.user)

    def work(self, media_type, title, runtime=None):
        # The runtime comes from the provider's details, as a stored work's does.
        provider, raw = {
            "movie": ("tmdb", {"runtime": runtime}),
            "tv": ("tmdb", {"episode_run_time": [runtime]}),
            "anime": ("anilist", {"duration": runtime}),
        }.get(media_type, ("", {})) if runtime else ("", {})
        metadata = ingest_details({"raw": raw}, provider, media_type, raw) if provider else {}
        return MediaItem.objects.create(media_type=media_type, title=title, primary_provider=provider, metadata=metadata)

    def record(self, media, **fields):
        return TrackingEntry.objects.create(user=self.user, media=media, **fields)

    def test_summary_counts_works_by_their_latest_record_and_scores_by_the_latest_scored_one(self):
        movie = self.work("movie", "다시 보는 중인 영화", 120)
        self.record(movie, playthrough=1, status="completed", score=8, progress=1)
        self.record(movie, playthrough=2, status="in_progress", progress=0)
        anime = self.work("anime", "다시 매긴 애니", 24)
        self.record(anime, playthrough=1, status="completed", score=6, progress=12)
        rescored = self.record(anime, playthrough=2, status="completed", score=9, progress=12)
        series = self.work("tv", "시즌별로 본 드라마", 50)
        first = self.record(series, playthrough=1, status="completed", score=7)
        self.record(series, parent_entry=first, season_number=1, status="completed", score=7, progress=10)
        second = self.record(series, playthrough=2, status="in_progress")
        self.record(series, parent_entry=second, season_number=2, status="in_progress", progress=4)
        unseasoned = self.work("tv", "시즌 없이 본 드라마", 30)
        self.record(unseasoned, status="in_progress", progress=3)
        game = self.work("game", "오래 한 게임")
        played = self.record(game, status="completed", score=8.5, progress=12.5)
        book = self.work("book", "만화로 분류한 책")
        drawn = self.record(book, library_category="manga", status="completed", score=5, progress=200)
        other = get_user_model().objects.create_user(username="stats-other")
        TrackingEntry.objects.create(user=other, media=movie, status="completed", score=1, progress=1)

        summary = self.client.get("/api/media/stats/summary").json()

        self.assertEqual([MediaItem.objects.get(pk=media.pk).duration_minutes for media in (movie, anime, series, unseasoned)], [120, 24, 50, 30])
        self.assertEqual((summary["work_count"], summary["completed_count"]), (6, 3))
        self.assertEqual(summary["average_score"], 7.5)
        # Movie 120 + anime 2 × 288 + seasons 14 × 50 + unseasoned 3 × 30 + game 12.5 hours; pages are not time.
        self.assertEqual(summary["recorded_minutes"], 2236)
        self.assertCountEqual(
            [(row["category"], row["status"], row["count"]) for row in summary["status_counts"]],
            [("movie", "in_progress", 1), ("anime", "completed", 1), ("tv", "in_progress", 2), ("game", "completed", 1), ("manga", "completed", 1)],
        )
        # 8.5 rounds up, as the chart's whole points do.
        self.assertCountEqual(
            [(row["category"], row["score_point"], row["count"]) for row in summary["score_distribution"]],
            [("movie", 8, 1), ("anime", 9, 1), ("tv", 7, 1), ("game", 9, 1), ("manga", 5, 1)],
        )
        movie_first = TrackingEntry.objects.get(user=self.user, media=movie, playthrough=1)
        self.assertEqual(
            [(row["id"], row["score"]) for row in summary["score_ranking"]],
            [(rescored.id, 9), (played.id, 8.5), (movie_first.id, 8), (first.id, 7), (drawn.id, 5)],
        )

    def test_summary_categories_are_the_library_rows_categories(self):
        # The record's own choice wins, then the work's automatic category, then its media type.
        comic = MediaItem.objects.create(media_type="book", title="만화로 나온 책", primary_provider="yes24", primary_provider_id="1",
                                         metadata={"raw": {"goodsType": "만화"}})
        self.record(comic, status="completed")
        pinned = MediaItem.objects.create(media_type="book", title="게임으로 지정한 책", primary_provider="yes24", primary_provider_id="2",
                                          metadata={"raw": {"goodsType": "만화"}})
        self.record(pinned, library_category="game")
        self.record(self.work("movie", "분류가 없는 영화"))

        rows = self.client.get("/api/media/library").json()
        summary = self.client.get("/api/media/stats/summary").json()

        library = sorted((row["item"]["classification"]["effective"], row["status"]) for row in rows)
        self.assertEqual(library, [("game", "planned"), ("manga", "completed"), ("movie", "planned")])
        self.assertEqual(sorted((row["category"], row["status"]) for row in summary["status_counts"]), library)

    def test_a_season_of_another_user_does_not_hide_a_series_record(self):
        # Old or broken data may link someone else's season to this user's series record; it is not this record's season.
        series = self.work("tv", "남의 시즌이 붙은 드라마", 30)
        today = timezone.localdate()
        parent = self.record(series, status="completed", progress=3, finished_on=today)
        other = get_user_model().objects.create_user(username="season-owner")
        TrackingEntry.objects.create(user=other, media=series, parent_entry=parent, season_number=1, progress=10)

        summary = self.client.get("/api/media/stats/summary").json()
        activity = self.client.get("/api/media/stats/activity").json()

        self.assertEqual(summary["recorded_minutes"], 90)
        self.assertEqual({day["date"]: day["count"] for day in activity["days"] if day["count"]}, {today.isoformat(): 1})

    def test_an_empty_library_has_no_average(self):
        summary = self.client.get("/api/media/stats/summary").json()

        self.assertEqual(
            summary,
            {"work_count": 0, "completed_count": 0, "average_score": None, "recorded_minutes": 0,
             "status_counts": [], "score_distribution": [], "score_ranking": []},
        )
