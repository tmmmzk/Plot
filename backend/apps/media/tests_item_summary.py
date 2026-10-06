"""Responses that point at a work name it the way the work response does."""

from importlib import import_module
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase
from plot.test_client import CatalogClient as Client

from apps.media.image_sources import IMAGE_PROXY_PREFIX, public_image_payload
from apps.media.serializers import catalog_result_payload, release_event_payload
from apps.media.structures import STRUCTURE_SHAPE, get_or_refresh_structure, structure_revision
from apps.media.tracking import record_created_event
from apps.providers.types import ProviderSearchResult

from .models import MediaItem, MediaList, MediaListItem, MediaStructureSnapshot, ReleaseEvent, TrackingEntry

SUMMARY_KEYS = {"title", "original_title", "media_type", "release_year", "source", "images"}
FLAT_KEYS = {"provider_key", "provider_name", "provider_id", "external_url", "poster_url", "backdrop_url", "year", "media_id"}


class ItemSummaryShapeTests(SimpleTestCase):
    def test_search_results_name_the_work_by_its_summary(self):
        result = catalog_result_payload(ProviderSearchResult(
            provider_key="tmdb", provider_name="TMDB", provider_id="10", media_type="movie", title="검색된 영화",
            year=2020, poster_url="https://image.tmdb.org/t/p/w500/poster.jpg", external_url="https://www.themoviedb.org/movie/10",
            raw={"title": "검색된 영화", "original_title": "Searched Film", "backdrop_path": "/backdrop.jpg"},
        ))
        self.assertTrue(SUMMARY_KEYS <= result.keys())
        self.assertFalse(FLAT_KEYS & result.keys())
        self.assertEqual(result["source"], {"provider": "tmdb", "id": "10", "url": "https://www.themoviedb.org/movie/10"})
        self.assertEqual(result["release_year"], 2020)
        self.assertTrue(result["images"]["poster"]["url"].startswith(IMAGE_PROXY_PREFIX))
        # The provider backdrop is the search result's image, beside its poster.
        self.assertTrue(result["images"]["backdrop"]["url"].startswith(IMAGE_PROXY_PREFIX))

    def test_summary_images_go_through_the_image_proxy_but_provider_pages_do_not(self):
        payload = public_image_payload({
            "source": {"provider": "tmdb", "id": "1", "url": "https://www.themoviedb.org/movie/1"},
            "images": {"poster": {"url": "https://image.tmdb.org/t/p/w500/a.jpg"}, "backdrop": {"url": ""}},
        })
        self.assertTrue(payload["images"]["poster"]["url"].startswith(IMAGE_PROXY_PREFIX))
        self.assertEqual(payload["images"]["backdrop"]["url"], "")
        self.assertEqual(payload["source"]["url"], "https://www.themoviedb.org/movie/1")
        # An image already served by Plot stays as it is.
        self.assertEqual(public_image_payload({"poster": {"url": "/images/media/1/poster/r"}}), {"poster": {"url": "/images/media/1/poster/r"}})

    def test_stored_related_works_take_the_summary_shape_and_back(self):
        migration = import_module("apps.media.migrations.0048_related_summaries")
        old = {"kind": "series", "provider": "anilist", "selected_group": "", "groups": [], "items": [], "related": [
            {"source": {"id": "21", "url": "https://anilist.co/anime/21"}, "title": "이어지는 이야기", "original_title": None,
             "relation": "SEQUEL", "media_type": "anime", "poster_url": "https://s4.anilist.co/cover/21.jpg", "release_year": 2020}]}
        new = migration.convert(old)
        related = new["related"][0]
        # The source names the structure's provider, as every summary does.
        self.assertEqual(related["source"], {"provider": "anilist", "id": "21", "url": "https://anilist.co/anime/21"})
        self.assertEqual((related["images"], "poster_url" in related), ({"poster": {"url": "https://s4.anilist.co/cover/21.jpg"}}, False))
        self.assertEqual(migration.convert(new), new)
        self.assertEqual(migration.restore(new), old)
        empty = {**old, "related": []}
        self.assertIs(migration.convert(empty), empty)

    def test_stored_structure_revisions_gain_the_shape_the_code_reads(self):
        migration = import_module("apps.media.migrations.0048_related_summaries")
        self.assertEqual(migration.SHAPE, STRUCTURE_SHAPE)
        refreshed = "2026-10-01T00:00:00+00:00"
        media = MediaItem(metadata={"detail_refreshed_at": refreshed})
        self.assertEqual(migration.shaped_revision(refreshed), structure_revision(media))
        # A work never refreshed has an empty revision, which must match too or every such snapshot is fetched again.
        self.assertEqual(migration.shaped_revision(""), structure_revision(MediaItem(metadata={})))
        self.assertLessEqual(len(migration.shaped_revision("x" * 64)), 64)
        self.assertEqual(migration.plain_revision(migration.shaped_revision(refreshed)), refreshed)


class ListItemSummaryTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="summary-user", password="test-password")
        self.client = Client()
        self.client.force_login(self.user)

    def test_list_items_carry_the_summary_with_the_provider_page_of_library_works(self):
        tracked = MediaItem.objects.create(
            media_type="movie", title="기록한 영화", slug="tracked", release_year=2021, primary_provider="tmdb", primary_provider_id="1",
            metadata={"external_url": "https://www.themoviedb.org/movie/1"},
        )
        TrackingEntry.objects.create(user=self.user, media=tracked)
        listed = MediaItem.objects.create(
            media_type="movie", title="담기만 한 영화", slug="listed", release_year=2022, primary_provider="tmdb", primary_provider_id="2",
            metadata={"external_url": "https://www.themoviedb.org/movie/2"},
        )
        media_list = MediaList.objects.create(user=self.user, title="함께 볼 영화")
        MediaListItem.objects.create(media_list=media_list, media=tracked, position=0)
        MediaListItem.objects.create(media_list=media_list, media=listed, position=1)

        items = self.client.get(f"/api/media/lists/{media_list.id}").json()["items"]

        for item, media in zip(items, (tracked, listed)):
            self.assertTrue(SUMMARY_KEYS <= item.keys())
            self.assertFalse(FLAT_KEYS & item.keys())
            self.assertEqual((item["id"], item["slug"], item["release_year"]), (media.id, media.slug, media.release_year))
            # A library work's page is read too, though the list skips the rest of its stored metadata.
            self.assertEqual(item["source"], {"provider": "tmdb", "id": media.primary_provider_id, "url": media.metadata["external_url"]})
        # Whether a work is in the library is the library list's to say; only list-only works carry their facts.
        self.assertEqual((items[0]["preview"], "entry_id" in items[0]), (None, False))
        self.assertIsNotNone(items[1]["preview"])


class StructureShapeTests(TestCase):
    def test_a_snapshot_saved_in_another_shape_is_fetched_again(self):
        media = MediaItem.objects.create(
            media_type="anime", title="연관 작품이 있는 애니", slug="shaped", primary_provider="anilist", primary_provider_id="5",
            metadata={"detail_refreshed_at": "2026-10-01T00:00:00+00:00"},
        )
        # An older process saved this while the release rolled out: its revision has no shape.
        old = {"kind": "series", "provider": "anilist", "selected_group": "", "groups": [], "items": [], "related": [
            {"source": {"id": "6", "url": ""}, "title": "옛 모양", "relation": "SEQUEL", "media_type": "anime", "poster_url": "", "release_year": None}]}
        MediaStructureSnapshot.objects.create(media=media, payload=old, revision="2026-10-01T00:00:00+00:00")
        fresh = {**old, "related": [{
            "source": {"provider": "anilist", "id": "6", "url": ""}, "title": "새 모양", "original_title": None, "relation": "SEQUEL",
            "media_type": "anime", "images": {"poster": {"url": ""}}, "release_year": None}]}
        with patch("apps.media.structures.fetch_provider_structure", return_value=fresh) as fetch:
            self.assertEqual(get_or_refresh_structure(media)["related"], fresh["related"])
            # Saved again in this shape, it is read as stored.
            self.assertEqual(get_or_refresh_structure(media)["related"], fresh["related"])
        fetch.assert_called_once()


class LibraryRecordShapeTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="library-row-user", password="test-password")
        self.client = Client()
        self.client.force_login(self.user)

    def test_a_library_row_is_the_record_without_notes_and_its_work(self):
        media = MediaItem.objects.create(
            media_type="movie", title="기록한 영화", slug="recorded", release_year=2021, primary_provider="tmdb", primary_provider_id="3",
            metadata={"external_url": "https://www.themoviedb.org/movie/3"},
        )
        # The provider page is kept beside the metadata it comes from, so the list need not read the JSON.
        self.assertEqual(media.external_url, "https://www.themoviedb.org/movie/3")
        TrackingEntry.objects.create(user=self.user, media=media, status="in_progress", progress=4, notes="메모")

        # The records request fills in an empty total first, so the list is read after it.
        record = self.client.get(f"/api/media/items/{media.id}/trackings").json()[0]
        row = self.client.get("/api/media/library").json()[0]

        self.assertEqual({key: value for key, value in record.items() if key != "notes"}, {key: value for key, value in row.items() if key != "item"})
        self.assertTrue(SUMMARY_KEYS <= row["item"].keys())
        self.assertEqual((row["item"]["id"], row["item"]["slug"]), (media.id, "recorded"))
        self.assertEqual(row["item"]["source"], {"provider": "tmdb", "id": "3", "url": "https://www.themoviedb.org/movie/3"})


class StoredTitleTests(TestCase):
    def test_a_tmdb_title_is_stored_without_the_original_title_it_repeats(self):
        movie = MediaItem.objects.create(
            media_type="movie", title="'밤의 항구' - Night Harbor", original_title="Night Harbor", primary_provider="tmdb", primary_provider_id="72",
        )
        self.assertEqual((movie.title, MediaItem.objects.get(pk=movie.pk).title), ("밤의 항구", "밤의 항구"))
        # The original title can come later, as a refresh fills it in; saving it cleans the title too.
        later = MediaItem.objects.create(media_type="movie", title="새벽 정류장 - Dawn Stop", primary_provider="tmdb", primary_provider_id="73")
        self.assertEqual(later.title, "새벽 정류장 - Dawn Stop")
        later.original_title = "Dawn Stop"
        later.save(update_fields=["original_title"])
        self.assertEqual(MediaItem.objects.get(pk=later.pk).title, "새벽 정류장")
        # Other providers keep their titles as they are.
        other = MediaItem.objects.create(media_type="anime", title="'Quoted' - Kept", original_title="Kept", primary_provider="anilist", primary_provider_id="74")
        self.assertEqual(other.title, "'Quoted' - Kept")

    def test_every_response_names_a_stored_tmdb_work_by_the_same_title(self):
        user = get_user_model().objects.create_user(username="title-user", password="test-password")
        client = Client()
        client.force_login(user)
        # A TMDB title arriving with the original title it repeats is stored clean, so responses read it as is.
        series = MediaItem.objects.create(
            media_type="movie", title="밤의 항구 - Night Harbor", original_title="Night Harbor", slug="night-harbor",
            primary_provider="tmdb", primary_provider_id="70",
        )
        listed = MediaItem.objects.create(
            media_type="movie", title="새벽 정류장 - Dawn Stop", original_title="Dawn Stop", slug="dawn-stop",
            primary_provider="tmdb", primary_provider_id="71",
        )
        entry = TrackingEntry.objects.create(user=user, media=series, status="in_progress")
        record_created_event(entry)
        media_list = MediaList.objects.create(user=user, title="함께 볼 작품")
        MediaListItem.objects.create(media_list=media_list, media=series, position=0)
        MediaListItem.objects.create(media_list=media_list, media=listed, position=1)
        event = ReleaseEvent.objects.create(
            media=series, source="tmdb", source_event_id="night-harbor-1", episode_number=1, airs_at="2026-10-09T13:00:00Z",
        )

        titles = {
            "library": client.get("/api/media/library").json()[0]["item"]["title"],
            "work": client.get(f"/api/media/items/{series.id}").json()["title"],
            "timeline": client.get("/api/media/timeline").json()["items"][0]["title"],
            "calendar": release_event_payload(event, entry)["item"]["title"],
        }
        self.assertEqual(set(titles.values()), {"밤의 항구"}, titles)
        # A list names its library works and its catalog-only works alike.
        items = client.get(f"/api/media/lists/{media_list.id}").json()["items"]
        self.assertEqual([item["title"] for item in items], ["밤의 항구", "새벽 정류장"])
