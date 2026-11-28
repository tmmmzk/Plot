"""Which records the library list shows, in what order and how many, and what a page of it reads from its works'
other records."""

from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TestCase, TransactionTestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from plot.test_client import CatalogClient

from apps.core.models import UserPreferences, get_user_preferences

from .library_list import (
    card_entries, home_section_cards, home_section_entries, library_counts, library_entries, library_order, library_page,
    library_page_rows, shelf_fill, top_level_entries,
)
from .models import MediaItem, ReleaseEvent, TrackingEntry
from .test_support import tv_season


class LibraryListTestCase(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="list-reader")
        self.now = timezone.now()
        self.works = 0

    def work(self, title, media_type=MediaItem.MediaType.ANIME, **fields):
        self.works += 1
        provider = "tmdb" if media_type in {MediaItem.MediaType.TV, MediaItem.MediaType.MOVIE} else "anilist"
        return MediaItem.objects.create(
            media_type=media_type, title=title, primary_provider=provider, primary_provider_id=f"list-{self.works}", **fields
        )

    def touched(self, entry, minutes_ago):
        TrackingEntry.objects.filter(id=entry.id).update(updated_at=self.now - timedelta(minutes=minutes_ago))
        return entry

    def record(self, media, *, minutes_ago=0, **fields):
        return self.touched(TrackingEntry.objects.create(user=self.user, media=media, **fields), minutes_ago)

    def season(self, media, number, *, minutes_ago=0, **fields):
        return self.touched(tv_season(self.user, media, number, **fields), minutes_ago)

    def shown(self, entries=None, *, category=None, duplicates="latest", **order):
        listed = library_entries(card_entries(self.user) if entries is None else entries, category=category, duplicates=duplicates)
        return list(library_order(listed, **order).values_list("id", flat=True))


class LibraryCardsTests(LibraryListTestCase):
    def test_the_latest_view_shows_each_work_and_season_once_and_the_full_view_every_record(self):
        reread = self.work("Paper Lanterns", MediaItem.MediaType.MANGA)
        first_read = self.record(reread, playthrough=1, status="completed", minutes_ago=50)
        second_read = self.record(reread, playthrough=2, status="in_progress", minutes_ago=10)
        harbor = self.work("Harbor Lights", MediaItem.MediaType.TV)
        season_one = self.season(harbor, 1, playthrough=1, status="completed", minutes_ago=40)
        season_one_again = self.season(harbor, 1, playthrough=2, status="in_progress", minutes_ago=5)
        season_two = self.season(harbor, 2, status="planned", minutes_ago=20)
        harbor_special = self.season(harbor, 0, status="completed", minutes_ago=30)
        # A series with only a special stands for itself beside it; one grouping regular seasons gives way to them.
        extras = self.work("Backstage Reel", MediaItem.MediaType.TV)
        extras_special = self.season(extras, 0, status="completed", minutes_ago=45)
        extras_series = self.touched(extras_special.parent_entry, 35)

        self.assertEqual(
            self.shown(grouping="none"),
            [season_one_again.id, second_read.id, season_two.id, harbor_special.id, extras_series.id, extras_special.id],
        )
        self.assertEqual(
            self.shown(duplicates="all", grouping="none"),
            [
                season_one_again.id, second_read.id, season_two.id, harbor_special.id, extras_series.id,
                season_one.id, extras_special.id, first_read.id,
            ],
        )

    def test_a_category_follows_the_records_own_filing(self):
        filed_as_book = self.work("Quiet Orchard", MediaItem.MediaType.MANGA)
        as_book = self.record(filed_as_book, library_category=MediaItem.MediaType.BOOK)
        comic = self.record(self.work("Copper Kite", MediaItem.MediaType.MANGA))

        self.assertEqual(self.shown(category=MediaItem.MediaType.BOOK), [as_book.id])
        self.assertEqual(self.shown(category=MediaItem.MediaType.MANGA), [comic.id])

    def test_the_works_view_leaves_seasons_out(self):
        harbor = self.work("Harbor Lights", MediaItem.MediaType.TV)
        season = self.season(harbor, 1)
        film = self.record(self.work("Night Ferry", MediaItem.MediaType.MOVIE), minutes_ago=10)

        self.assertEqual(self.shown(top_level_entries(self.user), grouping="none"), [season.parent_entry_id, film.id])

    def test_another_users_records_stay_out(self):
        neighbour = get_user_model().objects.create_user(username="list-neighbour")
        TrackingEntry.objects.create(user=neighbour, media=self.work("Borrowed Book", MediaItem.MediaType.BOOK))

        self.assertEqual(self.shown(), [])
        self.assertEqual(library_counts(self.user)["book"], {"cards": 0, "records": 0})


