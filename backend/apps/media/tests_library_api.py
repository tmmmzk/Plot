"""Exercise adding works to a user's library and reading them back through the API."""

from unittest.mock import patch

from plot.test_client import CatalogClient as Client

from apps.providers.models import ProviderConfig

from .models import MediaExternalId, MediaItem, MediaStructureSnapshot, TrackingEntry
from .test_support import MediaApiTestCase


def enable_tmdb():
    ProviderConfig.objects.update_or_create(
        provider_key="tmdb",
        defaults={"display_name": "TMDB", "enabled": True, "media_types": ["movie", "tv"], "capabilities": ["search", "details"]},
    )


class LibraryAdditionApiTests(MediaApiTestCase):
    def test_adding_a_saved_work_does_not_overwrite_it_with_the_request(self):
        response = self.add_entry({
            "provider_key": "open-library",
            "provider_id": "/works/OL1W",
            "media_type": "book",
            "title": "Tampered title",
            "poster_url": "https://example.com/tampered.jpg",
        })
        self.assertEqual(response.status_code, 200)
        self.media.refresh_from_db()
        self.assertEqual(self.media.title, "A Book")
        self.assertEqual(self.media.metadata["raw"]["author_name"], ["Writer"])
        self.assertEqual(self.media.metadata["raw"]["number_of_pages_median"], 300)

    def test_provider_ids_are_scoped_by_media_type(self):
        enable_tmdb()
        base = {"provider_key": "tmdb", "provider_id": "42", "poster_url": "https://example.com/poster.jpg"}
        movie = self.add_entry({**base, "media_type": "movie", "title": "A Movie"})
        television = self.add_entry({**base, "media_type": "tv", "title": "A Series"})
        self.assertEqual(movie.status_code, 200)
        self.assertEqual(television.status_code, 200)
        self.assertNotEqual(movie.json()["media_id"], television.json()["media_id"])
        self.assertEqual(MediaItem.objects.filter(primary_provider="tmdb", primary_provider_id="42").count(), 2)

    @patch("apps.media.library_service.fetch_provider_detail", return_value={})
    def test_adding_takes_back_a_provider_id_an_old_restore_attached_to_another_work(self, _fetch_detail):
        enable_tmdb()
        theatrical = MediaItem.objects.create(
            media_type="movie", title="두 개의 결말", primary_provider="tmdb", primary_provider_id="theatrical-cut",
        )
        MediaExternalId.objects.create(media=theatrical, provider="tmdb", provider_id="directors-cut", media_type="movie")

        response = self.add_entry({
            "provider_key": "tmdb", "provider_id": "directors-cut", "media_type": "movie", "title": "두 개의 결말",
        })

        self.assertEqual(response.status_code, 200)
        directors_cut = MediaItem.objects.get(primary_provider="tmdb", primary_provider_id="directors-cut")
        self.assertEqual(MediaExternalId.objects.get(provider="tmdb", provider_id="directors-cut").media, directors_cut)

    def test_an_invalid_year_or_poster_url_is_refused(self):
        base = {"provider_key": "open-library", "provider_id": "/works/OL2W", "media_type": "book", "title": "Another Book"}
        self.assertEqual(self.add_entry({**base, "year": -1}).status_code, 400)
        self.assertEqual(self.add_entry({**base, "poster_url": "javascript:alert(1)"}).status_code, 400)

    @patch("apps.media.api_routes.library.fetch_add_detail")
    def test_a_malformed_record_is_refused_before_the_provider_is_asked(self, fetch_add_detail):
        response = self.add_entry({
            "provider_key": "anilist", "provider_id": "404", "media_type": "anime", "title": "Never Fetched",
            "status": "planned", "dates": {"started": {"date": "2025-01-01", "unknown": True}},
        })
        self.assertEqual(response.status_code, 400)
        fetch_add_detail.assert_not_called()
        self.assertFalse(MediaItem.objects.filter(primary_provider_id="404").exists())

    @patch("apps.media.library_service.fetch_provider_detail", return_value={})
    def test_a_work_can_be_added_again_after_its_last_record_is_deleted(self, _fetch_detail):
        deleted = self.client.delete(f"/api/media/trackings/{self.entry.id}", HTTP_X_CSRFTOKEN=self.csrf)
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual((deleted.json()["trackings"], deleted.json()["library"]), ([], []))
        self.assertEqual(self.client.get(f"/api/media/items/{self.media.id}").status_code, 404)

        recreated = self.add_entry({
            "provider_key": "open-library", "provider_id": "/works/OL1W", "media_type": "book", "title": "A Book",
            "status": "planned", "repeats": 2,
        })

        self.assertEqual(recreated.status_code, 200)
        self.assertEqual(recreated.json()["item"]["id"], self.media.id)
        self.assertNotIn("repeats", self.record(recreated))
        self.assertEqual(TrackingEntry.objects.get(pk=recreated.json()["entry_id"]).repeats, 1)


