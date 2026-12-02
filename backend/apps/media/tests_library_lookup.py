"""Finding the user's record from a work's address, an old record's ID or a provider's identity, as the screens found it
in the whole library list."""

from django.contrib.auth import get_user_model
from plot.test_client import CatalogClient

from .library_lookup import record_row
from .models import MediaItem, TrackingEntry
from .tests_library_list import LibraryListTestCase


class LibraryLookupTestCase(LibraryListTestCase):
    def setUp(self):
        super().setUp()
        self.client = CatalogClient()
        self.client.force_login(self.user)

    def at(self, category, slug, *, season=False):
        """The record the address opens on, or the response's status when there is none."""
        response = self.client.get("/api/media/library/address", {"category": category, "slug": slug, "season": season})
        return response.json()["id"] if response.status_code == 200 else response.status_code


class AddressTests(LibraryLookupTestCase):
    def test_a_works_address_opens_its_latest_playthrough_of_its_own(self):
        reread = self.work("Paper Lanterns", MediaItem.MediaType.MANGA, slug="paper-lanterns")
        self.record(reread, playthrough=1, status="completed")
        second = self.record(reread, playthrough=2, status="in_progress")
        harbor = self.work("Harbor Lights", MediaItem.MediaType.TV, slug="harbor-lights")
        season = self.season(harbor, 1, status="in_progress")

        self.assertEqual(self.at("manga", "paper-lanterns"), second.id)
        # The series record, not its season's, which the season's own address opens.
        self.assertEqual(self.at("tv", "harbor-lights"), season.parent_entry_id)
        self.assertEqual(self.at("tv", "harbor-lights", season=True), season.parent_entry_id)

        # Deleting the playthrough a screen was opened from leaves the work's other one at the address.
        second.delete()
        self.assertEqual(self.at("manga", "paper-lanterns"), TrackingEntry.objects.get(media=reread).id)

    def test_an_address_a_work_gave_up_names_it_unless_another_type_keeps_it(self):
        book = self.record(self.work("Look Back", MediaItem.MediaType.BOOK, slug="look-back"))
        anime = self.record(self.work("Look Back", slug="look-back-2024", previous_slugs=["look-back"]))
        series = self.record(self.work("Harbor", MediaItem.MediaType.TV, slug="harbor-2020", previous_slugs=["harbor"]))

        self.assertEqual(self.at("anime", "look-back"), anime.id)
        self.assertEqual(self.at("book", "look-back"), book.id)
        self.assertEqual(self.at("anime", "look-back-2024"), anime.id)
        self.assertEqual(self.at("tv", "harbor", season=True), series.id)

    def test_a_seasons_address_names_only_a_tv_work(self):
        # A work of another type holds the address the series gave up.
        drama = self.record(self.work("Harbor", slug="harbor"))
        series = self.record(self.work("Harbor", MediaItem.MediaType.TV, slug="harbor-2020", previous_slugs=["harbor"]))

        self.assertEqual(self.at("anime", "harbor"), drama.id)
        self.assertEqual(self.at("tv", "harbor"), series.id)
        self.assertEqual(self.at("tv", "harbor", season=True), series.id)
        self.assertEqual(self.at("anime", "harbor", season=True), 404)

    def test_an_address_names_the_work_by_its_category_or_its_stored_type(self):
        edgerunners = self.record(self.work("Edgerunners", MediaItem.MediaType.TV, slug="edgerunners", library_category="anime"))
        harbor = self.record(self.work("Harbor", MediaItem.MediaType.TV, slug="harbor"), library_category="anime")

        self.assertEqual(self.at("anime", "edgerunners"), edgerunners.id)
        # Links from before addresses followed the category.
        self.assertEqual(self.at("tv", "edgerunners"), edgerunners.id)
        self.assertEqual(self.at("tv", "harbor"), harbor.id)
        row = self.client.get("/api/media/library/address", {"category": "tv", "slug": "harbor"}).json()
        self.assertEqual((row["item"]["classification"]["effective"], row["item"]["slug"]), ("anime", "harbor"))

    def test_a_work_answers_by_its_latest_playthroughs_category_then_its_first_season_record(self):
        # Filed under manga on the first read and as a book on the second, the screen knew it only as a book.
        reread = self.work("Harbor", MediaItem.MediaType.BOOK, slug="harbor")
        self.record(reread, playthrough=1, library_category="manga")
        second = self.record(reread, playthrough=2, library_category="book")
        series = self.work("Lanterns", MediaItem.MediaType.TV, slug="lanterns")
        first_watch = self.season(series, 1, playthrough=1, library_category="anime")
        self.season(series, 1, playthrough=2, library_category="anime")

        self.assertEqual(self.at("manga", "harbor"), second.id)
        self.assertEqual(self.at("anime", "lanterns"), first_watch.id)

    def test_only_the_users_own_works_answer(self):
        stranger = get_user_model().objects.create_user(username="stranger")
        TrackingEntry.objects.create(user=stranger, media=self.work("Night Ferry", slug="night-ferry"))

        self.assertEqual(self.at("anime", "night-ferry"), 404)
        for incomplete in ({"category": "anime"}, {"category": "", "slug": "night-ferry"}, {"category": "anime", "slug": ""}):
            with self.subTest(address=incomplete):
                self.assertEqual(self.client.get("/api/media/library/address", incomplete).status_code, 422)

    def test_a_record_deleted_after_it_was_found_has_no_row(self):
        entry = self.record(self.work("Night Ferry"))
        TrackingEntry.objects.filter(id=entry.id).delete()

        self.assertIsNone(record_row(self.user, entry))


