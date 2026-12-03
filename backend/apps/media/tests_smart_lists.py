import json
import os
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import connection, transaction
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from ninja.errors import HttpError

from apps.core.data_transfer_apply import import_user_data
from apps.core.models import UserPreferences, get_user_preferences
from apps.core.data_transfer_validation import validate_backup_document

from .models import MediaItem, MediaList, ReleaseEvent, TrackingEntry
from .contributors import ingest_contributors
from .details import ingest_details
from .publication import ingest_publication
from .release_dates import date_only_fields
from .smart_lists import (
    CHOICE_FIELDS,
    CONDITION_FIELDS,
    PRESENCE_FIELDS,
    RANGE_FIELDS,
    SmartListRuleError,
    owner_language,
    period_bounds,
    smart_list_contract,
    set_list_kind,
    smart_list_media_ids,
    smart_list_preview,
    validate_rules,
)


def rules(*conditions, sort="recent", limit=None):
    rule_set = {"conditions": list(conditions), "sort": sort}
    if limit is not None:
        rule_set["limit"] = limit
    return rule_set


CONTRACT_PATH = Path(__file__).with_name("smart_list_contract.json")


class SmartListContractTests(SimpleTestCase):
    def test_contract_file_matches_the_rules(self):
        contract = smart_list_contract()
        if os.environ.get("UPDATE_SMART_LIST_CONTRACT"):
            CONTRACT_PATH.write_text(json.dumps(contract, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        self.assertEqual(
            json.loads(CONTRACT_PATH.read_text(encoding="utf-8")),
            contract,
            "smart_list_contract.json is stale; rerun this test with UPDATE_SMART_LIST_CONTRACT=1",
        )


class SmartListRuleValidationTests(TestCase):
    def test_normalizes_choices_and_ranges(self):
        normalized = validate_rules({
            "conditions": [
                {"field": "status", "values": ["completed", "completed", "paused"]},
                {"field": "score", "min": "8.5", "max": None},
                {"field": "finished_on", "min": "2026-01-01", "max": "2026-12-31"},
                {"field": "repeats", "min": 2},
            ],
        })
        self.assertEqual(normalized, {
            "conditions": [
                {"field": "status", "values": ["completed", "paused"]},
                {"field": "score", "min": 8.5, "max": None},
                {"field": "finished_on", "min": "2026-01-01", "max": "2026-12-31"},
                {"field": "repeats", "min": 2, "max": None},
            ],
            "sort": "recent",
        })

    def test_every_field_can_be_used_at_once(self):
        def condition(field):
            if field in RANGE_FIELDS:
                return {"field": field, "min": "2026-01-01" if RANGE_FIELDS[field][1] == "date" else RANGE_FIELDS[field][2]}
            if field in PRESENCE_FIELDS:
                return {"field": field, "values": ["yes"]}
            allowed = CHOICE_FIELDS[field][1] if field in CHOICE_FIELDS else None
            return {"field": field, "values": [allowed[0] if allowed else "x"]}

        every_field = [condition(field) for field in CONDITION_FIELDS]
        self.assertEqual(len(validate_rules({"conditions": every_field})["conditions"]), len(CONDITION_FIELDS))
        with self.assertRaises(SmartListRuleError):
            validate_rules({"conditions": [*every_field, every_field[0]]})

    def test_relative_date_periods(self):
        self.assertEqual(
            validate_rules({"conditions": [
                {"field": "finished_on", "period": "this_year", "min": "2020-01-01"},
                {"field": "added_on", "period": "last_days", "days": 30},
            ]})["conditions"],
            [{"field": "finished_on", "period": "this_year"}, {"field": "added_on", "period": "last_days", "days": 30}],
        )
        for condition in [
            {"field": "finished_on", "period": "next_year"},
            {"field": "finished_on", "period": "last_days"},
            {"field": "finished_on", "period": "last_days", "days": 0},
            {"field": "finished_on", "period": "before_days", "days": 36_501},
            {"field": "finished_on", "period": "before_days", "days": "30"},
            {"field": "score", "period": "this_year"},
        ]:
            with self.subTest(condition=condition), self.assertRaises(SmartListRuleError):
                validate_rules({"conditions": [condition]})

    def test_period_bounds_cover_whole_months_and_years(self):
        def bounds(period, today, days=None):
            return period_bounds({"period": period, "days": days}, today)

        leap_day = date(2028, 2, 29)
        self.assertEqual(bounds("this_year", leap_day), (date(2028, 1, 1), date(2028, 12, 31)))
        self.assertEqual(bounds("last_year", leap_day), (date(2027, 1, 1), date(2027, 12, 31)))
        self.assertEqual(bounds("this_month", date(2028, 2, 3)), (date(2028, 2, 1), leap_day))
        self.assertEqual(bounds("this_month", date(2026, 12, 31)), (date(2026, 12, 1), date(2026, 12, 31)))
        self.assertEqual(bounds("last_month", date(2027, 1, 10)), (date(2026, 12, 1), date(2026, 12, 31)))
        self.assertEqual(bounds("last_month", date(2028, 3, 31)), (date(2028, 2, 1), leap_day))
        # Today counts as one of the days.
        self.assertEqual(bounds("last_days", date(2026, 9, 28), 30), (date(2026, 8, 30), None))
        self.assertEqual(bounds("before_days", date(2026, 9, 28), 30), (None, date(2026, 8, 29)))

    def test_limit_is_kept_only_when_set(self):
        self.assertEqual(validate_rules({"limit": {"count": 10, "by": "score"}})["limit"], {"count": 10, "by": "score"})
        self.assertEqual(validate_rules({"limit": {"count": 500, "by": "added"}})["limit"], {"count": 500, "by": "added"})
        self.assertNotIn("limit", validate_rules({"limit": None}))

    def test_rejects_invalid_limits(self):
        for limit in [
            "10",
            {"count": 0, "by": "score"},
            {"count": 501, "by": "score"},
            {"count": "10", "by": "score"},
            {"count": 1.5, "by": "score"},
            {"count": True, "by": "score"},
            {"count": 10},
            {"count": 10, "by": "title"},
        ]:
            with self.subTest(limit=limit), self.assertRaises(SmartListRuleError):
                validate_rules({"limit": limit})

    def test_rejects_invalid_rules(self):
        invalid = [
            None,
            {"conditions": "status"},
            {"conditions": [{"field": "notes", "values": ["x"]}]},
            {"conditions": [{"field": "status", "values": []}]},
            {"conditions": [{"field": "status", "values": ["watching"]}]},
            {"conditions": [{"field": "category", "values": [1]}]},
            {"conditions": [{"field": "score"}]},
            {"conditions": [{"field": "score", "min": 11}]},
            {"conditions": [{"field": "score", "min": True}]},
            {"conditions": [{"field": "score", "min": "NaN"}]},
            {"conditions": [{"field": "score", "min": 9, "max": 3}]},
            {"conditions": [{"field": "repeats", "min": 1.5}]},
            {"conditions": [{"field": "finished_on", "min": "2026-02-30"}]},
            {"conditions": [{"field": "status", "values": ["planned"]}, {"field": "status", "values": ["dropped"]}]},
            {"conditions": [], "sort": "random"},
            {"conditions": [], "sort": {}},
            {"conditions": [{"field": []}]},
            {"conditions": [{"field": {"name": "status"}}]},
        ]
        for raw in invalid:
            with self.subTest(raw=raw), self.assertRaises(SmartListRuleError):
                validate_rules(raw)


class SmartListMatchingTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="smart")
        self.other = get_user_model().objects.create_user(username="smart-other")

    def entry(self, title, media_type="movie", *, user=None, media=None, release_year=None, **fields):
        if media is None:
            media = MediaItem.objects.create(media_type=media_type, title=title, release_year=release_year)
        playthrough = TrackingEntry.objects.filter(user=user or self.user, media=media).count() + 1
        return TrackingEntry.objects.create(user=user or self.user, media=media, playthrough=playthrough, **fields)

    def matched_titles(self, rule_set):
        media_ids = smart_list_media_ids(self.user, validate_rules(rule_set), owner_language(self.user))
        titles = MediaItem.objects.in_bulk(media_ids)
        return [titles[media_id].title for media_id in media_ids]

    def test_title_order_follows_the_owners_language_as_the_library_does(self):
        for title in ["Zebra Crossing", "가을 정류장", "Apple Orchard", "나비 효과"]:
            self.entry(title)
        self.assertEqual(self.matched_titles({"conditions": [], "sort": "title"}), ["가을 정류장", "나비 효과", "Apple Orchard", "Zebra Crossing"])
        preferences = get_user_preferences(self.user)
        preferences.language = UserPreferences.Language.ENGLISH
        preferences.save()
        self.assertEqual(self.matched_titles({"conditions": [], "sort": "title"}), ["Apple Orchard", "Zebra Crossing", "가을 정류장", "나비 효과"])

    def test_filters_status_score_and_dates_for_the_owner_only(self):
        self.entry("Match", status="completed", score=9, finished_on=date(2026, 3, 1))
        self.entry("Low score", status="completed", score=6, finished_on=date(2026, 3, 1))
        self.entry("Last year", status="completed", score=9, finished_on=date(2025, 3, 1))
        self.entry("Planned", status="planned", score=9)
        self.entry("Other user", user=self.other, status="completed", score=9, finished_on=date(2026, 3, 1))

        self.assertEqual(self.matched_titles(rules(
            {"field": "status", "values": ["completed"]},
            {"field": "score", "min": 8},
            {"field": "finished_on", "min": "2026-01-01", "max": "2026-12-31"},
        )), ["Match"])

    def test_category_uses_user_override_then_classified_category(self):
        self.entry("Override", "book", library_category="manga")
        MediaItem.objects.create(
            media_type="tv",
            title="Classified",
            primary_provider="tmdb",
            primary_provider_id="1",
            metadata={"raw": {"genres": [{"id": 16}]}},
        )
        self.entry("Classified", media=MediaItem.objects.get(title="Classified"))
        self.entry("Plain book", "book")

        self.assertEqual(
            self.matched_titles(rules({"field": "category", "values": ["manga", "anime"]}, sort="title")),
            ["Classified", "Override"],
        )

    def test_any_playthrough_can_match_and_media_is_listed_once(self):
        first = self.entry("Rewatched", status="completed", finished_on=date(2026, 1, 1))
        self.entry("Rewatched", media=first.media, status="in_progress")

        self.assertEqual(self.matched_titles(rules({"field": "status", "values": ["completed", "in_progress"]})), ["Rewatched"])
        self.assertEqual(self.matched_titles(rules({"field": "status", "values": ["completed"]})), ["Rewatched"])

    def test_conditions_split_across_playthroughs_do_not_match(self):
        split = self.entry("Split", status="completed", score=5)
        self.entry("Split", media=split.media, status="in_progress", score=9)
        self.entry("Whole", status="completed", score=9)

        completed_high = rules({"field": "status", "values": ["completed"]}, {"field": "score", "min": 8})
        self.assertEqual(self.matched_titles(completed_high), ["Whole"])
        self.assertEqual(smart_list_preview(self.user, validate_rules(completed_high)), {"count": 1, "total": 1})
        completed_low = rules({"field": "status", "values": ["completed"]}, {"field": "score", "max": 5})
        self.assertEqual(self.matched_titles(completed_low), ["Split"])

    def test_the_item_cap_counts_works_not_playthroughs(self):
        repeated = self.entry("A", status="completed")
        for _ in range(3):
            self.entry("A", media=repeated.media, status="completed")
        for title in ["B", "C", "D"]:
            self.entry(title, status="completed")
        completed = validate_rules(rules({"field": "status", "values": ["completed"]}, sort="title"))

        with patch("apps.media.smart_lists.MAX_SMART_LIST_ITEMS", 3):
            self.assertEqual(self.matched_titles(completed), ["A", "B", "C"])
            self.assertEqual(smart_list_preview(self.user, completed), {"count": 3, "total": 4})
            TrackingEntry.objects.filter(media__title__in=["C", "D"]).delete()
            # Five matching playthroughs, over the limit, but only two works.
            self.assertEqual(self.matched_titles(completed), ["A", "B"])
            self.assertEqual(smart_list_preview(self.user, completed), {"count": 2, "total": 2})

    def test_score_and_notes_presence(self):
        self.entry("Scored with notes", score=8, notes="좋았다")
        self.entry("Scored", score=6)
        self.entry("Unscored with notes", notes="다시 보기")
        self.entry("Bare")

        def titles(field, *values):
            return self.matched_titles(rules({"field": field, "values": list(values)}, sort="title"))

        self.assertEqual(titles("has_score", "no"), ["Bare", "Unscored with notes"])
        self.assertEqual(titles("has_score", "yes"), ["Scored", "Scored with notes"])
        self.assertEqual(titles("has_notes", "yes"), ["Scored with notes", "Unscored with notes"])
        self.assertEqual(titles("has_notes", "no"), ["Bare", "Scored"])
        self.assertEqual(len(titles("has_notes", "no", "yes")), 4)
        with self.assertRaises(SmartListRuleError):
            validate_rules(rules({"field": "has_score", "values": ["maybe"]}))

    def test_progress_percent_follows_the_library(self):
        self.entry("Half", status="in_progress", progress=6, total=12)
        self.entry("Almost", status="in_progress", progress=11, total=12)
        self.entry("Done without total", status="completed")
        self.entry("Started without total", status="in_progress", progress=3)

        def titles(minimum=None, maximum=None):
            return self.matched_titles(rules({"field": "progress", "min": minimum, "max": maximum}, sort="title"))

        self.assertEqual(titles(minimum=50), ["Almost", "Done without total", "Half"])
        self.assertEqual(titles(minimum=90), ["Almost", "Done without total"])
        self.assertEqual(titles(maximum=50), ["Half", "Started without total"])
        with self.assertRaises(SmartListRuleError):
            validate_rules(rules({"field": "progress", "min": 101}))

    def test_a_whole_share_meets_its_bound_exactly(self):
        # Divided first in floating point, 11 of 20 comes to 55.00000000000001 and misses "at most 55".
        self.entry("Eleven of twenty", status="in_progress", progress=11, total=20)
        self.entry("Seven of twenty-five", status="in_progress", progress=7, total=25)
        self.entry("Tenth of eleven", status="in_progress", progress="1.1", total=11)

        def titles(minimum=None, maximum=None):
            return self.matched_titles(rules({"field": "progress", "min": minimum, "max": maximum}, sort="title"))

        self.assertEqual(titles(minimum=55, maximum=55), ["Eleven of twenty"])
        self.assertEqual(titles(minimum=28, maximum=28), ["Seven of twenty-five"])
        self.assertEqual(titles(minimum=10, maximum=10), ["Tenth of eleven"])

    def test_limit_picks_by_its_order_and_shows_in_the_sort(self):
        self.entry("Zeta", score=9)
        self.entry("Alpha", score=8)
        self.entry("Mid", score=7)
        self.entry("Unscored")
        top_two = validate_rules(rules(sort="title", limit={"count": 2, "by": "score"}))

        self.assertEqual(self.matched_titles(top_two), ["Alpha", "Zeta"])
        self.assertEqual(smart_list_preview(self.user, top_two), {"count": 2, "total": 4})
        # Sorting another way reorders the same works instead of picking others.
        self.assertEqual(self.matched_titles({**top_two, "sort": "score"}), ["Zeta", "Alpha"])
        self.assertEqual(sorted(self.matched_titles({**top_two, "sort": "added"})), ["Alpha", "Zeta"])

    def test_newest_release_compares_dates_within_a_year(self):
        for title, release_date in [("A January", "2026-01-10"), ("Z September", "2026-09-01"), ("M April", "2026-04"),
                                    ("B Year only", "2026"), ("C Free text", "Sep 24, 2026"), ("Older", "2025-12-31")]:
            media = MediaItem.objects.create(media_type="movie", title=title, release_year=int(release_date[-4:] if "," in release_date else release_date[:4]))
            MediaItem.objects.filter(pk=media.pk).update(release_date=release_date)
            self.entry(title, media=media)

        self.assertEqual(self.matched_titles(rules(sort="release")), [
            "Z September", "M April", "A January", "B Year only", "C Free text", "Older",
        ])
        newest = validate_rules(rules(sort="title", limit={"count": 1, "by": "release"}))
        self.assertEqual(self.matched_titles(newest), ["Z September"])

    def test_a_set_limit_counts_works_not_playthroughs(self):
        rewatched = self.entry("Rewatched", score=9)
        self.entry("Rewatched", media=rewatched.media, score=8)
        self.entry("Other", score=7)
        self.entry("Last", score=6)

        top_two = validate_rules(rules(sort="title", limit={"count": 2, "by": "score"}))
        self.assertEqual(self.matched_titles(top_two), ["Other", "Rewatched"])
        self.assertEqual(smart_list_preview(self.user, top_two), {"count": 2, "total": 3})

    def test_matching_selection_and_display_order_need_only_one_query(self):
        best = self.entry("Zeta", score=9)
        self.entry("Zeta", media=best.media, score=8)
        other = self.entry("Alpha", score=7)
        self.entry("Last", score=6)
        top_two = validate_rules(rules(sort="score", limit={"count": 2, "by": "score"}))

        with self.assertNumQueries(1):
            self.assertEqual(smart_list_media_ids(self.user, top_two, UserPreferences.Language.KOREAN), [best.media_id, other.media_id])
        with self.assertNumQueries(2):
            self.assertEqual(
                smart_list_media_ids(self.user, {**top_two, "sort": "title"}, UserPreferences.Language.KOREAN),
                [other.media_id, best.media_id],
            )

    def test_relative_periods_follow_today(self):
        self.entry("This year", finished_on=date(2026, 1, 1))
        self.entry("Last year", finished_on=date(2025, 12, 31))
        self.entry("Last month", finished_on=date(2026, 8, 31))
        self.entry("Unfinished")

        def titles(period, days=None):
            condition = {"field": "finished_on", "period": period, **({"days": days} if days else {})}
            return self.matched_titles(rules(condition, sort="title"))

        with patch("apps.media.smart_lists.timezone.localdate", return_value=date(2026, 9, 28)):
            self.assertEqual(titles("this_year"), ["Last month", "This year"])
            self.assertEqual(titles("last_year"), ["Last year"])
            self.assertEqual(titles("last_month"), ["Last month"])
            self.assertEqual(titles("this_month"), [])
            self.assertEqual(titles("last_days", 29), ["Last month"])
            self.assertEqual(titles("last_days", 28), [])
            self.assertEqual(titles("before_days", 29), ["Last year", "This year"])
        # A year later the same rule picks the next year's works.
        with patch("apps.media.smart_lists.timezone.localdate", return_value=date(2027, 3, 1)):
            self.assertEqual(titles("last_year"), ["Last month", "This year"])

    def test_upcoming_release_is_any_event_still_ahead(self):
        airing = self.entry("Airing", "anime")
        aired = self.entry("Aired", "anime")
        self.entry("No schedule", "anime")
        now = timezone.now()
        for entry, when in [(airing, now + timedelta(days=3)), (aired, now - timedelta(days=3))]:
            ReleaseEvent.objects.create(media=entry.media, source="anilist", source_event_id=f"{entry.pk}:1", airs_at=when)

        def titles(*values):
            return self.matched_titles(rules({"field": "upcoming_release", "values": list(values)}, sort="title"))

        self.assertEqual(titles("yes"), ["Airing"])
        self.assertEqual(titles("no"), ["Aired", "No schedule"])

    @override_settings(TIME_ZONE="Asia/Seoul")
    def test_upcoming_release_keeps_a_date_only_event_for_the_whole_of_its_day(self):
        for title, day in [("Airs today", date(2026, 9, 30)), ("Aired yesterday", date(2026, 9, 29))]:
            entry = self.entry(title, "tv")
            ReleaseEvent.objects.create(
                media=entry.media, source="tmdb", source_event_id=f"{entry.pk}:1",
                **date_only_fields(day),
            )
        timed = self.entry("Aired tonight", "anime")
        ReleaseEvent.objects.create(
            media=timed.media, source="anilist", source_event_id=f"{timed.pk}:1",
            airs_at=datetime(2026, 9, 30, 12, 0, tzinfo=UTC),
        )

        # 22:00 in Seoul, long after the 09:00 a date-only day is stored at and after the timed episode.
        with patch("django.utils.timezone.now", return_value=datetime(2026, 9, 30, 13, 0, tzinfo=UTC)):
            self.assertEqual(
                self.matched_titles(rules({"field": "upcoming_release", "values": ["yes"]}, sort="title")),
                ["Airs today"],
            )

    def test_playthrough_compares_the_works_latest_one(self):
        rewatched = self.entry("Rewatched", status="completed", repeats=1)
        second = self.entry("Rewatched", media=rewatched.media, status="in_progress", repeats=1)
        self.entry("Once", status="completed", repeats=3)
        self.assertEqual(second.playthrough, 2)

        def titles(minimum=None, maximum=None, *extra):
            return self.matched_titles(rules({"field": "repeats", "min": minimum, "max": maximum}, *extra, sort="title"))

        # The legacy repeats column disagrees with the playthrough shown as "N회차"; the playthrough wins.
        self.assertEqual(titles(2), ["Rewatched"])
        self.assertEqual(titles(None, 1), ["Once"])
        # Other conditions still look at one playthrough at a time.
        self.assertEqual(titles(2, None, {"field": "status", "values": ["completed"]}), ["Rewatched"])

    def test_playthrough_of_a_tv_work_is_its_furthest_regular_seasons(self):
        def series(title, *seasons):
            parent = self.entry(title, "tv", status="in_progress")
            for number, playthrough in seasons:
                TrackingEntry.objects.create(
                    user=self.user, media=parent.media, parent_entry=parent, season_number=number, playthrough=playthrough,
                )

        series("시즌 1을 다시 본 드라마", (1, 1), (1, 2), (2, 1))
        # A new season and a special seen again are not the work watched again.
        series("새 시즌을 본 드라마", (1, 1), (2, 1))
        series("스페셜을 다시 본 드라마", (1, 1), (0, 1), (0, 2))

        def titles(minimum=None, maximum=None):
            return self.matched_titles(rules({"field": "repeats", "min": minimum, "max": maximum}, sort="title"))

        self.assertEqual(titles(2), ["시즌 1을 다시 본 드라마"])
        self.assertEqual(titles(None, 1), ["새 시즌을 본 드라마", "스페셜을 다시 본 드라마"])

    def test_season_entries_are_not_listed(self):
        parent = self.entry("Series", "tv", status="in_progress")
        TrackingEntry.objects.create(
            user=self.user,
            media=parent.media,
            parent_entry=parent,
            season_number=1,
            status="completed",
        )
        self.assertEqual(self.matched_titles(rules({"field": "status", "values": ["completed"]})), [])

    def test_sorts_and_added_on_range(self):
        old = self.entry("Old", release_year=1999, score=7)
        new = self.entry("New", release_year=2024, score=9)
        self.entry("Unknown", score=None)
        TrackingEntry.objects.filter(pk=old.pk).update(created_at=timezone.now() - timedelta(days=40))

        self.assertEqual(self.matched_titles(rules(sort="release")), ["New", "Old", "Unknown"])
        self.assertEqual(self.matched_titles(rules(sort="score")), ["New", "Old", "Unknown"])
        self.assertEqual(self.matched_titles(rules(sort="title")), ["New", "Old", "Unknown"])
        since = (timezone.localdate() - timedelta(days=7)).isoformat()
        self.assertEqual(self.matched_titles(rules({"field": "added_on", "min": since}, sort="title")), ["New", "Unknown"])
        self.assertEqual(self.matched_titles(rules({"field": "release_year", "max": 2000})), ["Old"])
        self.assertTrue(new)


class SmartListMediaConditionTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="smart-media")
        self.client.force_login(self.user)
        self.anime = self.add("anilist", "1", "anime", {
            "genres": ["Drama", "Sci-Fi"],
            "format": "TV",
            "status": "FINISHED",
            "source": "MANGA",
            "season": "SPRING",
            "duration": 24,
            "averageScore": 86,
            "studios": {"nodes": [{"name": "Studio Lumen"}]},
            "episodes": 12,
        })
        self.show = self.add("tmdb", "2", "tv", {
            "genres": [{"name": "Sci-Fi & Fantasy"}, {"name": "드라마"}],
            "status": "Returning Series",
            "episode_run_time": [50],
            "vote_average": 7.2,
            "original_language": "en",
            "number_of_episodes": 40,
        })
        self.game = self.add("igdb", "3", "game", {
            "genres": [{"name": "Shooter"}],
            "platforms": [{"name": "PlayStation 5"}],
            "involved_companies": [{"company": {"name": "Sony Interactive Entertainment"}, "publisher": True}],
            "total_rating": 91,
        })

    def add(self, provider, provider_id, media_type, raw):
        year, metadata = ingest_publication({"raw": raw}, provider, media_type, raw, provider_id, release_year=None)
        metadata = ingest_contributors(metadata, provider, media_type, raw)
        metadata = ingest_details(metadata, provider, media_type, raw)
        media = MediaItem.objects.create(
            media_type=media_type,
            title=f"{provider} title",
            primary_provider=provider,
            primary_provider_id=provider_id,
            metadata=metadata,
            release_year=year,
        )
        TrackingEntry.objects.create(user=self.user, media=media)
        return media

    def titles(self, *conditions):
        media_ids = smart_list_media_ids(self.user, validate_rules(rules(*conditions, sort="title")), UserPreferences.Language.KOREAN)
        return [MediaItem.objects.get(pk=media_id).primary_provider for media_id in media_ids]

    def test_save_derives_filter_columns_and_facets(self):
        self.anime.refresh_from_db()
        self.assertEqual(
            (self.anime.media_format, self.anime.release_status, self.anime.source, self.anime.season, self.anime.average_score),
            ("TV", "finished", "MANGA", "SPRING", 8.6),
        )
        facets = lambda media: set(media.facets.values_list("kind", "key"))
        self.assertEqual(facets(self.anime), {("genre", "drama"), ("genre", "sci_fi"), ("studio", "Studio Lumen")})
        self.assertEqual(facets(self.show), {("genre", "sci_fi"), ("genre", "fantasy"), ("genre", "drama"), ("language", "en")})
        self.assertEqual(facets(self.game), {
            ("genre", "shooter"),
            ("platform", "PlayStation 5"),
            ("publisher", "Sony Interactive Entertainment"),
        })

        self.anime.metadata = ingest_details(self.anime.metadata, "anilist", "anime", {"genres": ["Romance"]})
        self.anime.save(update_fields=["metadata"])
        self.assertEqual(set(self.anime.facets.filter(kind="genre").values_list("key", flat=True)), {"romance"})

    def test_genre_rules_saved_before_keys_still_match(self):
        # The library's Korean names, and TMDB's English or Japanese ones from a server that fetched TMDB in them.
        for values in (["SF"], ["Science Fiction"], ["Sci-Fi & Fantasy"], ["サイエンスフィクション"]):
            with self.subTest(values=values):
                saved = {"sort": "title", "conditions": [{"field": "genre", "values": values}]}
                media_ids = smart_list_media_ids(self.user, saved, UserPreferences.Language.KOREAN)
                self.assertEqual({MediaItem.objects.get(pk=media_id).primary_provider for media_id in media_ids}, {"anilist", "tmdb"})
        self.assertEqual(validate_rules(rules({"field": "genre", "values": ["SF", "드라마", "sci_fi"]}))["conditions"][0]["values"], ["sci_fi", "drama"])

    def test_saved_genre_rules_reach_the_screen_as_keys(self):
        media_list = MediaList.objects.create(
            user=self.user, title="Earlier", kind=MediaList.Kind.SMART,
            rules={"sort": "title", "conditions": [{"field": "genre", "values": ["드라마", "Sci-Fi & Fantasy"]}]},
        )
        response = self.client.get(f"/api/media/lists/{media_list.id}")
        self.assertEqual(response.json()["rules"]["conditions"][0]["values"], ["drama", "sci_fi", "fantasy"])

    def test_filters_media_conditions(self):
        self.assertEqual(self.titles({"field": "genre", "values": ["sci_fi"]}), ["anilist", "tmdb"])
        self.assertEqual(self.titles({"field": "genre", "values": [" sci_fi ", "sci_fi"]}), ["anilist", "tmdb"])
        self.assertEqual(self.titles({"field": "genre", "values": ["shooter", "fantasy"]}), ["igdb", "tmdb"])
        self.assertEqual(self.titles({"field": "release_status", "values": ["ongoing"]}), ["tmdb"])
        self.assertEqual(self.titles({"field": "format", "values": ["TV"]}, {"field": "season", "values": ["SPRING"]}), ["anilist"])
        self.assertEqual(self.titles({"field": "average_score", "min": 8}), ["anilist", "igdb"])
        self.assertEqual(self.titles({"field": "duration", "min": 30}), ["tmdb"])
        self.assertEqual(self.titles({"field": "platform", "values": ["PlayStation 5"]}), ["igdb"])
        self.assertEqual(self.titles({"field": "publisher", "values": ["Sony Interactive Entertainment"]}), ["igdb"])
        self.assertEqual(self.titles({"field": "studio", "values": ["Studio Lumen"]}, {"field": "source", "values": ["MANGA"]}), ["anilist"])

    def test_language_and_episode_and_page_counts(self):
        self.add("yes24", "4", "book", {"pages": "320", "publisher": "민음사"})
        self.assertEqual(self.titles({"field": "language", "values": ["en"]}), ["tmdb"])
        self.assertEqual(self.titles({"field": "episode_count", "max": 13}), ["anilist"])
        self.assertEqual(self.titles({"field": "episode_count", "min": 13}), ["tmdb"])
        self.assertEqual(self.titles({"field": "page_count", "min": 300}), ["yes24"])
        self.assertEqual(self.client.get("/api/media/lists/smart-options").json()["language"], [{"value": "en", "count": 1}])

    def test_options_list_library_values_with_counts(self):
        other = get_user_model().objects.create_user(username="smart-media-other")
        media = MediaItem.objects.create(media_type="movie", title="Other", metadata={"raw": {}})
        TrackingEntry.objects.create(user=other, media=media)
        options = self.client.get("/api/media/lists/smart-options").json()
        self.assertEqual(options["genre"][:2], [{"value": "drama", "count": 2}, {"value": "sci_fi", "count": 2}])
        self.assertIn({"value": "TV", "count": 2}, options["format"])
        self.assertEqual(options["platform"], [{"value": "PlayStation 5", "count": 1}])
        self.assertEqual(options["publisher"], [{"value": "Sony Interactive Entertainment", "count": 1}])
        self.assertEqual(options["source"], [{"value": "MANGA", "count": 1}])

    def test_rejects_unknown_static_values_and_oversized_values(self):
        for condition in (
            {"field": "release_status", "values": ["airing"]},
            {"field": "season", "values": ["spring"]},
            {"field": "genre", "values": [" "]},
            {"field": "genre", "values": ["x" * 161]},
            {"field": "genre", "values": [f"g{index}" for index in range(51)]},
            {"field": "genre", "values": ["드라마", 3]},
            {"field": "duration", "min": 0},
        ):
            with self.subTest(condition=condition), self.assertRaises(SmartListRuleError):
                validate_rules(rules(condition))


class SmartListApiTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="smart-api")
        self.client.force_login(self.user)
        for index, (title, status) in enumerate((("Done", "completed"), ("Later", "planned")), start=1):
            media = MediaItem.objects.create(
                media_type="movie",
                title=title,
                poster_url=f"https://images.example.com/{index}.jpg",
            )
            TrackingEntry.objects.create(user=self.user, media=media, status=status)
        self.completed = rules({"field": "status", "values": ["completed"]})

    def send(self, method, path, body=None):
        return getattr(self.client, method)(path, data=json.dumps(body or {}), content_type="application/json")

    def create_smart(self, rule_set=None):
        created = self.send("post", "/api/media/lists", {"title": "완료한 작품", "kind": "smart"})
        self.assertEqual(created.status_code, 200, created.content)
        self.assertEqual(created.json()["rules"], rules())
        response = self.send("patch", f"/api/media/lists/{created.json()['id']}/rules", {"rules": rule_set or self.completed})
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def test_create_detail_and_summary_follow_rules(self):
        created = self.create_smart()
        self.assertEqual((created["kind"], created["rules"], created["item_count"]), ("smart", self.completed, 1))
        self.assertEqual([item["title"] for item in created["items"]], ["Done"])

        TrackingEntry.objects.filter(media__title="Later").update(status="completed")
        summary = self.client.get("/api/media/lists").json()[0]
        self.assertEqual((summary["kind"], summary["item_count"]), ("smart", 2))
        self.assertTrue(summary["cover_url"])
        detail = self.client.get(f"/api/media/lists/{created['id']}").json()
        self.assertEqual(len(detail["items"]), 2)

    def test_manual_lists_report_kind_without_rules(self):
        created = self.send("post", "/api/media/lists", {"title": "수동"}).json()
        self.assertEqual((created["kind"], created["rules"]), ("manual", None))
        self.assertEqual(MediaList.objects.get(pk=created["id"]).rules, {})

    def test_rules_update_keeps_title_and_kind(self):
        created = self.create_smart()
        MediaList.objects.filter(pk=created["id"]).update(title="다른 탭에서 바꾼 제목")
        planned = rules({"field": "status", "values": ["planned"]})
        response = self.send("patch", f"/api/media/lists/{created['id']}/rules", {"rules": planned})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["title"], "다른 탭에서 바꾼 제목")
        self.assertEqual([item["title"] for item in response.json()["items"]], ["Later"])

        invalid = {"rules": {"conditions": [{"field": "status", "values": []}]}}
        self.assertEqual(self.send("patch", f"/api/media/lists/{created['id']}/rules", invalid).status_code, 400)
        manual = self.send("post", "/api/media/lists", {"title": "수동"}).json()
        self.assertEqual(self.send("patch", f"/api/media/lists/{manual['id']}/rules", {"rules": planned}).status_code, 400)

    def test_rules_update_changes_only_the_parts_sent(self):
        list_id = self.create_smart(rules(
            {"field": "status", "values": ["completed"]}, limit={"count": 10, "by": "score"},
        ))["id"]

        def patch(part):
            response = self.send("patch", f"/api/media/lists/{list_id}/rules", {"rules": part})
            self.assertEqual(response.status_code, 200, response.content)
            return response.json()["rules"]

        # A tab that only knows the old rules can still change the sort without undoing them.
        self.assertEqual(patch({"sort": "title"}), rules(
            {"field": "status", "values": ["completed"]}, sort="title", limit={"count": 10, "by": "score"},
        ))
        self.assertEqual(patch({"conditions": [], "limit": None}), rules(sort="title"))

    def test_items_and_sharing_are_rejected(self):
        list_id = self.create_smart()["id"]
        media_id = MediaItem.objects.get(title="Later").id
        self.assertEqual(self.send("post", f"/api/media/lists/{list_id}/items/{media_id}").status_code, 400)
        self.assertEqual(self.send("put", f"/api/media/lists/{list_id}/items", {"media_ids": [], "base_media_ids": []}).status_code, 400)
        self.assertEqual(self.send("post", f"/api/media/lists/{list_id}/share").status_code, 400)
        self.assertFalse(MediaList.objects.get(pk=list_id).items.exists())

    def test_catalog_media_is_not_saved_for_a_smart_list(self):
        list_id = self.create_smart()["id"]
        catalog = {"source": {"provider": "tmdb", "id": "99"}, "media_type": "movie", "title": "Catalog"}
        with patch("apps.media.api_routes.lists.upsert_media_from_add_payload") as upsert:
            self.assertEqual(self.send("post", f"/api/media/lists/{list_id}/items", catalog).status_code, 400)
        upsert.assert_not_called()

    def test_preview_counts_matches(self):
        response = self.send("post", "/api/media/lists/preview", {"rules": rules()})
        self.assertEqual(response.json(), {"count": 2, "total": 2})
        response = self.send("post", "/api/media/lists/preview", {"rules": self.completed})
        self.assertEqual(response.json(), {"count": 1, "total": 1})
        response = self.send("post", "/api/media/lists/preview", {"rules": rules(limit={"count": 1, "by": "added"})})
        self.assertEqual(response.json(), {"count": 1, "total": 2})
        self.assertEqual(self.send("post", "/api/media/lists/preview", {"rules": {"sort": "x"}}).status_code, 400)

    def test_smart_to_manual_keeps_current_results(self):
        list_id = self.create_smart()["id"]
        response = self.send("post", f"/api/media/lists/{list_id}/kind", {"kind": "manual"})
        self.assertEqual(response.status_code, 200, response.content)
        payload = response.json()
        self.assertEqual((payload["kind"], payload["rules"]), ("manual", None))
        self.assertEqual([item["title"] for item in payload["items"]], ["Done"])
        TrackingEntry.objects.filter(media__title="Later").update(status="completed")
        self.assertEqual(len(self.client.get(f"/api/media/lists/{list_id}").json()["items"]), 1)

    def test_manual_to_smart_drops_items_and_sharing(self):
        created = self.send("post", "/api/media/lists", {"title": "수동"}).json()
        media = MediaItem.objects.get(title="Later")
        self.send("post", f"/api/media/lists/{created['id']}/items/{media.id}")
        self.send("post", f"/api/media/lists/{created['id']}/share")
        response = self.send("post", f"/api/media/lists/{created['id']}/kind", {"kind": "smart"})
        payload = response.json()
        self.assertEqual((payload["kind"], payload["rules"], payload["share_path"]), ("smart", rules(), ""))
        self.assertEqual(len(payload["items"]), 2)
        self.assertFalse(MediaList.objects.get(pk=created["id"]).items.exists())

    def test_value_count_limit_is_inclusive(self):
        genres = [f"g{index}" for index in range(50)]
        self.assertEqual(validate_rules(rules({"field": "genre", "values": genres}))["conditions"][0]["values"], genres)
        response = self.send("post", "/api/media/lists/preview", {"rules": rules({"field": "status", "values": []})})
        self.assertEqual(response.status_code, 400)
        response = self.send("post", "/api/media/lists/preview", {"rules": {"conditions": [{"field": []}]}})
        self.assertEqual(response.status_code, 400)

    def test_restoring_a_smart_backup_over_a_shared_manual_list_clears_items_and_link(self):
        manual = self.send("post", "/api/media/lists", {"title": "공유 중"}).json()
        media = MediaItem.objects.get(title="Later")
        self.send("post", f"/api/media/lists/{manual['id']}/items/{media.id}")
        token = self.send("post", f"/api/media/lists/{manual['id']}/share").json()["share_path"].rsplit("/", 1)[1]
        backup_id = str(MediaList.objects.get(pk=manual["id"]).backup_id)
        payload = json.loads(self.client.get("/api/auth/data/export").content)
        payload["lists"] = [{**payload["lists"][0], "backup_id": backup_id, "kind": "smart", "rules": self.completed}]

        import_user_data(self.user, payload, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)

        restored = MediaList.objects.get(pk=manual["id"])
        self.assertEqual((restored.kind, restored.rules, restored.share_token), ("smart", self.completed, None))
        self.assertFalse(restored.items.exists())
        self.assertEqual(self.client.get(f"/api/shared-lists/{token}").status_code, 404)

    def test_kind_switch_writes_the_list_before_its_items(self):
        manual = self.send("post", "/api/media/lists", {"title": "순서"}).json()
        media_list = MediaList.objects.get(pk=manual["id"])
        writes = []

        def record(execute, sql, params, many, context):
            if sql.lstrip().upper().startswith(("UPDATE", "DELETE", "INSERT")):
                writes.append(sql)
            return execute(sql, params, many, context)

        with transaction.atomic(), connection.execute_wrapper(record):
            set_list_kind(media_list, "smart", also_save=["title"])
        tables = [next(table for table in ("media_medialistitem", "media_medialist") if table in sql) for sql in writes]
        self.assertEqual(tables[0], "media_medialist")
        self.assertIn("media_medialistitem", tables[1:])
        media_list.refresh_from_db()
        self.assertEqual((media_list.kind, media_list.rules), ("smart", rules()))

    def test_stale_share_token_does_not_expose_a_smart_list(self):
        list_id = self.create_smart()["id"]
        token = uuid.uuid4()
        MediaList.objects.filter(pk=list_id).update(share_token=token)
        self.assertEqual(self.client.get(f"/api/shared-lists/{token}").status_code, 404)

    def test_backup_round_trip_keeps_rules(self):
        self.create_smart()
        payload = json.loads(self.client.get("/api/auth/data/export").content)
        exported = payload["lists"][0]
        self.assertEqual((exported["kind"], exported["rules"], exported["items"]), ("smart", self.completed, []))

        restored_user = get_user_model().objects.create_user(username="smart-restore")
        import_user_data(
            restored_user,
            payload,
            validate_home_sections=lambda value: value,
            validate_avatar=lambda value: value,
        )
        restored = MediaList.objects.get(user=restored_user)
        self.assertEqual((restored.kind, restored.rules), ("smart", self.completed))

        payload["lists"][0]["rules"] = {"conditions": [{"field": "status", "values": []}]}
        with self.assertRaises(HttpError):
            validate_backup_document(payload)