class LibraryOrderTests(LibraryListTestCase):
    def test_titles_compare_in_the_screen_language(self):
        titles = ["Zebra Crossing", "가을 정류장", "Apple Orchard", "あおぞら", "나비 효과"]
        ids = {title: self.record(self.work(title)).id for title in titles}
        # Each language's order as the browser compares it (`localeCompare` with the locale).
        expected = {
            "ko-KR": ["가을 정류장", "나비 효과", "Apple Orchard", "Zebra Crossing", "あおぞら"],
            "en-US": ["Apple Orchard", "Zebra Crossing", "가을 정류장", "나비 효과", "あおぞら"],
            "ja-JP": ["Apple Orchard", "Zebra Crossing", "あおぞら", "가을 정류장", "나비 효과"],
        }
        for locale, order in expected.items():
            with self.subTest(locale=locale):
                self.assertEqual(self.shown(sort="title", grouping="none", locale=locale), [ids[title] for title in order])

    def test_a_works_cards_stay_together_in_season_and_playthrough_order_under_its_title(self):
        harbor = self.work("Harbor Lights", MediaItem.MediaType.TV)
        season_two = self.season(harbor, 2, minutes_ago=1)
        season_one_again = self.season(harbor, 1, playthrough=2, minutes_ago=2)
        season_one = self.season(harbor, 1, playthrough=1, minutes_ago=3)
        special = self.season(harbor, 0, minutes_ago=4)
        anchor = self.record(self.work("Anchor Point", MediaItem.MediaType.TV))

        self.assertEqual(
            self.shown(duplicates="all", sort="title", grouping="none"),
            [anchor.id, special.id, season_one.id, season_one_again.id, season_two.id],
        )

    def test_works_of_the_same_title_keep_their_cards_apart(self):
        remake = self.work("Harbor Lights", MediaItem.MediaType.TV)
        original = self.work("Harbor Lights", MediaItem.MediaType.TV)
        cards = [
            self.season(original, 2, minutes_ago=1), self.season(remake, 1, minutes_ago=2),
            self.season(original, 1, minutes_ago=3), self.season(remake, 2, minutes_ago=4),
        ]
        by_work = sorted(cards, key=lambda card: (card.media_id, card.season_number))

        self.assertEqual(self.shown(sort="title", grouping="none"), [card.id for card in by_work])

    def test_release_years_go_newest_first_without_a_year_last_and_ties_by_title(self):
        undated = self.record(self.work("Unknown Shore"))
        older = self.record(self.work("Amber Coast", release_year=2019))
        later = self.record(self.work("Lantern Bay", release_year=2023))
        same_year = self.record(self.work("가을 정류장", release_year=2023))

        self.assertEqual(
            self.shown(sort="release", grouping="none", locale="ko-KR"), [same_year.id, later.id, older.id, undated.id]
        )
        self.assertEqual(
            self.shown(sort="release", grouping="none", locale="en-US"), [later.id, same_year.id, older.id, undated.id]
        )

    def test_progress_counts_a_finished_record_without_a_total_as_whole_and_any_other_as_none(self):
        halfway = self.record(self.work("Long Road"), status="in_progress", progress=6, total=12, minutes_ago=20)
        also_halfway = self.record(self.work("Short Road"), status="paused", progress=2, total=4, minutes_ago=5)
        finished_untold = self.record(self.work("Old Road"), status="completed", minutes_ago=30)
        reading_untold = self.record(self.work("Open Road"), status="in_progress", progress=40, minutes_ago=1)
        nearly = self.record(self.work("Final Road"), status="in_progress", progress=11, total=12, minutes_ago=40)

        self.assertEqual(
            self.shown(sort="progress", grouping="none"),
            [finished_untold.id, nearly.id, also_halfway.id, halfway.id, reading_untold.id],
        )

    def test_equal_shares_of_different_totals_compare_equal(self):
        tenth_of_one = self.record(self.work("Thin Road"), status="in_progress", progress="0.1", total=1, minutes_ago=10)
        tenth_of_eleven = self.record(self.work("Wide Road"), status="in_progress", progress="1.1", total=11, minutes_ago=20)

        self.assertEqual(self.shown(sort="progress", grouping="none"), [tenth_of_one.id, tenth_of_eleven.id])

    def test_records_updated_at_the_same_moment_end_on_the_newer_record(self):
        older = self.record(self.work("Twin Peaks Road"))
        newer = self.record(self.work("Twin Lakes Road"))
        TrackingEntry.objects.filter(id__in=[older.id, newer.id]).update(updated_at=self.now)

        self.assertEqual(self.shown(grouping="none"), [newer.id, older.id])

    def test_grouping_by_status_puts_the_status_order_first(self):
        dropped = self.record(self.work("Cold Trail"), status="dropped", minutes_ago=1)
        paused = self.record(self.work("Still Water"), status="paused", minutes_ago=2)
        completed = self.record(self.work("Last Light"), status="completed", minutes_ago=3)
        planned_late = self.record(self.work("Next Spring"), status="planned", minutes_ago=4)
        planned = self.record(self.work("First Frost"), status="planned", minutes_ago=6)
        watching = self.record(self.work("Morning Tide"), status="in_progress", minutes_ago=5)

        self.assertEqual(
            self.shown(), [watching.id, planned_late.id, planned.id, completed.id, paused.id, dropped.id]
        )