class LibraryReadApiTests(MediaApiTestCase):
    def test_another_users_work_and_records_are_out_of_reach(self):
        other_client = Client()
        other_client.force_login(self.other_user)
        self.assertEqual(other_client.get(f"/api/media/items/{self.media.id}").status_code, 404)
        self.assertEqual(other_client.get(f"/api/media/items/{self.media.id}/trackings").json(), [])
        self.assertEqual(other_client.patch(f"/api/media/trackings/{self.entry.id}", "{}", content_type="application/json").status_code, 404)

    @patch("apps.providers.search.fetch_provider_detail", return_value={})
    def test_a_work_is_read_through_its_latest_playthrough(self, fetch_detail):
        TrackingEntry.objects.filter(pk=self.entry.pk).update(library_category="manga")
        TrackingEntry.objects.create(user=self.user, media=self.media, playthrough=2, status="completed", library_category="book")

        response = self.client.get(f"/api/media/items/{self.media.id}")

        self.assertEqual(response.status_code, 200)
        self.assertEqual((response.json()["slug"], response.json()["classification"]["override"]), ("a-book", "book"))
        self.assertNotIn("status", response.json())
        records = self.client.get(f"/api/media/items/{self.media.id}/trackings").json()
        self.assertEqual([record["scope"]["playthrough"] for record in records], [1, 2])

    def test_slugs_are_readable_and_unique_across_types(self):
        same_title = MediaItem.objects.create(
            media_type="book", title="A Book", release_year=2024, primary_provider="open-library", primary_provider_id="/works/OL2W",
        )
        other_type = MediaItem.objects.create(media_type="movie", title="A Book")

        self.assertEqual(self.media.slug, "a-book")
        self.assertEqual(same_title.slug, "a-book-2024")
        self.assertEqual(other_type.slug, "a-book-2")

    def test_library_item_gives_the_address_a_work_gave_up(self):
        MediaItem.objects.filter(pk=self.media.pk).update(slug="a-book-2024", previous_slugs=["a-book"])
        rows = self.client.get("/api/media/library", {"media_id": self.media.id}).json()
        self.assertEqual(rows[0]["item"]["previous_slugs"], ["a-book"])

    def test_the_library_list_can_be_read_for_one_work(self):
        other = MediaItem.objects.create(media_type="movie", title="다른 영화", primary_provider="tmdb", primary_provider_id="9")
        TrackingEntry.objects.create(user=self.user, media=other)
        TrackingEntry.objects.create(user=self.user, media=self.media, playthrough=2)
        rows = self.client.get("/api/media/library", {"media_id": self.media.id}).json()
        self.assertEqual({(row["item"]["id"], row["scope"]["playthrough"]) for row in rows}, {(self.media.id, 1), (self.media.id, 2)})
        self.assertEqual(len(self.client.get("/api/media/library").json()), 3)


@patch("apps.media.structures.fetch_provider_structure")
class ItemStructureApiTests(MediaApiTestCase):
    def test_a_works_structure_is_fetched_once_and_kept(self, fetch_structure):
        fetch_structure.return_value = {
            "kind": "editions", "provider": "open-library", "selected_group": "", "groups": [], "items": [], "related": [],
        }
        response = self.client.get(f"/api/media/items/{self.media.id}/structure")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["kind"], "editions")
        self.assertEqual(self.client.get(f"/api/media/items/{self.media.id}/structure").status_code, 200)
        self.assertEqual(fetch_structure.call_count, 1)
        self.assertTrue(MediaStructureSnapshot.objects.filter(media=self.media, group_key="").exists())

    def test_another_users_work_has_no_structure_to_read(self, _fetch_structure):
        other_client = Client()
        other_client.force_login(self.other_user)
        self.assertEqual(other_client.get(f"/api/media/items/{self.media.id}/structure").status_code, 404)