class OldRecordLinkTests(LibraryLookupTestCase):
    def test_an_old_link_opens_the_record_it_named(self):
        reread = self.work("Paper Lanterns", MediaItem.MediaType.MANGA)
        first = self.record(reread, playthrough=1, status="completed")
        self.record(reread, playthrough=2, status="in_progress")
        special = self.season(self.work("Harbor Lights", MediaItem.MediaType.TV), 0, status="completed")

        for entry in (first, special):
            with self.subTest(entry=entry.id):
                row = self.client.get(f"/api/media/library/entry/{entry.id}").json()
                self.assertEqual((row["id"], row["scope"]["season_number"]), (entry.id, entry.season_number))

    def test_another_users_record_is_not_found(self):
        stranger = get_user_model().objects.create_user(username="stranger")
        theirs = TrackingEntry.objects.create(user=stranger, media=self.work("Night Ferry"))

        self.assertEqual(self.client.get(f"/api/media/library/entry/{theirs.id}").status_code, 404)


class ProviderLookupTests(LibraryLookupTestCase):
    def lookup(self, media, media_type=None):
        return self.client.get("/api/media/library/lookup", {
            "provider": media.primary_provider, "provider_id": media.primary_provider_id,
            "media_type": media_type or media.media_type,
        }).json()

    def test_a_providers_work_finds_the_users_latest_playthrough(self):
        reread = self.work("Paper Lanterns", MediaItem.MediaType.MANGA)
        self.record(reread, playthrough=1, status="completed")
        second = self.record(reread, playthrough=2, status="in_progress")
        harbor = self.work("Harbor Lights", MediaItem.MediaType.TV)
        season = self.season(harbor, 1, status="in_progress")

        self.assertEqual(self.lookup(reread)["id"], second.id)
        self.assertEqual(self.lookup(harbor)["id"], season.parent_entry_id)

    def test_a_work_not_in_the_library_or_of_another_type_is_none(self):
        self.record(self.work("Paper Lanterns", MediaItem.MediaType.MANGA))

        self.assertIsNone(self.lookup(self.work("Night Ferry")))
        self.assertIsNone(self.lookup(MediaItem.objects.get(title="Paper Lanterns"), media_type="book"))

    def test_a_blank_provider_identity_is_refused(self):
        # Works restored without a provider share a blank identity, which names none of them.
        response = self.client.get("/api/media/library/lookup", {"provider": "", "provider_id": "", "media_type": "book"})

        self.assertEqual(response.status_code, 422)