class LibraryPageTests(LibraryListTestCase):
    def a_library_with_every_tie(self):
        """Cards that tie on every sort's leading keys: same titles, same moments, years and seasons missing, equal
        shares, and statuses on both sides of a group boundary."""
        harbor = self.work("Harbor Lights", MediaItem.MediaType.TV, release_year=2023)
        remake = self.work("Harbor Lights", MediaItem.MediaType.TV)
        self.season(harbor, 0, status="completed", minutes_ago=3)
        self.season(harbor, 1, status="in_progress", progress=5, total=10, minutes_ago=3)
        self.season(remake, 1, status="in_progress", progress=1, total=2, minutes_ago=3)
        self.season(remake, 2, status="planned", minutes_ago=9)
        reread = self.work("Paper Lanterns", release_year=2023)
        self.record(reread, playthrough=1, status="completed", minutes_ago=3)
        self.record(reread, playthrough=2, status="paused", progress=3, total=6, minutes_ago=7)
        self.record(self.work("가을 정류장", MediaItem.MediaType.TV), status="dropped", minutes_ago=7)
        self.record(self.work("Unknown Shore", MediaItem.MediaType.TV), status="completed", minutes_ago=1)
        self.record(self.work("Amber Coast", MediaItem.MediaType.TV, release_year=2019), status="planned", minutes_ago=3)
        # A series with only a special shows its own card beside the special's, under one title.
        self.season(self.work("Backstage Reel", MediaItem.MediaType.TV), 0, status="completed", minutes_ago=3)

    def walk(self, *, limit, **view):
        ids, offset = [], 0
        while offset is not None:
            page = library_page(self.user, offset=offset, limit=limit, **view)
            ids += [row["id"] for row in page["items"]]
            offset = page["next_offset"]
        return ids

    def test_pages_put_together_are_the_whole_view_in_every_order(self):
        self.a_library_with_every_tie()
        for sort in ("recent", "title", "release", "progress"):
            for grouping in ("status", "none"):
                for duplicates in ("latest", "all"):
                    view = {"sort": sort, "grouping": grouping, "duplicates": duplicates}
                    whole = self.shown(sort=sort, grouping=grouping, duplicates=duplicates)
                    with self.subTest(**view):
                        self.assertEqual(self.walk(limit=1, **view), whole)
                        self.assertEqual(self.walk(limit=3, **view), whole)

    def test_a_page_ending_on_the_last_card_points_nowhere_and_one_past_the_end_is_empty(self):
        cards = [self.record(self.work(f"Road {number}"), minutes_ago=number).id for number in range(4)]

        last = library_page(self.user, grouping="none", offset=2, limit=2)

        self.assertEqual(([row["id"] for row in last["items"]], last["next_offset"]), (cards[2:], None))
        self.assertEqual(library_page(self.user, offset=4, limit=2), {"items": [], "next_offset": None})

    def test_status_and_search_narrow_the_view_after_the_latest_playthrough_is_picked(self):
        reread = self.work("Paper Lanterns", release_year=2021)
        self.record(reread, playthrough=1, status="completed")
        rereading = self.record(reread, playthrough=2, status="in_progress")
        other = self.record(self.work("Harbor Lights", release_year=2021), status="completed", minutes_ago=5)
        juice = self.record(self.work("100% Orange"), minutes_ago=6)
        self.record(self.work("100 Days"), minutes_ago=7)

        def ids(**view):
            return [row["id"] for row in library_page(self.user, **view)["items"]]

        self.assertEqual(ids(status="completed"), [other.id])
        self.assertEqual(ids(query=" lanterns "), [rereading.id])
        # The year counts, as the screens show it beside the title.
        self.assertEqual(ids(query="2021", grouping="none"), [rereading.id, other.id])
        # Taken as typed, not as a pattern.
        self.assertEqual(ids(query="100%"), [juice.id])


