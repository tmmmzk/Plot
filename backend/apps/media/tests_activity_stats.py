from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from plot.test_client import CatalogClient

from .details import ingest_details
from .models import EpisodeWatch, MediaFacet, MediaItem, MediaList, TrackingEntry, TrackingEvent, UserMediaArtwork
from .replay import _category_trend, _grown_category, _longest_streak, _named_works, _peak_hour
from .test_support import library_list, tv_season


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

    def event(self, entry, kind, occurred_at, origin="user", **payload):
        event = TrackingEvent.objects.create(entry=entry, kind=kind, payload=payload, origin=origin)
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
            self.event(parent, "status_changed", self.at(1, 22, 4), "season", source="patch", **{"from": "in_progress", "to": "completed"}),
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
        hidden.add(self.event(reading, "progress_changed", self.at(2, 8), "provider", source="metadata_sync", **{"from": 0, "to": 30}))
        visible.add(self.event(reading, "progress_changed", self.at(3, 8), source="patch", **{"from": 10, "to": 30}))
        # Just after midnight in the server's zone is still that day, the day before in UTC.
        visible.add(self.event(reading, "notes_changed", self.at(0, 0, 30), source="patch", **{"from": "", "to": "메모"}))

        series = MediaItem.objects.create(media_type="tv", title="회차를 기록한 드라마")
        watched = tv_season(self.user, series, 1, status="completed", finished_on=self.today - timedelta(days=3))
        # Its dated watches stand for it, so it has no finishing-day activity and its status change counts.
        EpisodeWatch.objects.create(entry=watched, episode_number=1, watched_at=self.at(3, 23))
        visible.add(self.event(watched, "status_changed", self.at(3, 23, 30), source="patch", **{"from": "in_progress", "to": "completed"}))

        undated = MediaItem.objects.create(media_type="movie", title="날짜를 모르는 영화")
        TrackingEntry.objects.create(user=self.user, media=undated, status="completed", finished_on_unknown=True)

        # Today's first moment, so a watch is never ahead of now whenever the tests run.
        others = TrackingEntry.objects.create(user=self.other_user, media=book, progress=1)
        self.event(others, "progress_changed", self.at(0, 0), source="patch", **{"from": 0, "to": 1})
        EpisodeWatch.objects.create(
            entry=tv_season(self.other_user, series, 1),
            episode_number=1,
            watched_at=self.at(0, 0),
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
        moment = self.at(1, 21)
        for season_number in (1, 2):
            season = tv_season(self.user, series, season_number)
            for number in (1, 2):
                EpisodeWatch.objects.create(entry=season, episode_number=number, watched_at=moment)

        activity = self.client.get("/api/media/stats/activity").json()
        records = self.client.get("/api/media/timeline").json()["records"]

        self.assertEqual(activity["total_count"], 2)
        self.assertEqual(len({record["activity_key"] for record in records}), 2)

    def test_month_headings_count_the_timeline_records_of_each_month(self):
        self.build_scenario()
        # Just after midnight on the 1st in the server's zone is still the previous month in UTC. Last month's 1st
        # has passed at any hour the test runs; a watch can never be ahead of now.
        first_of_month = (self.today - (self.today.replace(day=1) - timedelta(days=1)).replace(day=1)).days
        boundary = tv_season(self.user, MediaItem.objects.create(media_type="tv", title="월초에 본 드라마"), 1, progress=1)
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

class StatsRecords:
    client_class = CatalogClient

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


class StatsSummaryTests(StatsRecords, TestCase):
    """The stats screen counts each work once by its latest record, and scores by the latest record with one."""

    def test_summary_counts_works_by_their_latest_record_and_scores_by_the_latest_scored_one(self):
        movie = self.work("movie", "다시 보는 중인 영화", 120)
        self.record(movie, playthrough=1, status="completed", score=8, progress=1)
        self.record(movie, playthrough=2, status="in_progress", progress=0)
        anime = self.work("anime", "다시 매긴 애니", 24)
        self.record(anime, playthrough=1, status="completed", score=6, progress=12)
        rescored = self.record(anime, playthrough=2, status="completed", score=9, progress=12)
        series = self.work("tv", "시즌별로 본 드라마", 50)
        watching = self.record(series, status="in_progress", score=7)
        self.record(series, parent_entry=watching, season_number=1, status="completed", score=7, progress=10)
        self.record(series, parent_entry=watching, season_number=2, status="in_progress", progress=4)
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

        def ranking(**params):
            page = self.client.get("/api/media/stats/ranking", params).json()
            return [(row["record"]["id"], row["score"]) for row in page["items"]], page["total"], page["next_offset"]

        everything = [(rescored.id, 9), (played.id, 8.5), (movie_first.id, 8), (watching.id, 7), (drawn.id, 5)]
        self.assertEqual(ranking(), (everything, 5, None))
        self.assertEqual(ranking(limit=2), (everything[:2], 5, 2))
        self.assertEqual(ranking(offset=4, limit=2), (everything[4:], 5, None))
        # A category by the work's own, as the distribution counts it.
        self.assertEqual(ranking(category="manga"), ([(drawn.id, 5)], 1, None))
        self.assertEqual(ranking(category="book"), ([], 0, None))

    def test_summary_categories_are_the_library_rows_categories(self):
        # The record's own choice wins, then the work's automatic category, then its media type.
        comic = MediaItem.objects.create(media_type="book", title="만화로 나온 책", primary_provider="yes24", primary_provider_id="1",
                                         metadata={"raw": {"goodsType": "만화"}})
        self.record(comic, status="completed")
        pinned = MediaItem.objects.create(media_type="book", title="게임으로 지정한 책", primary_provider="yes24", primary_provider_id="2",
                                          metadata={"raw": {"goodsType": "만화"}})
        self.record(pinned, library_category="game")
        self.record(self.work("movie", "분류가 없는 영화"))

        rows = library_list(self.client, self.user)
        summary = self.client.get("/api/media/stats/summary").json()

        library = sorted((row["item"]["classification"]["effective"], row["status"]) for row in rows)
        self.assertEqual(library, [("game", "planned"), ("manga", "completed"), ("movie", "planned")])
        self.assertEqual(sorted((row["category"], row["status"]) for row in summary["status_counts"]), library)

    def test_an_empty_library_has_no_average(self):
        summary = self.client.get("/api/media/stats/summary").json()

        self.assertEqual(
            summary,
            {"work_count": 0, "completed_count": 0, "average_score": None, "recorded_minutes": 0,
             "status_counts": [], "score_distribution": []},
        )


@override_settings(TIME_ZONE="Asia/Seoul")
class ReplayTests(StatsRecords, TestCase):
    """Replay looks back on what happened in a year, not on the library as it is now."""

    def at(self, day, hour=21):
        return timezone.make_aware(datetime.combine(day, time(hour)), timezone.get_current_timezone())

    def change(self, entry, occurred_on, before, after, source="patch", origin="user"):
        event = TrackingEvent.objects.create(
            entry=entry, kind="progress_changed", payload={"from": before, "to": after, "source": source}, origin=origin,
        )
        TrackingEvent.objects.filter(pk=event.pk).update(occurred_at=self.at(occurred_on))

    def test_replay_counts_what_was_finished_started_and_made_in_the_year(self):
        # A film added as watched counts all of it on its finishing day; one finished the year before does not count.
        watched = self.record(self.work("movie", "올해 본 영화", 120), status="completed", progress=1, total=1, score=8, finished_on=date(2025, 3, 1))
        self.record(self.work("movie", "작년에 본 영화", 100), status="completed", progress=1, total=1, score=10, finished_on=date(2024, 5, 1))
        # Changes count by the day they were made, never below nothing for one record; metadata updates are not the user's.
        anime = self.record(self.work("anime", "해를 넘긴 애니", 24), status="in_progress", progress=6)
        self.change(anime, date(2024, 12, 31), 0, 3)
        self.change(anime, date(2025, 1, 5), 3, 7)
        self.change(anime, date(2025, 3, 1), 7, 6)
        self.change(anime, date(2025, 4, 1), 6, 12, source="metadata_sync", origin="provider")
        rewound = self.record(self.work("anime", "되감은 애니", 24), status="in_progress", progress=4)
        self.change(rewound, date(2024, 6, 1), 0, 10)
        self.change(rewound, date(2025, 1, 10), 10, 4)
        # A TV season counts its dated watches in the year.
        series = self.work("tv", "시즌으로 본 드라마", 50)
        parent = self.record(series, status="completed", finished_on=date(2025, 4, 2))
        season = self.record(series, parent_entry=parent, season_number=1, status="completed", finished_on=date(2025, 4, 2))
        for number, day in ((1, date(2025, 4, 1)), (2, date(2025, 4, 2)), (3, date(2024, 12, 30))):
            EpisodeWatch.objects.create(entry=season, episode_number=number, watched_at=self.at(day))
        EpisodeWatch.objects.create(entry=season, episode_number=4, watched_at_unknown=True)
        # Progress a record was added with, before Plot knew of it, is left out.
        self.record(self.work("book", "읽던 책", None), status="in_progress", progress=100, started_on=date(2025, 1, 3))
        game = self.record(self.work("game", "올해 한 게임"), status="in_progress", progress=10, started_on=date(2025, 5, 5))
        self.change(game, date(2025, 5, 5), 0, 10)
        read = self.record(self.work("book", "올해 다 읽은 책"), status="completed", progress=300, total=300, score=9, finished_on=date(2025, 8, 1))
        self.change(read, date(2025, 8, 1), 0, 300)
        self.record(self.work("book", "언제 다 읽었는지 모르는 책"), status="completed", finished_on_unknown=True, score=3)
        other = get_user_model().objects.create_user(username="replay-other")
        TrackingEntry.objects.create(user=other, media=MediaItem.objects.get(title="올해 본 영화"), status="completed", finished_on=date(2025, 3, 1))

        replay = self.client.get("/api/media/stats/replay", {"year": 2025}).json()

        self.assertEqual((replay["year"], replay["start_date"], replay["end_date"]), (2025, "2025-01-01", "2025-12-31"))
        self.assertEqual(replay["completed_count"], 3)
        self.assertEqual(
            {row["unit"]: row["amount"] for row in replay["progress"]}, {"item": 1, "episode": 5, "hour": 10, "page": 300},
        )
        # Film 120 + anime 3 × 24 + season 2 × 50; game hours and pages are not counted.
        self.assertEqual(replay["recorded_minutes"], 292)
        # The works finished in the year, by their scores now.
        self.assertEqual(replay["average_score"], 8.5)
        self.assertEqual(replay["versus"]["score_counts"], [{"score_point": 8, "count": 1}, {"score_point": 9, "count": 1}])
        # The year before, counted the same way: last year's film, the anime's first three, the rewound one's ten,
        # one dated watch; four days of activity.
        self.assertEqual(replay["previous"], {"completed_count": 1, "recorded_minutes": 100 + 3 * 24 + 10 * 24 + 50, "active_days": 4})
        self.assertEqual([row["month"] for row in replay["months"]], [f"2025-{month:02d}" for month in range(1, 13)])
        self.assertEqual(replay["months"][3]["episode_count"], 2)
        # The days with activity, earliest first, and nothing else.
        days = replay["activity"]["days"]
        self.assertEqual(([day["date"] for day in days], sum(day["count"] for day in days)), (sorted(day["date"] for day in days), replay["activity"]["total_count"]))
        self.assertTrue(days and all(day["count"] > 0 for day in days))
        self.assertEqual(replay["years"], sorted({timezone.localdate().year, 2025, 2024}, reverse=True))

    def test_a_season_finished_counts_its_series_in_the_categories(self):
        # The series goes on; only its first season was finished in the year.
        going = self.work("tv", "계속되는 드라마", 60)
        parent = self.record(going, status="in_progress", progress=10, started_on=date(2025, 1, 10))
        self.record(going, parent_entry=parent, season_number=1, status="completed", progress=10, finished_on=date(2025, 2, 1))
        # A series kept under another category keeps it for its seasons.
        kept = self.work("tv", "애니 칸에 둔 시리즈", 24)
        whole = self.record(kept, status="completed", progress=12, library_category="anime", started_on=date(2025, 2, 1), finished_on=date(2025, 3, 1))
        self.record(kept, parent_entry=whole, season_number=1, status="completed", progress=12, finished_on=date(2025, 3, 1))

        replay = self.client.get("/api/media/stats/replay", {"year": 2025}).json()

        self.assertEqual(replay["completed_count"], 2)
        self.assertEqual({row["key"]: row["count"] for row in replay["taste"]["categories"]}, {"anime": 1, "tv": 1})

    def test_works_scored_ten_go_by_when_they_were_finished_in_the_year(self):
        # Scored ten when first watched in 2022, and watched again late in the year without a score.
        again = self.work("movie", "다시 본 10점 영화", 100)
        self.record(again, status="completed", progress=1, total=1, score=10, finished_on=date(2022, 5, 1))
        self.record(again, playthrough=2, status="completed", progress=1, total=1, finished_on=date(2025, 8, 1))
        first = self.work("movie", "봄에 본 10점 영화", 100)
        self.record(first, status="completed", progress=1, total=1, score=10, finished_on=date(2025, 3, 1))

        replay = self.client.get("/api/media/stats/replay", {"year": 2025}).json()

        self.assertEqual(replay["versus"]["perfect"], [first.id, again.id])

    def test_record_piles_put_the_best_liked_and_the_latest_dropped_first(self):
        def rewatch(title, finished_on, score=None):
            media = self.work("movie", title, 100)
            self.record(media, status="completed", progress=1, total=1, finished_on=date(2023, 1, 1))
            self.record(media, playthrough=2, status="completed", progress=1, total=1, score=score, finished_on=finished_on)
            return media

        early_unscored = rewatch("먼저 다시 본 영화", date(2025, 2, 1))
        liked = rewatch("가장 좋아한 영화", date(2025, 9, 1), score=10)
        fine = rewatch("괜찮았던 영화", date(2025, 3, 1), score=7)
        dropped = []
        for title, day in (("먼저 그만둔 드라마", date(2025, 3, 1)), ("나중에 그만둔 드라마", date(2025, 8, 1))):
            entry = self.record(self.work("tv", title), status="dropped")
            self.event(entry, "status_changed", day, **{"from": "in_progress", "to": "dropped", "source": "patch"})
            dropped.append(entry.media_id)

        highlights = self.client.get("/api/media/stats/replay", {"year": 2025}).json()["highlights"]

        # Highest scored first; one without a score after the scored, by when it was finished.
        self.assertEqual([row["media_id"] for row in highlights["rewatched"]], [liked.id, fine.id, early_unscored.id])
        self.assertEqual(highlights["dropped"], [dropped[1], dropped[0]])

    def test_what_is_not_time_spent_or_not_a_change_is_left_out(self):
        # Only added to the list in the year: activity, but not a work the year was spent on.
        wished = self.work("movie", "추가만 한 영화")
        MediaItem.objects.filter(pk=wished.pk).update(release_year=1950)
        MediaFacet.objects.create(media=wished, kind="genre", key="추가만 한 장르")
        listed = self.record(wished, status="planned")
        self.event(listed, "created", date(2025, 2, 1), **{"from": None, "to": {"status": "planned"}, "source": "create"})
        # Ten episodes typed in at once save ten watches at one moment: catching up, not a binge.
        series = self.work("tv", "한 번에 올린 드라마", 50)
        parent = self.record(series, status="in_progress")
        season = self.record(series, parent_entry=parent, season_number=1, status="in_progress", progress=10)
        for number in range(1, 11):
            EpisodeWatch.objects.create(entry=season, episode_number=number, watched_at=self.at(date(2025, 3, 1)))
        # Added months before it came out and watched three weeks after: waiting for it, not putting it off.
        upcoming = self.work("movie", "공개 전에 담은 영화", 100)
        MediaItem.objects.filter(pk=upcoming.pk).update(release_date="2025-03-20")
        early = self.record(upcoming, status="completed", progress=1, total=1, finished_on=date(2025, 4, 10))
        TrackingEntry.objects.filter(pk=early.pk).update(created_at=self.at(date(2025, 1, 2)))
        self.event(early, "created", date(2025, 1, 2), **{"from": None, "to": {"status": "planned"}, "source": "create"})
        # Half a point is a correction; ten days on the list is not a wait.
        film = self.work("movie", "고쳐 매긴 영화", 100)
        scored = self.record(film, status="completed", progress=1, total=1, score=8, finished_on=date(2025, 4, 10))
        TrackingEntry.objects.filter(pk=scored.pk).update(created_at=self.at(date(2025, 3, 31)))
        self.event(scored, "created", date(2025, 3, 31), **{"from": None, "to": {"status": "planned"}, "source": "create"})
        self.event(scored, "score_changed", date(2025, 4, 11), **{"from": 7.5, "to": 8, "source": "patch"})

        replay = self.client.get("/api/media/stats/replay", {"year": 2025}).json()

        self.assertNotIn("추가만 한 장르", [row["key"] for row in replay["taste"]["genres"]])
        self.assertIsNone(replay["eras"]["oldest"])
        self.assertNotEqual(replay["months"][1]["media_id"], wished.id)
        highlights = replay["highlights"]
        self.assertEqual((highlights["binge"], highlights["change_of_heart"], highlights["longest_wait"]), (None, None, None))

    def test_seasons_saved_at_one_moment_are_one_watch_each(self):
        # Three seasons of one work, each with two episodes typed in at the same moment: one watch a season, as the
        # timeline counts them, so three in the day.
        series = self.work("tv", "시즌 셋을 함께 올린 드라마", 50)
        for number in (1, 2, 3):
            season = tv_season(self.user, series, number, status="in_progress", progress=2)
            for episode in (1, 2):
                EpisodeWatch.objects.create(entry=season, episode_number=episode, watched_at=self.at(date(2025, 5, 1)))

        replay = self.client.get("/api/media/stats/replay", {"year": 2025}).json()

        self.assertEqual(replay["highlights"]["binge"], {"media_id": series.id, "date": "2025-05-01", "episodes": 3})

    def test_a_release_date_that_is_no_day_is_read_as_unknown(self):
        # Stored as given; a day that does not exist leaves the wait to run from adding the work.
        film = self.work("movie", "날짜가 틀린 영화", 100)
        MediaItem.objects.filter(pk=film.pk).update(release_date="2025-02-30", release_year=2025)
        entry = self.record(film, status="completed", progress=1, total=1, finished_on=date(2025, 4, 10))
        TrackingEntry.objects.filter(pk=entry.pk).update(created_at=self.at(date(2025, 1, 2)))
        self.event(entry, "created", date(2025, 1, 2), **{"from": None, "to": {"status": "planned"}, "source": "create"})

        response = self.client.get("/api/media/stats/replay", {"year": 2025})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["highlights"]["longest_wait"], {"media_id": film.id, "days": 98})
        self.assertIsNone(response.json()["eras"]["quickest_new"])

    def test_replay_tells_the_work_most_time_went_to_recording_hours_and_categories(self):
        film = self.work("movie", "짧은 영화", 90)
        self.record(film, status="completed", progress=1, total=1, score=10, started_on=date(2025, 3, 1), finished_on=date(2025, 3, 1))
        anime = self.work("anime", "스물네 분짜리 애니", 24)
        watching = self.record(anime, status="completed", progress=50, total=50, started_on=date(2025, 2, 1), finished_on=date(2025, 3, 10))
        # A TV series record follows its season; the season is not a work of its own.
        series = self.work("tv", "한 시간짜리 드라마", 60)
        parent = self.record(series, status="completed", progress=60, started_on=date(2025, 2, 20), finished_on=date(2025, 3, 5))
        self.record(series, parent_entry=parent, season_number=1, status="completed", progress=60, finished_on=date(2025, 3, 5))
        # A book has no length to watch.
        self.record(self.work("book", "읽은 책"), status="completed", progress=300, started_on=date(2025, 2, 25), finished_on=date(2025, 3, 2))
        for title in ("작년 영화 하나", "작년 영화 둘"):
            self.record(self.work("movie", title, 100), status="completed", progress=1, finished_on=date(2024, 6, 1))
        # Two evenings at nine, the first caught up twice within minutes, and one morning at ten.
        for moment in (self.at(date(2025, 4, 1)), self.at(date(2025, 4, 1)) + timedelta(minutes=5), self.at(date(2025, 4, 2)), self.at(date(2025, 4, 3), 10)):
            event = TrackingEvent.objects.create(entry=watching, kind="score_changed", payload={"from": None, "to": 8, "source": "patch"})
            TrackingEvent.objects.filter(pk=event.pk).update(occurred_at=moment)

        replay = self.client.get("/api/media/stats/replay", {"year": 2025}).json()

        highlights = replay["highlights"]
        # Time is the progress made in the year: the anime's fifty episodes. The TV season has no dated watches, so it
        # has no time in the year, however long the series.
        self.assertEqual(highlights["most_time"], {"media_id": anime.id, "minutes": 1200, "amount": 50, "unit": "episode"})
        self.assertEqual(replay["activity"]["hours"], [0] * 10 + [1] + [0] * 10 + [2] + [0] * 2)
        self.assertEqual(replay["versus"]["perfect"], [film.id])
        # Two films last year are too few to set this year beside; four categories alike are no one category's year.
        self.assertEqual(replay["taste"]["categories"], [
            {"key": "movie", "count": 1, "previous_count": None},
            {"key": "anime", "count": 1, "previous_count": None},
            {"key": "book", "count": 1, "previous_count": None},
            {"key": "tv", "count": 1, "previous_count": None},
        ])
        self.assertEqual(replay["taste"]["category_trend"], {"kind": "spread", "key": None, "previous_key": None})
        # Three hours recorded are too few to tell when the year was mostly recorded.
        self.assertIsNone(replay["activity"]["peak_hour"])

    def test_later_edits_leave_a_past_years_progress_as_it_was(self):
        # Read through in 2024 as added, then corrected down just after the new year began in the server's zone.
        read = self.record(self.work("book", "다 읽고 고친 책"), status="completed", progress=280, total=280, finished_on=date(2024, 5, 1))
        event = TrackingEvent.objects.create(entry=read, kind="progress_changed", payload={"from": 300, "to": 280, "source": "patch"})
        TrackingEvent.objects.filter(pk=event.pk).update(occurred_at=self.at(date(2025, 1, 1), hour=0))

        past = self.client.get("/api/media/stats/replay", {"year": 2024}).json()
        now = self.client.get("/api/media/stats/replay", {"year": 2025}).json()

        self.assertEqual(past["progress"], [{"unit": "page", "amount": 300}])
        # Going back is not progress made.
        self.assertEqual(now["progress"], [])

    def event(self, entry, kind, occurred_on, **payload):
        event = TrackingEvent.objects.create(entry=entry, kind=kind, payload=payload)
        TrackingEvent.objects.filter(pk=event.pk).update(occurred_at=self.at(occurred_on))

    def a_year_of_records(self):
        """One year's records worth a card each, and the replay of that year."""
        def work(media_type, title, *, released=None, provider_score=None, season="", facets=()):
            media = self.work(media_type, title)
            MediaItem.objects.filter(pk=media.pk).update(release_year=released, average_score=provider_score, season=season)
            MediaFacet.objects.bulk_create(MediaFacet(media=media, kind=kind, key=key) for kind, key in facets)
            return media

        self.old_film = old_film = work("movie", "오래된 영화", released=1988, provider_score=7.0, facets=[("genre", "드라마"), ("creator", "감독 갑")])
        self.record(old_film, status="completed", progress=1, total=1, score=10, started_on=date(2025, 1, 4), finished_on=date(2025, 1, 4))
        self.binged = binged = work("anime", "하루에 본 애니", released=2025, provider_score=8.0, season="SPRING", facets=[("genre", "드라마"), ("studio", "스튜디오 을")])
        MediaItem.objects.filter(pk=binged.pk).update(release_date="2025-04-10")
        binge = self.record(binged, status="completed", progress=12, total=12, score=6, started_on=date(2025, 4, 10), finished_on=date(2025, 4, 10))
        # Counted up episode by episode in a day, which a typed-in jump would not count as.
        for episode in range(12):
            self.change(binge, date(2025, 4, 10), episode, episode + 1, source="progress_adjustment")
        self.caught_up = caught_up = self.record(work("anime", "따라잡은 애니", released=2024), status="in_progress", progress=30)
        self.change(caught_up, date(2025, 5, 1), 0, 30)
        self.event(binge, "score_changed", date(2025, 4, 20), **{"from": 9, "to": 6, "source": "patch"})
        self.slow = slow = work("book", "오래 읽은 책", released=2020, facets=[("genre", "판타지")])
        long_read = self.record(slow, status="completed", progress=300, total=300, started_on=date(2025, 2, 1), finished_on=date(2025, 9, 1))
        self.change(long_read, date(2025, 2, 1), 0, 100)
        self.change(long_read, date(2025, 9, 1), 100, 300)
        self.again = again = work("movie", "다시 본 영화", released=2010)
        self.record(again, status="completed", progress=1, total=1, finished_on=date(2023, 1, 1))
        self.record(again, playthrough=2, status="completed", progress=1, total=1, finished_on=date(2025, 12, 20))
        self.quit = quit = work("tv", "하차한 드라마", released=2024)
        dropped = self.record(quit, status="dropped")
        self.event(dropped, "status_changed", date(2025, 6, 1), **{"from": "in_progress", "to": "dropped", "source": "patch"})
        # Wished for a year before it was watched.
        self.wished = wished = work("movie", "묵혀 둔 영화", released=2019)
        waited = self.record(wished, status="completed", progress=1, total=1, finished_on=date(2025, 3, 1))
        TrackingEntry.objects.filter(pk=waited.pk).update(created_at=self.at(date(2024, 3, 1)))
        self.event(waited, "created", date(2024, 3, 1), **{"from": None, "to": {"status": "planned"}, "source": "create"})
        # Two playthroughs of one game add up past a longer single one.
        self.game = game = work("game", "올해 한 게임")
        first_run = self.record(game, status="completed", progress=30, finished_on=date(2025, 4, 11))
        self.change(first_run, date(2025, 4, 11), 0, 30)
        played = self.record(game, playthrough=2, status="in_progress", progress=30)
        self.change(played, date(2025, 6, 2), 0, 30)
        single = self.record(work("game", "한 번 한 게임"), status="completed", progress=40, finished_on=date(2025, 4, 12))
        self.change(single, date(2025, 4, 12), 0, 40)

        return self.client.get("/api/media/stats/replay", {"year": 2025}).json()

    def test_replay_names_the_top_works_and_each_months_work(self):
        replay = self.a_year_of_records()
        self.assertEqual([row["media_id"] for row in replay["top_works"]][:2], [self.binged.id, self.slow.id])
        # A month's work is one the month was spent on: in June the game played, not the drama only marked dropped.
        self.assertEqual(
            [row["media_id"] for row in replay["months"]],
            [self.old_film.id, self.slow.id, self.wished.id, self.binged.id, self.caught_up.media_id, self.game.id, None, None, self.slow.id, None, None, self.again.id],
        )

    def test_replay_highlights_the_years_standout_records(self):
        replay = self.a_year_of_records()
        highlights = replay["highlights"]
        self.assertEqual((highlights["first_finished"]["media_id"], highlights["last_finished"]["media_id"]), (self.old_film.id, self.again.id))
        # A film is done in a day, so the quickest is the anime watched in one.
        self.assertEqual(highlights["quickest"], {"media_id": self.binged.id, "days": 1, "amount": 12, "unit": "episode"})
        self.assertEqual(highlights["longest"], {"media_id": self.slow.id, "days": 213})
        self.assertEqual(highlights["longest_wait"], {"media_id": self.wished.id, "days": 365})
        # First seen in 2023, before this playthrough.
        self.assertEqual(highlights["rewatched"], [{"media_id": self.again.id, "playthrough": 2, "first_year": 2023}])
        self.assertEqual(highlights["reunion"], {"media_id": self.again.id, "first_year": 2023})
        self.assertEqual(highlights["dropped"], [self.quit.id])
        self.assertEqual(highlights["change_of_heart"], {"media_id": self.binged.id, "before": 9, "after": 6})
        self.assertEqual(highlights["longest_game"], {"media_id": self.game.id, "hours": 60})
        self.assertEqual(highlights["busiest_month"], "2025-04")
        self.assertEqual(highlights["binge"], {"media_id": self.binged.id, "date": "2025-04-10", "episodes": 12})

    def test_a_tv_work_is_watched_again_only_when_one_of_its_regular_seasons_is(self):
        def series(title, *seasons):
            media = self.work("tv", title)
            parent = self.record(media, status="in_progress")
            for number, playthrough, finished_on in seasons:
                self.record(
                    media, parent_entry=parent, season_number=number, playthrough=playthrough, status="completed",
                    finished_on=finished_on,
                )
            return media

        # A new season, and a special seen again, are not the work watched again.
        series("새 시즌을 본 드라마", (1, 1, date(2024, 3, 1)), (2, 1, date(2025, 3, 1)))
        series("스페셜을 다시 본 드라마", (1, 1, date(2024, 3, 1)), (0, 1, date(2024, 4, 1)), (0, 2, date(2025, 4, 1)))
        # Season 2 again: first seen when season 2 was, not when season 1 was.
        again = series("시즌 2를 다시 본 드라마", (1, 1, date(2021, 3, 1)), (2, 1, date(2024, 3, 1)), (2, 2, date(2025, 5, 1)))

        highlights = self.client.get("/api/media/stats/replay", {"year": 2025}).json()["highlights"]

        self.assertEqual(highlights["rewatched"], [{"media_id": again.id, "playthrough": 2, "first_year": 2024}])
        self.assertEqual(highlights["reunion"], {"media_id": again.id, "first_year": 2024})

    def test_too_few_provider_scores_give_no_comparison(self):
        replay = self.a_year_of_records()
        # Two works with a provider score are too few to say the user is kinder or harsher than everyone.
        versus = replay["versus"]
        self.assertEqual((versus["average_gap"], versus["gaps"]), (None, []))

    def test_replay_places_the_years_works_by_their_release(self):
        replay = self.a_year_of_records()
        eras = replay["eras"]
        # The dropped drama was not watched in the year, so it is none of the year's works.
        self.assertEqual((eras["new_count"], eras["old_count"]), (1, 5))
        self.assertEqual(eras["oldest"], {"media_id": self.old_film.id, "release_year": 1988})
        self.assertEqual(eras["anime_seasons"], [{"season": "SPRING", "count": 1}])
        self.assertEqual([row["year"] for row in eras["release_years"]], [1988, 2010, 2019, 2020, 2024, 2025])
        # Watched the day it came out.
        self.assertEqual(eras["quickest_new"], {"media_id": self.binged.id, "days": 0})
        self.assertEqual([row["count"] for row in eras["release_years"]][-2:], [1, 1])

    def test_replay_tells_the_years_taste(self):
        replay = self.a_year_of_records()
        self.assertEqual(replay["taste"]["genres"][0], {"key": "드라마", "count": 2})
        self.assertEqual(replay["taste"]["studios"], [{"key": "스튜디오 을", "count": 1}])
        # The first genre's works, highest scored first: the old film's ten before the anime's six, watched more as it was.
        self.assertEqual(replay["taste"]["leader_works"], {"genres": [self.old_film.id, self.binged.id], "studios": [self.binged.id], "creators": [self.old_film.id], "sources": []})
        # Nothing known before the year had a genre yet.
        self.assertEqual(replay["taste"]["new_genres"], ["드라마", "판타지"])

    def test_replay_gives_a_library_row_for_each_work_it_names(self):
        replay = self.a_year_of_records()
        highlights, eras, taste = replay["highlights"], replay["eras"], replay["taste"]
        named = {
            *(row["media_id"] for row in replay["top_works"]), *(row["media_id"] for row in replay["months"]),
            *(highlights[key]["media_id"] for key in ("first_finished", "last_finished", "quickest", "longest", "longest_wait",
                                                      "change_of_heart", "longest_game", "binge")),
            *(row["media_id"] for row in highlights["rewatched"]), *highlights["dropped"], *replay["versus"]["perfect"],
            eras["oldest"]["media_id"], eras["quickest_new"]["media_id"], *taste["leader_works"]["genres"],
            *replay["still_going"],
        } - {None}

        rows = {row["item"]["id"]: row for row in replay["works"]}

        self.assertEqual(set(rows), named)
        # A work watched twice is drawn by its latest playthrough.
        self.assertEqual(rows[self.again.id]["scope"]["playthrough"], 2)

    def test_works_are_named_by_their_media_id_or_in_a_list_of_works(self):
        replay = {
            "years": [2025], "months": [{"media_id": None, "activity_count": 3}], "activity": {"hours": [7, 7]},
            "highlights": {"quickest": {"media_id": 1, "days": 2}, "dropped": [2]}, "versus": {"perfect": [3]},
            "taste": {"genres": [{"key": "드라마", "count": 4}], "leader_works": {"genres": [4], "studios": [5]}}, "still_going": [6],
        }

        self.assertEqual(set(_named_works(replay)), {1, 2, 3, 4, 5, 6})

    def test_a_series_is_drawn_by_its_latest_playthrough_and_the_first_record_among_equals(self):
        def series(title, *seasons):
            media = self.work("tv", title)
            parent = self.record(media, status="in_progress")
            records = [self.record(media, parent_entry=parent, season_number=number, playthrough=playthrough, status="completed",
                                   finished_on=date(2025, 5, 1)) for number, playthrough in seasons]
            return media, parent, records

        once, parent, _ = series("한 번 본 드라마", (1, 1))
        twice, _, (_, again) = series("다시 본 드라마", (1, 1), (1, 2))

        rows = {row["item"]["id"]: row["id"] for row in self.client.get("/api/media/stats/replay", {"year": 2025}).json()["works"]}

        self.assertEqual((rows[once.id], rows[twice.id]), (parent.id, again.id))

    def test_replay_lists_what_is_still_going(self):
        replay = self.a_year_of_records()
        self.assertEqual(sorted(replay["still_going"]), sorted([self.game.id, self.caught_up.media_id]))
        self.assertEqual(replay["lists"], {"count": 0, "first": []})

    def test_the_palette_weighs_the_top_works_by_activity_and_score(self):
        def watched(title, color, activities, score=None, revision="r1"):
            media = self.work("movie", title)
            MediaItem.objects.filter(pk=media.pk).update(poster_point_color=color, poster_point_color_revision=revision)
            entry = self.record(media, status="in_progress", score=score)
            for index in range(activities):
                self.change(entry, date(2025, 1, 1) + timedelta(days=index), index, index + 1)
            return media

        with patch("apps.media.replay.stored_media_point_color", side_effect=lambda media, kind, url: media.poster_point_color if media.poster_point_color_revision == "r1" else ""):
            # Spent on far more than the rest, so it counts only up to twice their median.
            watched("많이 본 작품", "#AA0000", 40, score=10)
            watched("평점 낮은 작품", "#00aa00", 4, score=2)
            watched("평점 없는 작품", "#0000aa", 4)
            # A color taken from a poster the work no longer has is not used.
            watched("포스터가 바뀐 작품", "#999999", 3, revision="old")
            # The user's own poster has its own color.
            mine = watched("직접 고른 포스터", "#555555", 2, score=8)
            UserMediaArtwork.objects.create(user=self.user, media=mine, poster_revision="custom", poster_point_color="#123456")

            replay = self.client.get("/api/media/stats/replay", {"year": 2025}).json()

        # The median is 4, so 40 counts as 8: weights are 8/8 × 1, 4/8 × 0.8, 4/8 × 0.875 and 2/8 × 0.95 (floored at 0.3).
        self.assertEqual(
            [(row["color"], row["weight"]) for row in replay["palette"]],
            [("#aa0000", 1.0), ("#0000aa", 0.44), ("#00aa00", 0.4), ("#123456", 0.3)],
        )

    def test_a_year_without_records_is_empty(self):
        replay = self.client.get("/api/media/stats/replay", {"year": 2019}).json()

        self.assertEqual((replay["completed_count"], replay["recorded_minutes"], replay["progress"], replay["average_score"]), (0, 0, [], None))
        self.assertEqual(replay["activity"]["longest_streak"], 0)
        self.assertEqual(replay["years"], [timezone.localdate().year])

    def test_the_quickest_new_release_counts_only_days_within_the_year(self):
        # Wished for in the year it came out, started only the next: that year got to it never, not 310 days on.
        wished = self.work("anime", "해를 넘겨 본 신작")
        MediaItem.objects.filter(pk=wished.pk).update(release_year=2025, release_date="2025-03-01")
        entry = self.record(wished, status="in_progress", progress=1, started_on=date(2026, 1, 5))
        self.event(entry, "created", date(2025, 3, 2), **{"from": None, "to": {"status": "planned"}, "source": "create"})

        self.assertIsNone(self.client.get("/api/media/stats/replay", {"year": 2025}).json()["eras"]["quickest_new"])

    def test_lists_made_in_the_year_keep_their_own_ids(self):
        # Titles may repeat, so each list is named with its ID.
        made = [MediaList.objects.create(user=self.user, title="다시 볼 것") for _ in range(2)]
        MediaList.objects.filter(pk__in=[made_list.pk for made_list in made]).update(created_at=self.at(date(2025, 5, 1)))

        lists = self.client.get("/api/media/stats/replay", {"year": 2025}).json()["lists"]

        self.assertEqual(lists, {"count": 2, "first": [{"id": made_list.id, "title": "다시 볼 것"} for made_list in made]})

    def test_a_work_dropped_twice_in_the_year_counts_once(self):
        entry = self.record(self.work("tv", "두 번 하차한 드라마"), status="dropped")
        for day in (date(2025, 3, 1), date(2025, 9, 1)):
            self.event(entry, "status_changed", day, **{"from": "in_progress", "to": "dropped", "source": "patch"})

        dropped = self.client.get("/api/media/stats/replay", {"year": 2025}).json()["highlights"]["dropped"]

        self.assertEqual(dropped, [entry.media_id])

    def test_a_year_with_only_a_list_made_can_be_chosen(self):
        made = MediaList.objects.create(user=self.user, title="그해 만든 리스트")
        MediaList.objects.filter(pk=made.pk).update(created_at=self.at(date(2023, 6, 1)))

        self.assertIn(2023, self.client.get("/api/media/stats/replay", {"year": 2025}).json()["years"])

    def test_works_released_after_the_year_are_not_its_oldest(self):
        def released(title, year):
            media = self.work("movie", title)
            MediaItem.objects.filter(pk=media.pk).update(release_year=year)
            return media

        old = released("그해 본 옛날 영화", 1999)
        self.record(old, status="completed", progress=1, total=1, finished_on=date(2020, 5, 1))
        # Its release moved to a later year after it was watched.
        self.record(released("나중에 공개로 바뀐 영화", 2025), status="completed", progress=1, total=1, finished_on=date(2020, 6, 1))

        eras = self.client.get("/api/media/stats/replay", {"year": 2020}).json()["eras"]

        self.assertEqual(eras["oldest"], {"media_id": old.id, "release_year": 1999})

    def test_replay_needs_a_year_it_can_count(self):
        # The day after 9999 cannot be counted to.
        for query in ({}, {"year": 0}, {"year": 9999}, {"year": "올해"}):
            with self.subTest(query=query):
                self.assertEqual(self.client.get("/api/media/stats/replay", query).status_code, 422)

    def test_a_category_grows_by_its_share_and_by_works_both(self):
        before = Counter(anime=5, tv=1)
        # Films went from none to two of eight: a quarter more. The book, one work, is not counted.
        self.assertEqual(_grown_category(Counter(anime=4, movie=2, tv=1, book=1), before), "movie")
        # Two more films among fifty finished moved the share by less than five points.
        self.assertIsNone(_grown_category(Counter(anime=47, movie=2, tv=1), Counter(anime=6)))
        self.assertIsNone(_grown_category(Counter(anime=4), Counter()))

    def test_scores_are_set_beside_everyone_elses_from_five_works(self):
        gaps = [(10, 7.0), (6, 8.0), (8, 8.0), (9, 8.5), (7, 6.0)]
        works = []
        for number, (score, provider) in enumerate(gaps):
            media = self.work("movie", f"비교한 영화 {number}", 100)
            MediaItem.objects.filter(pk=media.pk).update(average_score=provider)
            self.record(media, status="completed", progress=1, total=1, score=score, finished_on=date(2025, 3, number + 1))
            works.append(media)

        versus = self.client.get("/api/media/stats/replay", {"year": 2025}).json()["versus"]

        # Kinder by 3, 1 and 0.5, harsher by 2: kinder by half a point on average; widest first.
        self.assertEqual(versus["average_gap"], 0.5)
        self.assertEqual([gap["media_id"] for gap in versus["gaps"]], [works[0].id, works[1].id, works[4].id, works[3].id, works[2].id])

    def test_the_categories_say_how_the_year_differs_from_the_one_before(self):
        def trend(now, before=None):
            return _category_trend(Counter(now), before and Counter(before))

        # Last year's first gave way to another; a category new this year grew; one that was there grew.
        self.assertEqual(trend({"anime": 6, "movie": 4}, {"movie": 4, "anime": 1}), {"kind": "first_changed", "key": "anime", "previous_key": "movie"})
        self.assertEqual(trend({"anime": 4, "movie": 2, "tv": 1, "book": 1}, {"anime": 5, "tv": 1}), {"kind": "started", "key": "movie", "previous_key": None})
        self.assertEqual(trend({"anime": 6, "movie": 4}, {"anime": 4, "movie": 1}), {"kind": "grew", "key": "movie", "previous_key": None})
        # The same first, most of the year or just ahead; a tie for the first is no category's year.
        self.assertEqual(trend({"anime": 8, "movie": 2}, {"anime": 5, "movie": 1})["kind"], "still_mostly")
        self.assertEqual(trend({"anime": 5, "movie": 4}, {"anime": 4, "movie": 3})["kind"], "still_first")
        self.assertEqual(trend({"anime": 3, "movie": 3}, {"anime": 3, "movie": 3})["kind"], "similar")
        # Alone: one category most of the year, one ahead, or none much of it.
        self.assertEqual(trend({"movie": 3}), {"kind": "mostly", "key": "movie", "previous_key": None})
        self.assertEqual(trend({"anime": 3, "movie": 2, "book": 2})["kind"], "first")
        self.assertEqual(trend({"anime": 3, "movie": 3, "book": 2}), {"kind": "spread", "key": None, "previous_key": None})
        self.assertIsNone(trend({}))

    def test_the_peak_hour_needs_twenty_hours_recorded(self):
        hours = [0] * 24
        hours[9], hours[21] = 10, 10
        # A tie goes to the earlier hour.
        self.assertEqual(_peak_hour(hours), 9)
        hours[21] = 9
        self.assertIsNone(_peak_hour(hours))

    def test_the_longest_streak_is_the_most_days_in_a_row(self):
        days = [date(2025, 1, 1), date(2025, 1, 2), date(2025, 1, 3), date(2025, 1, 5), date(2025, 1, 6)]
        self.assertEqual(_longest_streak(dict.fromkeys(days, 1)), 3)
        self.assertEqual(_longest_streak({}), 0)
