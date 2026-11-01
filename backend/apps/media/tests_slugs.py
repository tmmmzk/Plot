from importlib import import_module
from unittest.mock import patch

from django.db import IntegrityError, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import SimpleTestCase, TestCase, TransactionTestCase

from .models import MediaItem


def work(media_id, slug, media_type="anime", release_year=None, provider="", provider_id=""):
    return {
        "id": media_id, "slug": slug, "media_type": media_type, "release_year": release_year,
        "primary_provider": provider, "primary_provider_id": provider_id,
    }


class SharedSlugTests(SimpleTestCase):
    migration = import_module("apps.media.migrations.0069_unique_media_slugs")

    def replaced(self, works, also_taken=()):
        return self.migration.replacement_slugs(works, {*(item["slug"] for item in works), *also_taken})

    def test_oldest_work_keeps_the_address(self):
        works = [work(2, "look-back", "anime", 2024, "tmdb", "9"), work(1, "look-back", "book", 2021, "yes24", "3")]
        self.assertEqual(self.replaced(works), {2: "look-back-2024"})

    def test_each_later_work_gets_an_address_of_its_own(self):
        works = [work(1, "look-back", "book", 2024), work(2, "look-back", "anime", 2024, "tmdb", "9"), work(3, "look-back", "movie", 2024, "tmdb", "9")]
        self.assertEqual(self.replaced(works), {2: "look-back-2024", 3: "look-back-tmdb"})

    def test_address_another_work_holds_is_passed_over(self):
        works = [work(1, "look-back", "book", 2024), work(2, "look-back", "anime", 2024, "tmdb", "9")]
        self.assertEqual(self.replaced(works, {"look-back-2024"}), {2: "look-back-tmdb"})

    def test_work_without_any_detail_still_gets_an_address(self):
        works = [work(1, "look-back", "book"), work(2, "look-back", "anime")]
        self.assertEqual(self.replaced(works, {"look-back-anime"}), {2: "look-back-2"})

    def test_longest_address_stays_within_the_field(self):
        slug = "a" * 280
        works = [work(1, slug, "book", 2024), work(2, slug, "anime", 2024)]
        self.assertLessEqual(len(self.replaced(works)[2]), 280)


class UniqueSlugTests(TestCase):
    def test_works_of_different_types_get_different_addresses(self):
        book = MediaItem.objects.create(media_type="book", title="Look Back", primary_provider="yes24", primary_provider_id="1")
        anime = MediaItem.objects.create(media_type="anime", title="Look Back", primary_provider="anilist", primary_provider_id="2")
        self.assertNotEqual(book.slug, anime.slug)

    def test_work_that_loses_the_address_it_picked_takes_the_next(self):
        MediaItem.objects.create(media_type="book", title="Look Back", slug="look-back")
        with patch("apps.media.models.next_media_slug", side_effect=["look-back", "look-back-2"]):
            anime = MediaItem.objects.create(media_type="anime", title="Look Back")
        self.assertEqual(anime.slug, "look-back-2")

    def test_storage_refuses_a_shared_address(self):
        MediaItem.objects.create(media_type="book", title="Look Back", slug="look-back")
        with self.assertRaises(IntegrityError), transaction.atomic():
            MediaItem.objects.create(media_type="anime", title="Look Back", slug="look-back")


class SharedSlugMigrationTests(TransactionTestCase):
    """0069 ends addresses that only their type told apart."""

    migrate_from = ("media", "0068_tracking_event_origin")
    migrate_to = ("media", "0069_unique_media_slugs")

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def test_shared_addresses_are_separated_and_remembered(self):
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        Media = executor.loader.project_state([self.migrate_from]).apps.get_model("media", "MediaItem")
        book = Media.objects.create(media_type="book", title="Look Back", slug="look-back", primary_provider="yes24", primary_provider_id="1")
        anime = Media.objects.create(media_type="anime", title="Look Back", slug="look-back", release_year=2024, primary_provider="anilist", primary_provider_id="2")
        alone = Media.objects.create(media_type="movie", title="Harbor", slug="harbor", primary_provider="tmdb", primary_provider_id="3")
        restored = Media.objects.create(media_type="movie", title="Pier", slug="pier-2", metadata={"restored_from_slug": "pier", "kept": 1})
        moved_twice = Media.objects.create(media_type="movie", title="Look Back", slug="look-back", release_year=2020, metadata={"restored_from_slug": "first-look"})

        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_to])

        Current = executor.loader.project_state([self.migrate_to]).apps.get_model("media", "MediaItem")
        rows = {row.pk: (row.slug, row.previous_slugs) for row in Current.objects.all()}
        self.assertEqual(rows, {
            book.pk: ("look-back", []),
            anime.pk: ("look-back-2024", ["look-back"]),
            alone.pk: ("harbor", []),
            restored.pk: ("pier-2", ["pier"]),
            moved_twice.pk: ("look-back-2020", ["first-look", "look-back"]),
        })
        self.assertEqual(Current.objects.get(pk=restored.pk).metadata, {"kept": 1})