class LibraryPageApiTests(LibraryListTestCase):
    def setUp(self):
        super().setUp()
        self.client = CatalogClient()
        self.client.force_login(self.user)

    def test_pages_and_counts_are_served_with_titles_in_the_users_language(self):
        preferences = get_user_preferences(self.user)
        preferences.locale = UserPreferences.Locale.ENGLISH
        preferences.save()
        autumn = self.record(self.work("가을 정류장"))
        apple = self.record(self.work("Apple Orchard"))

        first = self.client.get("/api/media/library/page", {"sort": "title", "grouping": "none", "limit": 1}).json()
        rest = self.client.get(
            "/api/media/library/page", {"sort": "title", "grouping": "none", "limit": 1, "offset": first["next_offset"]}
        ).json()

        self.assertEqual([row["id"] for row in first["items"] + rest["items"]], [apple.id, autumn.id])
        self.assertEqual(rest["items"][0]["item"]["title"], "가을 정류장")
        self.assertIsNone(rest["next_offset"])
        # The language a screen names holds for its pages, whatever the setting says by then.
        korean = self.client.get("/api/media/library/page", {"sort": "title", "grouping": "none", "locale": "ko-KR"}).json()
        self.assertEqual([row["id"] for row in korean["items"]], [autumn.id, apple.id])
        self.assertEqual(self.client.get("/api/media/library/counts").json()["anime"], {"cards": 2, "records": 2})

    def test_a_full_title_with_its_year_is_searched(self):
        title = "가" * 255
        work = self.record(self.work(title, release_year=2024))

        page = self.client.get("/api/media/library/page", {"q": f"{title} 2024"}).json()

        self.assertEqual([row["id"] for row in page["items"]], [work.id])

    def test_a_view_the_screens_do_not_offer_is_refused(self):
        refused = ({"sort": "rating"}, {"limit": 0}, {"offset": -1}, {"unit": "seasons"}, {"category": "comic"}, {"locale": "fr-FR"})
        for view in refused:
            with self.subTest(view=view):
                response = self.client.get("/api/media/library/page", view)
                self.assertEqual((response.status_code, response.json()["code"]), (422, "invalid_request"))


