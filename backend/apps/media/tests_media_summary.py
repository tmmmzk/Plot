import importlib
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from io import StringIO
from unittest.mock import patch

from django.apps import apps as django_apps
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.db import DatabaseError, close_old_connections, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import SimpleTestCase, TestCase, TransactionTestCase, skipUnlessDBFeature
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from .media_summary import NEVER_REFRESHED, derived_values, detail_refresh_due_at
from .metadata import update_media_from_detail
from .models import MediaFacet, MediaItem, MediaList, MediaListItem, TrackingEntry
from .contributors import ingest_contributors
from .details import ingest_details, migrate_details
from .publication import ingest_publication

METADATA_COLUMN = '"media_mediaitem"."metadata"'


def anilist_media(provider_id: str, **raw) -> MediaItem:
    return MediaItem.objects.create(
        media_type="anime",
        title=f"Anime {provider_id}",
        primary_provider="anilist",
        primary_provider_id=provider_id,
        poster_url=f"https://images.example.com/posters/{provider_id}.jpg",
        # Stored the way a fetched work is, with its runtime already in the screen facts.
        metadata=migrate_details("anilist", "anime", {"raw": {
            "status": "RELEASING",
            "duration": 24,
            "startDate": {"year": 2024, "month": 4, "day": 5},
            **raw,
        }}),
    )


