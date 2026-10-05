"""Responses that point at a work name it the way the work response does."""

from importlib import import_module

from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase
from plot.test_client import CatalogClient as Client

from apps.media.image_sources import IMAGE_PROXY_PREFIX, public_image_payload
from apps.media.serializers import catalog_result_payload
from apps.providers.types import ProviderSearchResult

from .models import MediaItem, MediaList, MediaListItem, TrackingEntry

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
        entry = TrackingEntry.objects.create(user=self.user, media=tracked)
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
        self.assertEqual((items[0]["entry_id"], items[0]["catalog"]), (entry.id, None))
        self.assertIsNone(items[1]["entry_id"])
        self.assertIsNotNone(items[1]["catalog"])