class LibraryCountsTests(LibraryListTestCase):
    def test_counts_are_each_categorys_latest_cards_and_all_its_records(self):
        reread = self.work("Paper Lanterns", MediaItem.MediaType.MANGA)
        self.record(reread, playthrough=1, status="completed")
        self.record(reread, playthrough=2)
        harbor = self.work("Harbor Lights", MediaItem.MediaType.TV)
        self.season(harbor, 1, playthrough=1)
        self.season(harbor, 1, playthrough=2)
        self.season(harbor, 2)
        self.record(self.work("Quiet Orchard", MediaItem.MediaType.MANGA), library_category=MediaItem.MediaType.BOOK)

        counts = library_counts(self.user)

        self.assertEqual(counts["manga"], {"cards": 1, "records": 2})
        # The series grouping its seasons is not a card of its own.
        self.assertEqual(counts["tv"], {"cards": 2, "records": 3})
        self.assertEqual(counts["book"], {"cards": 1, "records": 1})
        self.assertEqual(counts["movie"], {"cards": 0, "records": 0})


class LibraryPageRowsTests(LibraryListTestCase):
    def test_a_page_reads_its_works_other_records(self):
        rewatch = self.work("Signal Fire", release_year=2024, metadata={"raw": {"status": "RELEASING"}})
        first = self.record(rewatch, playthrough=1, status="in_progress", score=8)
        second = self.record(rewatch, playthrough=2, status="planned")
        ReleaseEvent.objects.create(
            media=rewatch, source="anilist", source_event_id="signal-fire-5", episode_number=5,
            airs_at=self.now + timedelta(days=2),
        )
        harbor = self.work("Harbor Lights", MediaItem.MediaType.TV)
        series = self.season(harbor, 1).parent_entry

        rows = library_page_rows(self.user, [second, series])
        first_alone = library_page_rows(self.user, [first])[0]

        self.assertEqual([row["id"] for row in rows], [second.id, series.id])
        # The last score given, on an earlier playthrough.
        self.assertEqual(rows[0]["last_score"], 8.0)
        # The next episode goes on the latest playthrough, even on a page without it.
        self.assertEqual(rows[0]["item"]["next_release"]["episode_number"], 5)
        self.assertIsNone(first_alone["item"]["next_release"])
        # The series groups the season the page leaves out.
        self.assertEqual(rows[1]["scope"]["kind"], "season_group")

    def test_a_record_deleted_since_the_page_was_picked_is_left_out(self):
        kept = self.record(self.work("Morning Tide"))
        gone = self.record(self.work("Cold Trail"))
        page = [kept, gone]
        TrackingEntry.objects.filter(id=gone.id).delete()

        self.assertEqual([row["id"] for row in library_page_rows(self.user, page)], [kept.id])