# Stored metadata from each provider and the summaries derived from it.
SUMMARY_SAMPLES = [
    (
        "anilist", "anime",
        {"status": "RELEASING", "format": "TV", "source": "MANGA", "season": "SPRING", "averageScore": 82, "duration": 24,
         "startDate": {"year": 2024, "month": 4, "day": 5}, "genres": ["Drama", "Sci-Fi"], "studios": {"nodes": [{"name": "Studio Lumen"}]}, "episodes": 12},
        {"library_category": "anime", "media_status": "RELEASING", "release_date": "2024-04-05", "duration_minutes": 24,
         "media_format": "TV", "release_status": "ongoing", "source": "MANGA", "season": "SPRING", "average_score": 8.2,
         "language": "", "episode_count": 12, "page_count": None},
        {("genre", "SF"), ("genre", "드라마"), ("studio", "Studio Lumen")},
    ),
    (
        "tmdb", "tv",
        {"status": "Returning Series", "vote_average": 8.1, "episode_run_time": [45], "first_air_date": "2023-01-10",
         "genres": [{"id": 10765, "name": "Sci-Fi & Fantasy"}], "production_companies": [{"name": "HBO"}],
         "created_by": [{"name": "Craig Mazin"}], "original_language": "en", "number_of_episodes": 9},
        {"library_category": "tv", "media_status": "Returning Series", "release_date": "2023-01-10", "duration_minutes": 45,
         "media_format": "TV", "release_status": "ongoing", "source": "", "season": "", "average_score": 8.1,
         "language": "en", "episode_count": 9, "page_count": None},
        {("creator", "Craig Mazin"), ("genre", "SF"), ("genre", "판타지"), ("studio", "HBO"), ("language", "en")},
    ),
    (
        "tmdb", "movie",
        {"status": "Released", "vote_average": 7.4, "runtime": 118, "release_date": "2016-08-26",
         "genres": [{"id": 16, "name": "애니메이션"}], "credits": {"crew": [{"name": "신카이 마코토", "job": "Director"}]}, "original_language": "ja"},
        {"library_category": "anime", "media_status": "Released", "release_date": "2016-08-26", "duration_minutes": 118,
         "media_format": "MOVIE", "release_status": "finished", "source": "", "season": "", "average_score": 7.4,
         "language": "ja", "episode_count": None, "page_count": None},
        {("creator", "신카이 마코토"), ("genre", "애니메이션"), ("language", "ja")},
    ),
    (
        "igdb", "game",
        {"genres": [{"name": "Role-playing (RPG)"}], "platforms": [{"name": "PC (Microsoft Windows)"}],
         "involved_companies": [{"company": {"name": "FromSoftware"}, "developer": True},
                                {"company": {"name": "Bandai Namco Entertainment"}, "publisher": True}], "total_rating": 94.5,
         "release_date_text": "2022-02-25", "first_release_date": 1645747200, "game_status": {"status": "Released"}},
        {"library_category": "game", "media_status": "Released", "release_date": "2022-02-25", "duration_minutes": None,
         "media_format": "", "release_status": "", "source": "", "season": "", "average_score": 9.45,
         "language": "", "episode_count": None, "page_count": None},
        {("genre", "RPG"), ("platform", "PC (Microsoft Windows)"), ("publisher", "Bandai Namco Entertainment"),
         ("studio", "FromSoftware")},
    ),
    (
        "yes24", "book",
        {"author": "하루노 미즈키 글,그림/윤바다 역", "publisher": "새봄출판", "publishDate": "2023-05-10", "starScore": 9.6,
         "itemFormat": "128*188mm", "itemStatus": "판매중", "pages": "192쪽"},
        {"library_category": "book", "media_status": "", "release_date": "2023-05-10", "duration_minutes": None,
         "media_format": "", "release_status": "", "source": "", "season": "", "average_score": 9.6,
         "language": "", "episode_count": None, "page_count": 192},
        {("creator", "하루노 미즈키"), ("publisher", "새봄출판")},
    ),
    (
        "national-library-korea", "book",
        {"AUTHOR": "저자: 서하늘 ;역자: Clara Wells", "REAL_PUBLISH_DATE": "20140519"},
        {"library_category": "book", "media_status": "", "release_date": "2014-05-19", "duration_minutes": None,
         "media_format": "", "release_status": "", "source": "", "season": "", "average_score": None,
         "language": "", "episode_count": None, "page_count": None},
        {("creator", "서하늘")},
    ),
    (
        "open-library", "book",
        {"author_name": ["Andy Weir"], "subject": ["Fiction"],
         "_edition": {"publishers": ["Ballantine Books"], "languages": [{"key": "/languages/eng"}], "number_of_pages": 496,
                      "physical_format": "Paperback", "publish_date": "2021-05-04"}},
        {"library_category": "book", "media_status": "", "release_date": "2021-05-04", "duration_minutes": None,
         "media_format": "", "release_status": "", "source": "", "season": "", "average_score": None,
         "language": "en", "episode_count": None, "page_count": 496},
        {("creator", "Andy Weir"), ("publisher", "Ballantine Books"), ("language", "en")},
    ),
    (
        # A search result without an edition: its publisher list covers every edition, so none is kept.
        "open-library", "book",
        {"author_name": ["George Orwell"], "publisher": ["Penguin", "Gallimard"], "first_publish_year": 1949,
         "number_of_pages_median": 328},
        {"library_category": "book", "media_status": "", "release_date": "1949", "duration_minutes": None,
         "media_format": "", "release_status": "", "source": "", "season": "", "average_score": None,
         "language": "", "episode_count": None, "page_count": None},
        {("creator", "George Orwell")},
    ),
    (
        "kakao-books", "book",
        {"authors": ["서하늘"], "publisher": "달빛서가", "datetime": "2014-05-19T00:00:00.000+09:00", "status": "정상판매"},
        {"library_category": "book", "media_status": "", "release_date": "2014-05-19", "duration_minutes": None,
         "media_format": "", "release_status": "", "source": "", "season": "", "average_score": None,
         "language": "", "episode_count": None, "page_count": None},
        {("creator", "서하늘"), ("publisher", "달빛서가")},
    ),
    (
        "naver-books", "book",
        {"author": "서하늘", "publisher": "달빛서가", "pubdate": "20140519"},
        {"library_category": "book", "media_status": "", "release_date": "2014-05-19", "duration_minutes": None,
         "media_format": "", "release_status": "", "source": "", "season": "", "average_score": None,
         "language": "", "episode_count": None, "page_count": None},
        {("creator", "서하늘"), ("publisher", "달빛서가")},
    ),
]


