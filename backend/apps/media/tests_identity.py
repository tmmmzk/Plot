from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase


class IdentityMigrationTests(TransactionTestCase):
    def migrate(self, target):
        executor = MigrationExecutor(connection)
        executor.migrate([("media", target)])
        return executor.loader.project_state([("media", target)]).apps

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())

    def test_books_the_lookup_cannot_take_stop_waiting_for_publication_facts(self):
        MediaItem = self.migrate("0042_backfill_screen_game").get_model("media", "MediaItem")
        page = "https://search.daum.net/search?w=bookpage&bookId=1000001"
        unlisted = MediaItem.objects.create(
            title="절판된 책", slug="out-of-print", media_type="book", primary_provider="kakao-books", primary_provider_id=page,
            metadata={"catalog": {"publication": None}, "publication_pending": True},
        )
        listed = MediaItem.objects.create(
            title="서점의 책", slug="in-print", media_type="book", primary_provider="kakao-books", primary_provider_id="9788936434595",
            metadata={"catalog": {"publication": None}, "publication_pending": True},
        )

        MediaItem = self.migrate("0043_unfetchable_books").get_model("media", "MediaItem")
        self.assertNotIn("publication_pending", MediaItem.objects.get(pk=unlisted.pk).metadata)
        # A book the lookup can take is still waiting for its facts.
        self.assertTrue(MediaItem.objects.get(pk=listed.pk).metadata["publication_pending"])

        MediaItem = self.migrate("0042_backfill_screen_game").get_model("media", "MediaItem")
        self.assertTrue(MediaItem.objects.get(pk=unlisted.pk).metadata["publication_pending"])