class HomeSectionTests(LibraryListTestCase):
    def section(self, key):
        return list(home_section_entries(self.user, key).values_list("id", flat=True))

    def test_a_status_section_shows_the_latest_cards_of_that_status_newest_first(self):
        reread = self.work("Paper Lanterns", MediaItem.MediaType.MANGA)
        self.record(reread, playthrough=1, status="completed", minutes_ago=50)
        rereading = self.record(reread, playthrough=2, status="in_progress", minutes_ago=30)
        harbor = self.work("Harbor Lights", MediaItem.MediaType.TV)
        season_two = self.season(harbor, 2, status="in_progress", minutes_ago=10)
        self.season(harbor, 1, status="completed", minutes_ago=40)
        planned = self.record(self.work("Night Ferry"), status="planned", minutes_ago=20)

        # The finished first read is not the work's card any more, and the series grouping its seasons is no card.
        self.assertEqual(self.section("in_progress"), [season_two.id, rereading.id])
        self.assertEqual(self.section("planned"), [planned.id])
        self.assertEqual(len(self.section("completed")), 1)
        self.assertEqual(self.section("recent")[:3], [season_two.id, planned.id, rereading.id])

    def test_a_category_section_shows_that_categorys_cards(self):
        lanterns = self.record(self.work("Paper Lanterns", MediaItem.MediaType.MANGA), minutes_ago=10)
        self.record(self.work("Night Ferry"), minutes_ago=5)

        self.assertEqual(self.section("manga"), [lanterns.id])

    def test_high_scores_go_by_the_last_given_score_and_then_the_newest_change(self):
        reread = self.work("Paper Lanterns")
        self.record(reread, playthrough=1, status="completed", score=9, minutes_ago=50)
        # Rewatching without a score yet still shows the score the work was last given.
        rereading = self.record(reread, playthrough=2, status="in_progress", minutes_ago=40)
        ferry = self.record(self.work("Night Ferry"), score=9, minutes_ago=10)
        orchard = self.record(self.work("Apple Orchard"), score=7, minutes_ago=5)
        self.record(self.work("Quiet Hill"), minutes_ago=1)
        harbor = self.work("Harbor Lights", MediaItem.MediaType.TV)
        self.season(harbor, 1, playthrough=1, status="completed", score=10, minutes_ago=60)
        season_again = self.season(harbor, 1, playthrough=2, status="in_progress", minutes_ago=30)

        self.assertEqual(self.section("highly_rated"), [season_again.id, ferry.id, rereading.id, orchard.id])

    def test_another_users_records_stay_out(self):
        other = get_user_model().objects.create_user(username="other-reader")
        TrackingEntry.objects.create(user=other, media=self.work("Night Ferry"), score=10)

        self.assertEqual(self.section("recent"), [])
        self.assertEqual(self.section("highly_rated"), [])


class HomeSectionApiTests(LibraryListTestCase):
    def setUp(self):
        super().setUp()
        self.client = CatalogClient()
        self.client.force_login(self.user)

    def home(self, *sections):
        return self.client.get("/api/media/library/home", {"section": list(sections)})

    def test_the_named_sections_come_in_the_homes_order_with_as_many_cards_as_each_shows(self):
        ferry = self.record(self.work("Night Ferry"), status="in_progress", score=8, minutes_ago=10)
        orchard = self.record(self.work("Apple Orchard"), status="in_progress", minutes_ago=5)
        self.record(self.work("Quiet Hill"), status="in_progress", minutes_ago=20)

        sections = self.home("highly_rated:12", "in_progress:2").json()

        # A card in two sections comes in both.
        self.assertEqual([section["key"] for section in sections], ["highly_rated", "in_progress"])
        self.assertEqual([row["id"] for row in sections[0]["items"]], [ferry.id])
        self.assertEqual(sections[0]["items"][0]["last_score"], 8)
        self.assertEqual([row["id"] for row in sections[1]["items"]], [orchard.id, ferry.id])
        self.assertEqual(self.client.get("/api/media/library/home").json(), [])

    def test_a_section_the_home_cannot_show_is_refused(self):
        refused = (
            ["list:12"], ["comic:12"], ["recent"], ["recent:0"], ["recent:31"], ["recent:１２"], ["recent:12", "recent:6"],
        )
        for sections in refused:
            with self.subTest(sections=sections):
                response = self.home(*sections)
                self.assertEqual((response.status_code, response.json()["code"]), (422, "invalid_request"))

    def test_home_sections_cost_the_same_few_queries_however_many_cards_they_show(self):
        def read_home():
            with CaptureQueriesContext(connection) as queries:
                sections = self.home("in_progress:12", "recent:12", "highly_rated:12", "anime:12").json()
            return [len(section["items"]) for section in sections], len(queries)

        for number in range(3):
            self.record(self.work(f"Ferry {number}"), status="in_progress", score=number + 1, minutes_ago=number)
        few_cards, few_queries = read_home()
        for number in range(3, 60):
            self.record(self.work(f"Ferry {number}"), status="in_progress", score=number % 9 + 1, minutes_ago=number)
        full_cards, full_queries = read_home()

        # The sections show more cards in the larger library, so a query per card would tell.
        self.assertEqual((few_cards, full_cards), ([3, 3, 3, 3], [12, 12, 12, 12]))
        self.assertEqual(full_queries, few_queries)


class OneCategoryPerWorkMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0072_release_event_type_fields")
    migrate_to = ("media", "0073_one_category_per_work")

    def test_a_split_work_takes_its_series_or_latest_playthroughs_category(self):
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        old = executor.loader.project_state([self.migrate_from]).apps
        Media, Entry = old.get_model("media", "MediaItem"), old.get_model("media", "TrackingEntry")
        user = get_user_model().objects.create_user(username="split-filer")
        drama = Media.objects.create(media_type="tv", title="Harbor Lights", slug="harbor-lights", primary_provider="tmdb", primary_provider_id="harbor")
        comic = Media.objects.create(media_type="manga", title="Paper Lanterns", slug="paper-lanterns", primary_provider="anilist", primary_provider_id="lanterns")
        series = Entry.objects.create(user_id=user.id, media=drama, kind="tv_series", series_progress="seasons", library_category="anime")
        Entry.objects.create(user_id=user.id, media=drama, kind="tv_season", parent_entry=series, season_number=1, library_category="")
        Entry.objects.create(user_id=user.id, media=comic, kind="work", playthrough=1, library_category="book")
        Entry.objects.create(user_id=user.id, media=comic, kind="work", playthrough=2, library_category="")
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_to])
            filed = {
                media: set(TrackingEntry.objects.filter(user=user, media__slug=media).values_list("library_category", flat=True))
                for media in ("harbor-lights", "paper-lanterns")
            }
            self.assertEqual(filed, {"harbor-lights": {"anime"}, "paper-lanterns": {""}})
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())