class TmdbGenreMigrationTests(TestCase):
    def test_english_tmdb_genres_in_smart_list_conditions_become_the_library_names(self):
        migration = importlib.import_module("apps.media.migrations.0065_tmdb_genres_by_id")
        user = get_user_model().objects.create_user(username="genre-rules")
        rules = {"sort": "title", "conditions": [
            {"field": "genre", "values": ["Drama", "Sci-Fi & Fantasy", "액션"]},
            {"field": "studio", "values": ["Drama"]},
        ]}
        media_list = MediaList.objects.create(user=user, title="Genres", kind=MediaList.Kind.SMART, rules=rules)

        migration.translate_smart_list_genres(django_apps, None)

        media_list.refresh_from_db()
        self.assertEqual(media_list.rules["conditions"], [
            {"field": "genre", "values": ["드라마", "SF", "판타지", "액션"]},
            {"field": "studio", "values": ["Drama"]},
        ])


class MediaSummarySampleTests(SimpleTestCase):
    def test_provider_samples_derive_the_expected_summaries(self):
        for provider, media_type, raw, values, facets in SUMMARY_SAMPLES:
            with self.subTest(provider=provider, media_type=media_type):
                # Never refreshed, so details are due right away unless the provider has none to fetch.
                due = None if provider == "naver-books" else NEVER_REFRESHED
                expected = {**values, "detail_refresh_due_at": due}
                _, metadata = ingest_publication({"raw": raw}, provider, media_type, raw, release_year=None)
                metadata = ingest_contributors(metadata, provider, media_type, raw)
                metadata = ingest_details(metadata, provider, media_type, raw)
                self.assertEqual(derived_values(provider, "9788900000023", media_type, metadata), (expected, facets))

    def test_stored_korean_tmdb_genres_move_to_english_names(self):
        migration = importlib.import_module("apps.media.migrations.0065_tmdb_genres_by_id")
        # The stored response's ids decide; without them the Korean names TMDB gave are read.
        self.assertEqual(migration._english(["SF & 판타지"], [{"id": 10765, "name": "SF & 판타지"}]), ["Sci-Fi & Fantasy"])
        self.assertEqual(migration._english(["SF & 판타지", "드라마", "Kids"], None), ["Sci-Fi & Fantasy", "Drama", "Kids"])

    def test_tmdb_genres_stay_the_same_in_every_metadata_language(self):
        responses = {
            "ko": [{"id": 10765, "name": "Sci-Fi & Fantasy"}, {"id": 18, "name": "드라마"}],
            "en": [{"id": 10765, "name": "Sci-Fi & Fantasy"}, {"id": 18, "name": "Drama"}],
            "ja": [{"id": 10765, "name": "Sci-Fi & Fantasy"}, {"id": 18, "name": "ドラマ"}],
        }
        for language, genres in responses.items():
            with self.subTest(language=language):
                metadata = ingest_details({"raw": {"genres": genres}}, "tmdb", "tv", {"genres": genres})
                self.assertEqual(metadata["catalog"]["overview"]["genres"], ["Sci-Fi & Fantasy", "Drama"])
                _, facets = derived_values("tmdb", "1", "tv", metadata)
                self.assertEqual({key for kind, key in facets if kind == "genre"}, {"SF", "판타지", "드라마"})

    def test_detail_refresh_due_time_follows_the_work_state(self):
        refreshed = timezone.now().replace(microsecond=0)

        def due(status, ended=None, **stored):
            raw = {"status": status}
            if ended:
                raw["endDate"] = {"year": ended.year, "month": ended.month, "day": ended.day}
            return detail_refresh_due_at("anilist", "1", "anime", {**ingest_details({"raw": raw}, "anilist", "anime", raw), "detail_refreshed_at": refreshed.isoformat(), **stored})

        today = timezone.localdate()
        self.assertEqual(due("RELEASING"), refreshed + timedelta(days=1))
        # A work that just ended keeps refreshing daily; one that ended long ago waits 180 days.
        self.assertEqual(due("FINISHED", today - timedelta(days=10)), refreshed + timedelta(days=1))
        self.assertEqual(due("FINISHED", today - timedelta(days=60)), refreshed + timedelta(days=180))
        failed = refreshed + timedelta(days=2)
        self.assertEqual(due("RELEASING", detail_refresh_failed_at=failed.isoformat()), failed + timedelta(minutes=5))
        # Repeated failures back off: 5, 10, 20 minutes ... up to a day.
        self.assertEqual(due("RELEASING", detail_refresh_failed_at=failed.isoformat(), detail_refresh_failures=3), failed + timedelta(minutes=20))
        self.assertEqual(due("RELEASING", detail_refresh_failed_at=failed.isoformat(), detail_refresh_failures=40), failed + timedelta(days=1))
        self.assertEqual(detail_refresh_due_at("anilist", "1", "anime", {"raw": {}}), NEVER_REFRESHED)
        self.assertIsNone(detail_refresh_due_at("", "", "movie", {"raw": {}}))

    def test_book_ids_the_detail_lookup_cannot_take_are_never_due(self):
        for provider, provider_id in [
            ("kakao-books", "https://search.daum.net/search?w=bookpage&bookId=1000001"),
            ("kakao-books", "절판된 책의 제목"),
            ("national-library-korea", "CNTS-00099999999"),
            # Two different books' ISBNs cannot pick one result either.
            ("national-library-korea", "9788900000023 9788900000030"),
        ]:
            with self.subTest(provider=provider, provider_id=provider_id):
                self.assertIsNone(detail_refresh_due_at(provider, provider_id, "book", {"raw": {}}))
        # The ISBN10 and ISBN13 of the same book are one lookup.
        self.assertEqual(detail_refresh_due_at("kakao-books", "8900000020 9788900000023", "book", {"raw": {}}), NEVER_REFRESHED)


