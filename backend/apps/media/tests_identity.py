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

    def test_stored_relations_become_codes_and_roll_back_to_words(self):
        state = self.migrate("0043_unfetchable_books")
        MediaItem, Snapshot = (state.get_model("media", name) for name in ("MediaItem", "MediaStructureSnapshot"))
        game = MediaItem.objects.create(title="확장된 모험", slug="expanded-adventure", media_type="game", primary_provider="igdb", primary_provider_id="70")
        anime = MediaItem.objects.create(title="두 번째 계절", slug="second-season", media_type="anime", primary_provider="anilist", primary_provider_id="80")
        game_related = [{"id": "71", "relation": "확장팩"}, {"id": "72", "relation": "본편"}, {"id": "73", "relation": "연관 작품"}]
        anime_related = [{"id": "81", "relation": "PREQUEL"}, {"id": "82", "relation": "추천"}, {"id": "83", "relation": "RELATED"}]
        Snapshot.objects.create(media_id=game.pk, revision="r", payload={"kind": "series", "provider": "igdb", "related": game_related})
        Snapshot.objects.create(media_id=anime.pk, revision="r", payload={"kind": "episodes", "provider": "anilist", "related": anime_related})

        def relations(state, media):
            snapshot = state.get_model("media", "MediaStructureSnapshot").objects.get(media_id=media.pk)
            return [item["relation"] for item in snapshot.payload["related"]]

        state = self.migrate("0044_relation_codes")
        self.assertEqual(relations(state, game), ["EXPANSION", "PARENT_GAME", "OTHER"])
        self.assertEqual(relations(state, anime), ["PREQUEL", "RECOMMENDATION", "OTHER"])

        state = self.migrate("0043_unfetchable_books")
        self.assertEqual(relations(state, game), ["확장팩", "본편", "연관 작품"])
        self.assertEqual(relations(state, anime), ["PREQUEL", "추천", "OTHER"])