class CollageShelfTests(LibraryListTestCase):
    def test_the_score_order_reads_a_work_without_its_own_score_by_its_last_one_then_newest_then_title(self):
        rated = self.record(self.work("Night Ferry"), status="completed", score=9, minutes_ago=30)
        reread = self.work("Paper Lanterns")
        self.record(reread, playthrough=1, status="completed", score=7, minutes_ago=60)
        # Its latest playthrough has no score yet, so its last given one places it.
        rereading = self.record(reread, playthrough=2, status="in_progress", minutes_ago=5)
        unrated = self.record(self.work("Ash Garden"), status="planned", minutes_ago=1)
        tied_b = self.record(self.work("Birch Lane"), status="completed", score=8, minutes_ago=20)
        tied_a = self.record(self.work("Amber Field"), status="completed", score=8, minutes_ago=20)

        page = library_page(self.user, unit="works", grouping="none", sort="score")
        self.assertEqual([row["id"] for row in page["items"]], [rated.id, tied_a.id, tied_b.id, rereading.id, unrated.id])

    def test_a_group_reads_each_works_latest_playthrough_before_its_status(self):
        reread = self.work("Paper Lanterns")
        self.record(reread, playthrough=1, status="completed", minutes_ago=60)
        rereading = self.record(reread, playthrough=2, status="in_progress", minutes_ago=5)

        # Its first read was completed, but the work is in progress now.
        completed = library_page(self.user, unit="works", status="completed", grouping="none", with_total=True)
        self.assertEqual((completed["items"], completed["total"]), ([], 0))
        in_progress = library_page(self.user, unit="works", status="in_progress", grouping="none", with_total=True)
        self.assertEqual(([row["id"] for row in in_progress["items"]], in_progress["total"]), ([rereading.id], 1))

    def test_a_page_counts_its_view_only_when_asked(self):
        for index in range(3):
            self.record(self.work(f"Lantern {index}"), status="planned", minutes_ago=index)
        self.record(self.work("Elsewhere"), status="completed")

        self.assertNotIn("total", library_page(self.user, unit="works", status="planned", limit=2))
        first = library_page(self.user, unit="works", status="planned", limit=2, with_total=True)
        self.assertEqual((len(first["items"]), first["total"]), (2, 3))
        whole = library_page(self.user, unit="works", status="planned", limit=5, with_total=True)
        self.assertEqual(whole["total"], 3)

    def test_filling_skips_the_board_works_by_their_full_key_and_counts_the_rest(self):
        movie = self.work("Twin Harbor", MediaItem.MediaType.MOVIE)
        # The same TMDB number as a series is another work.
        series = MediaItem.objects.create(
            media_type=MediaItem.MediaType.TV, title="Twin Harbor", primary_provider="tmdb", primary_provider_id=movie.primary_provider_id
        )
        on_board = self.record(movie, status="completed", score=9)
        same_number = self.record(series, status="completed", score=8)
        others = [self.record(self.work(f"Field {index}"), status="completed", score=7 - index) for index in range(3)]

        filled = shelf_fill(self.user, status="completed", placed=[f"tmdb:movie:{movie.primary_provider_id}", "broken"], limit=2)
        self.assertEqual(filled["total"], 4)
        self.assertEqual([row["id"] for row in filled["items"]], [same_number.id, others[0].id])
        self.assertNotIn(on_board.id, [row["id"] for row in filled["items"]])
        # A full board still learns whether anything new is left.
        self.assertEqual(shelf_fill(self.user, status="completed", placed=[], limit=0), {"total": 5, "items": []})

    def test_a_work_restored_without_its_provider_is_skipped_by_its_key_too(self):
        restored = MediaItem.objects.create(media_type=MediaItem.MediaType.BOOK, title="Old Notebook", primary_provider="", primary_provider_id="")
        self.record(restored, status="completed", score=9)
        other = self.record(self.work("New Notebook", MediaItem.MediaType.BOOK), status="completed", score=8)

        filled = shelf_fill(self.user, status="completed", placed=[":book:"], limit=1)
        self.assertEqual((filled["total"], [row["id"] for row in filled["items"]]), (1, [other.id]))

    def test_works_restored_without_their_provider_fill_one_cell_as_their_shared_key_does(self):
        first = MediaItem.objects.create(media_type=MediaItem.MediaType.BOOK, title="Old Notebook", primary_provider="", primary_provider_id="")
        second = MediaItem.objects.create(media_type=MediaItem.MediaType.BOOK, title="Older Notebook", primary_provider="", primary_provider_id="")
        kept = self.record(first, status="completed", score=10)
        self.record(second, status="completed", score=9)
        other = self.record(self.work("New Notebook", MediaItem.MediaType.BOOK), status="completed", score=8)

        filled = shelf_fill(self.user, status="completed", placed=[], limit=2)
        self.assertEqual((filled["total"], [row["id"] for row in filled["items"]]), (2, [kept.id, other.id]))
        self.assertEqual(shelf_fill(self.user, status="completed", placed=[], limit=5)["total"], 2)

    def test_the_fill_api_answers_a_group_in_its_order(self):
        client = CatalogClient()
        client.force_login(self.user)
        picked = self.record(self.work("Kite Hill", MediaItem.MediaType.MANGA), status="planned", score=6)
        self.record(self.work("Kite Hill", MediaItem.MediaType.BOOK), status="planned", score=9)

        response = client.post(
            "/api/media/library/shelf-fill", {"category": "manga", "q": "kite", "placed": [], "limit": 5}, content_type="application/json"
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual((response.json()["total"], [row["id"] for row in response.json()["items"]]), (1, [picked.id]))
        too_many = client.post("/api/media/library/shelf-fill", {"limit": 101}, content_type="application/json")
        self.assertEqual(too_many.status_code, 422)