class MediaSummaryFieldTests(TestCase):
    def test_save_derives_summary_columns_from_metadata(self):
        media = anilist_media("1")
        media.refresh_from_db()
        self.assertEqual(
            (media.library_category, media.media_status, media.release_date, media.duration_minutes),
            ("anime", "RELEASING", "2024-04-05", 24),
        )

    def test_partial_save_resyncs_only_when_metadata_is_saved(self):
        media = anilist_media("1")
        MediaItem.objects.filter(pk=media.pk).update(media_status="STALE")
        media.refresh_from_db()

        media.title = "Renamed"
        media.save(update_fields=["title"])
        media.refresh_from_db()
        self.assertEqual(media.media_status, "STALE")

        media.metadata = ingest_details(media.metadata, "anilist", "anime", {"status": "FINISHED"})
        media.save(update_fields=["metadata"])
        media.refresh_from_db()
        self.assertEqual(media.media_status, "FINISHED")

    def test_saving_fields_that_feed_derived_values_resyncs_them(self):
        media = anilist_media("1", source="MANGA")
        self.assertEqual(MediaItem.objects.get(pk=media.pk).source, "MANGA")
        media.primary_provider = "tmdb"
        media.save(update_fields=["primary_provider"])
        self.assertEqual(MediaItem.objects.get(pk=media.pk).source, "")

    def test_detail_refresh_updates_summary_columns(self):
        media = anilist_media("1")
        update_media_from_detail(media, {"status": "FINISHED", "duration": 25})
        media.refresh_from_db()
        self.assertEqual((media.media_status, media.duration_minutes), ("FINISHED", 25))

    def test_sync_command_repairs_stale_rows(self):
        media = anilist_media("1")
        MediaItem.objects.filter(pk=media.pk).update(media_status="", duration_minutes=None)
        call_command("sync_media_summary", stdout=StringIO())
        media.refresh_from_db()
        self.assertEqual((media.media_status, media.duration_minutes), ("RELEASING", 24))

    def test_sync_command_rolls_back_summary_and_facets_on_failure(self):
        media = anilist_media("1", genres=["Drama"])
        media.metadata["raw"].update(status="FINISHED", genres=["Romance"])
        # Change metadata without save() so the stored summary is stale.
        MediaItem._base_manager.filter(pk=media.pk).update(metadata=media.metadata)
        replace = MediaFacet.replace

        def fail_after_replacing(facets):
            replace(facets)
            raise RuntimeError("facet write failed")

        with patch.object(MediaFacet, "replace", side_effect=fail_after_replacing):
            with self.assertRaisesMessage(RuntimeError, "facet write failed"):
                call_command("sync_media_summary", stdout=StringIO())

        media.refresh_from_db()
        self.assertEqual(media.media_status, "RELEASING")
        self.assertEqual(list(media.facets.values_list("key", flat=True)), ["드라마"])

    def test_sync_command_repairs_all_batches(self):
        media_ids = [anilist_media(str(index)).pk for index in range(3)]
        MediaItem.objects.filter(pk__in=media_ids).update(media_status="STALE")
        output = StringIO()
        with patch("apps.media.summary_sync.BATCH_SIZE", 2):
            call_command("sync_media_summary", stdout=output)
        self.assertEqual(MediaItem.objects.filter(pk__in=media_ids, media_status="RELEASING").count(), 3)
        self.assertIn("Updated 3 media summaries", output.getvalue())

    def test_sync_command_counts_media_whose_facets_changed(self):
        media = anilist_media("1", genres=["Drama"])
        media.facets.all().delete()
        output = StringIO()
        call_command("sync_media_summary", stdout=output)
        self.assertIn("Updated 1 media summaries", output.getvalue())
        self.assertEqual(list(media.facets.values_list("key", flat=True)), ["드라마"])


class MediaItemBulkWriteTests(TestCase):
    def test_bulk_writes_cannot_skip_summary_derivation(self):
        media = anilist_media("1")
        with self.assertRaisesMessage(TypeError, "cannot write metadata"):
            MediaItem.objects.filter(pk=media.pk).update(metadata={})
        media.primary_provider = "tmdb"
        with self.assertRaisesMessage(TypeError, "cannot write primary_provider"):
            MediaItem.objects.bulk_update([media], ["primary_provider", "title"])
        with self.assertRaisesMessage(TypeError, "must be created with save()"):
            MediaItem.objects.bulk_create([MediaItem(media_type="movie", title="Bulk")])
        media.refresh_from_db()
        self.assertEqual((media.primary_provider, media.media_status), ("anilist", "RELEASING"))

    def test_other_fields_can_still_be_written_in_bulk(self):
        media = anilist_media("1")
        MediaItem.objects.filter(pk=media.pk).update(poster_point_color="#112233")
        media.title = "Renamed"
        MediaItem.objects.bulk_update([media], ["title"])
        media.refresh_from_db()
        self.assertEqual((media.poster_point_color, media.title), ("#112233", "Renamed"))


class MediaSummarySyncConcurrencyTests(TransactionTestCase):
    @skipUnlessDBFeature("has_select_for_update_nowait")
    def test_sync_holds_media_lock_while_deriving_values(self):
        media = anilist_media("1", genres=["Drama"])

        def edit_metadata():
            close_old_connections()
            try:
                with transaction.atomic():
                    current = MediaItem.objects.select_for_update(nowait=True).get(pk=media.pk)
                    current.metadata = ingest_details(current.metadata, "anilist", "anime", {"status": "FINISHED", "genres": ["Romance"]})
                    current.save(update_fields=["metadata"])
                return None
            except DatabaseError as exc:
                if getattr(exc.__cause__, "sqlstate", None) == "55P03":
                    return "55P03"
                raise
            finally:
                close_old_connections()

        with ThreadPoolExecutor(max_workers=1) as executor:
            def derive_during_edit(*args):
                # A separate connection must not write between reading metadata and storing its derived values.
                self.assertEqual(executor.submit(edit_metadata).result(timeout=10), "55P03")
                return derived_values(*args)

            with patch("apps.media.summary_sync.derived_values", side_effect=derive_during_edit):
                call_command("sync_media_summary", stdout=StringIO())
            # The batch releases the lock so a later edit can update both projections normally.
            self.assertIsNone(executor.submit(edit_metadata).result(timeout=10))

        media.refresh_from_db()
        self.assertEqual(media.media_status, "FINISHED")
        self.assertEqual(list(media.facets.values_list("key", flat=True)), ["로맨스"])


class MediaSummaryQueryTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="summary")
        self.client.force_login(self.user)

    def add_entries(self, start: int, count: int) -> None:
        for index in range(start, start + count):
            TrackingEntry.objects.create(
                user=self.user,
                media=anilist_media(str(index)),
                status=TrackingEntry.Status.COMPLETED,
                finished_on=date(2026, 1, index),
            )

    def captured_get(self, path: str):
        with CaptureQueriesContext(connection) as queries:
            response = self.client.get(path)
        self.assertEqual(response.status_code, 200, response.content)
        return response, queries

    def assert_skips_metadata(self, queries) -> None:
        for query in queries.captured_queries:
            self.assertNotIn(METADATA_COLUMN, query["sql"])

    def test_library_list_reads_summary_columns_with_constant_queries(self):
        self.add_entries(1, 1)
        _, single = self.captured_get("/api/media/library")
        self.add_entries(2, 4)
        response, many = self.captured_get("/api/media/library")

        self.assert_skips_metadata(many)
        self.assertEqual(len(many), len(single))
        item = response.json()[0]
        self.assertEqual(
            (item["item"]["classification"]["effective"], item["item"]["release_status"], item["item"]["duration_minutes"], item["progress"]["unit"]),
            ("anime", "ongoing", 24, "episode"),
        )

    def test_timeline_skips_metadata(self):
        self.add_entries(1, 3)
        response, queries = self.captured_get("/api/media/timeline")
        self.assert_skips_metadata(queries)
        item = response.json()["items"][0]
        self.assertEqual((item["classification"]["effective"], item["progress_unit"]), ("anime", "episode"))

    def test_list_summaries_skip_metadata(self):
        self.add_entries(1, 1)
        media_list = MediaList.objects.create(user=self.user, title="Summary")
        MediaListItem.objects.create(media_list=media_list, media=MediaItem.objects.get(), position=0)
        response, queries = self.captured_get("/api/media/lists")
        self.assert_skips_metadata(queries)
        self.assertTrue(response.json()[0]["cover_url"])

    def test_list_detail_needs_no_extra_query_for_a_linked_tv_season(self):
        media = MediaItem.objects.create(
            title="시리즈 - Series", original_title="Series", media_type="movie", primary_provider="tmdb",
            poster_url="https://image.tmdb.org/t/p/w780/series.jpg",
        )
        parent = TrackingEntry.objects.create(user=self.user, media=media, total=12)
        media_list = MediaList.objects.create(user=self.user, title="Watchlist")
        MediaListItem.objects.create(media_list=media_list, media=media, position=0)
        before, movie_queries = self.captured_get(f"/api/media/lists/{media_list.id}")

        media.media_type = "tv"
        media.save()
        TrackingEntry.objects.create(
            user=self.user, media=media, parent_entry=parent, season_number=1, total=12,
        )
        after, tv_queries = self.captured_get(f"/api/media/lists/{media_list.id}")

        self.assertEqual(len(tv_queries), len(movie_queries))
        first = before.json()["items"][0]
        item = after.json()["items"][0]
        for field in ("title", "images", "total"):
            self.assertEqual(item[field], first[field])
        self.assertEqual(item["total"], 12)
        self.assertEqual(item["title"], "시리즈")


class MediaSummaryMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0028_remove_calendarsubscription_rotated_at")
    migrate_to = ("media", "0029_smart_lists")

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        old_apps = executor.loader.project_state([self.migrate_from]).apps
        OldMediaItem = old_apps.get_model("media", "MediaItem")
        self.media_id = OldMediaItem.objects.create(
            media_type="tv",
            title="Migrated",
            slug="migrated",
            primary_provider="tmdb",
            primary_provider_id="1429",
            metadata={"raw": {"genres": [{"id": 16, "name": "Animation"}, {"id": 10765, "name": "Sci-Fi & Fantasy"}], "status": "Ended", "episode_run_time": [24]}},
        ).id
        # Later data migrations move runtimes into screen facts; existing rows have them after startup.
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        self.apps = executor.loader.project_state(executor.loader.graph.leaf_nodes()).apps

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def test_existing_media_receive_summary_columns(self):
        media = self.apps.get_model("media", "MediaItem").objects.get(pk=self.media_id)
        self.assertEqual(
            (media.library_category, media.media_status, media.release_status, media.duration_minutes),
            ("anime", "Ended", "finished", 24),
        )
        facets = self.apps.get_model("media", "MediaFacet").objects.filter(media_id=self.media_id)
        self.assertEqual(set(facets.values_list("kind", "key")), {("genre", "애니메이션"), ("genre", "SF"), ("genre", "판타지")})
