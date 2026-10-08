"""Screen and game facts survive partial responses, filters, backups, backfill and rollback."""

import copy
import io
from unittest.mock import patch

import httpx

from django.contrib.auth import get_user_model
from plot.test_client import media_seed
from django.core.management import call_command
from django.db import connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import SimpleTestCase, TestCase, TransactionTestCase

from apps.core.data_transfer import export_user_data, import_user_data
from apps.media.details import adopt_legacy_details, details_payload, ingest_details, migrate_details, restore_details, set_details
from apps.media.media_summary import normalized_metadata
from apps.media.library_service import fetch_add_detail, upsert_media_from_add_payload
from apps.media.media_summary import derived_values
from apps.media.models import MediaItem, TrackingEntry
from apps.providers.details import response_details
from apps.providers.models import ProviderConfig

GAME = {
    "platforms": [{"name": "PC"}, {"name": "Switch"}],
    "version_title": "Deluxe Edition",
    "_time_to_beat": {"hastily": 36_000, "normally": 54_123, "completely": None, "count": 12},
}


def screen(provider, media_type, raw):
    return response_details(provider, media_type, raw)["screen"]


class DetailsConversionTests(SimpleTestCase):
    def test_tmdb_tv_runtime_falls_back_to_one_episode(self):
        self.assertEqual(screen("tmdb", "tv", {"episode_run_time": [45]})["runtime"], {"minutes": 45, "scope": "episode", "basis": "reported"})
        sample = {"episode_run_time": [], "last_episode_to_air": {"runtime": 56}, "next_episode_to_air": {"runtime": 60}}
        self.assertEqual(screen("tmdb", "tv", sample)["runtime"], {"minutes": 56, "scope": "episode", "basis": "sample"})
        self.assertEqual(screen("tmdb", "tv", {"episode_run_time": [], "last_episode_to_air": None, "next_episode_to_air": {"runtime": 24}})["runtime"]["minutes"], 24)
        # TMDB never states there is no runtime, so finding none keeps what is stored.
        self.assertEqual(screen("tmdb", "tv", {"episode_run_time": [], "last_episode_to_air": {"runtime": None}, "next_episode_to_air": None})["received"], [])
        self.assertEqual(screen("tmdb", "tv", {"name": "Show"})["received"], [])
        stored = ingest_details({}, "tmdb", "tv", {"episode_run_time": [45]})
        kept = ingest_details(stored, "tmdb", "tv", {"episode_run_time": [], "last_episode_to_air": {"runtime": None}})
        self.assertEqual(kept["catalog"]["screen"]["runtime"]["minutes"], 45)

    def test_film_runtime_scope_and_unknown_values(self):
        self.assertEqual(screen("tmdb", "movie", {"runtime": 141})["runtime"], {"minutes": 141, "scope": "work", "basis": "reported"})
        self.assertIsNone(screen("tmdb", "movie", {"runtime": 0})["runtime"])
        self.assertEqual(screen("tmdb", "movie", {"runtime": "141"})["received"], [])
        self.assertEqual(screen("anilist", "anime", {"duration": 107, "format": "MOVIE"})["runtime"]["scope"], "work")
        self.assertEqual(screen("anilist", "anime", {"duration": 24, "format": "TV"})["runtime"]["scope"], "episode")

    def test_original_language_uses_one_code_and_only_tmdb_supplies_it(self):
        self.assertEqual(screen("tmdb", "tv", {"original_language": "cn"})["original_language"], "yue")
        self.assertIsNone(screen("tmdb", "movie", {"original_language": "xx"})["original_language"])
        self.assertNotIn("original_language", screen("anilist", "anime", {"countryOfOrigin": "JP"})["received"])

    def test_game_facts_keep_seconds_and_sample_count(self):
        game = response_details("igdb", "game", GAME)["game"]
        self.assertEqual(game["platforms"], ["PC", "Switch"])
        self.assertEqual(game["version_title"], "Deluxe Edition")
        self.assertEqual(game["time_to_beat"], {"hastily_seconds": 36_000, "normally_seconds": 54_123, "completely_seconds": None, "sample_count": 12, "basis": "reported"})
        # IGDB reports 0 for a time it has no data for.
        self.assertIsNone(response_details("igdb", "game", {"_time_to_beat": {"hastily": 0}})["game"]["time_to_beat"]["hastily_seconds"])

    def test_unsupported_works_have_no_domain(self):
        book = response_details("yes24", "book", {})
        self.assertEqual((book["screen"], book["game"], book["overview"]["received"]), (None, None, []))
        self.assertEqual(response_details("jikan", "anime", {})["overview"], None)
        self.assertIsNone(response_details("igdb", "game", {})["screen"])

    def test_partial_responses_change_only_the_fields_they_carry(self):
        metadata = ingest_details({}, "igdb", "game", {"platforms": [{"name": "PC"}], "version_title": None})
        game = details_payload("igdb", "game", metadata)["game"]
        self.assertEqual(game["received"], ["platforms", "version_title"])
        metadata = ingest_details(metadata, "igdb", "game", GAME)
        metadata = ingest_details(metadata, "igdb", "game", {"platforms": [{"name": "PC"}]})  # time request failed
        game = details_payload("igdb", "game", metadata)["game"]
        self.assertEqual((game["platforms"], game["time_to_beat"]["normally_seconds"]), (["PC"], 54_123))
        metadata = ingest_details(metadata, "igdb", "game", {"_time_to_beat": None})  # answered: none
        self.assertIsNone(details_payload("igdb", "game", metadata)["game"]["time_to_beat"])
        before = copy.deepcopy(metadata)
        self.assertEqual(ingest_details(metadata, "igdb", "game", {"platforms": "bad", "_time_to_beat": {"hastily": -1}}), before)


class DetailsMigrationRulesTests(SimpleTestCase):
    def test_old_fields_move_with_their_scope_and_raw_wins_field_by_field(self):
        tv, status = migrate_details("tmdb", "tv", {"normalized": {"duration_minutes": 50, "language": "en", "title": "Kept"}})
        self.assertEqual(status, "preserved")
        screen = tv["catalog"]["screen"]
        self.assertEqual((screen["received"], screen["runtime"], screen["original_language"]), (["runtime", "original_language"], {"minutes": 50, "scope": "episode", "basis": "legacy"}, "en"))
        self.assertEqual(tv["normalized"], {"title": "Kept"})
        film, _ = migrate_details("anilist", "anime", {"raw": {"format": "MOVIE"}, "normalized": {"duration_minutes": 100, "language": "ja"}})
        self.assertEqual((film["catalog"]["screen"]["runtime"]["scope"], film["catalog"]["screen"]["original_language"]), ("work", None))
        unknown, _ = migrate_details("tmdb", "tv", {"raw": {"episode_run_time": [], "last_episode_to_air": {"runtime": None}, "next_episode_to_air": {"runtime": None}}, "normalized": {"duration_minutes": 50}})
        self.assertEqual(unknown["catalog"]["screen"]["runtime"], {"minutes": 50, "scope": "episode", "basis": "legacy"})
        mixed, _ = migrate_details("tmdb", "tv", {"raw": {"episode_run_time": [], "last_episode_to_air": {"runtime": 30}}, "normalized": {"duration_minutes": 50, "language": "en"}})
        self.assertEqual(mixed["catalog"]["screen"]["runtime"], {"minutes": 30, "scope": "episode", "basis": "sample"})
        self.assertEqual(mixed["catalog"]["screen"]["original_language"], "en")

    def test_old_game_hours_are_kept_and_marked_and_defaults_stay_unfetched(self):
        game, _ = migrate_details("igdb", "game", {"normalized": {"platforms": ["PC"], "edition_title": "GOTY", "time_to_beat_normally_hours": 10.1, "time_to_beat_count": 3}})
        self.assertEqual(game["catalog"]["game"]["time_to_beat"], {"hastily_seconds": None, "normally_seconds": 36_360, "completely_seconds": None, "sample_count": 3, "basis": "legacy"})
        self.assertEqual(game["catalog"]["game"]["version_title"], "GOTY")
        empty, status = migrate_details("igdb", "game", {"normalized": {"platforms": [], "edition_title": "", "time_to_beat_normally_hours": None}})
        self.assertEqual((empty["catalog"]["game"]["received"], status), ([], "converted"))
        self.assertEqual(migrate_details("igdb", "game", game), (game, "current"))

    def test_invalid_old_values_are_dropped_instead_of_failing(self):
        for hours in ("nan", "inf", float("inf"), -1):
            game, _ = migrate_details("igdb", "game", {"normalized": {"time_to_beat_normally_hours": hours, "platforms": ["PC"]}})
            self.assertEqual((game["catalog"]["game"]["received"], game["catalog"]["game"]["time_to_beat"]), (["platforms"], None))
        with self.assertRaises(ValueError):
            migrate_details("tmdb", "tv", {"contract_versions": ["bad"]})
        film, _ = migrate_details("tmdb", "movie", {"normalized": {"duration_minutes": 99_999, "language": "en"}})
        self.assertEqual(film["catalog"]["screen"]["received"], ["original_language"])

    def test_an_old_value_no_contract_holds_is_no_longer_read(self):
        # AniList never gave an original language; the old normalizer's value has no fact to become.
        anime, _ = migrate_details("anilist", "anime", {"normalized": {"duration_minutes": 24, "language": "ja"}})
        self.assertEqual(anime["catalog"]["screen"]["runtime"], {"minutes": 24, "scope": "episode", "basis": "legacy"})
        self.assertEqual(derived_values("anilist", "sample-id", "anime", anime)[0]["language"], "")

    def test_a_current_work_without_a_contract_takes_its_old_fields_as_facts(self):
        # A naver book stored at the current versions before facts held its old fields.
        current = {**set_details({}, {}), "normalized": {"description": "옛 소개"}}
        self.assertEqual(details_payload("naver-books", "book", current)["overview"], None)
        adopted, status = migrate_details("naver-books", "book", current)
        self.assertEqual(status, "current")
        self.assertEqual(details_payload("naver-books", "book", adopted)["overview"]["description"], "옛 소개")
        self.assertEqual(normalized_metadata("naver-books", "book", adopted)["description"], "옛 소개")
        # A contracted domain is never filled from old fields once current.
        tmdb = {**set_details({}, {}), "normalized": {"description": "옛 소개"}}
        self.assertEqual(adopt_legacy_details("tmdb", "tv", tmdb), tmdb)

    def test_rollback_translates_current_facts_and_unsupported_works_keep_old_fields(self):
        metadata = ingest_details({}, "tmdb", "tv", {"episode_run_time": [], "last_episode_to_air": {"runtime": 56}, "original_language": "ko"})
        self.assertEqual(restore_details("tmdb", "tv", metadata), {"normalized": {"duration_minutes": 56, "language": "ko"}})
        game = restore_details("igdb", "game", ingest_details({}, "igdb", "game", GAME))
        self.assertEqual(game["normalized"]["time_to_beat_normally_hours"], 15.0)
        self.assertEqual(game["normalized"]["edition_title"], "Deluxe Edition")
        self.assertEqual(restore_details("tmdb", "tv", {**metadata, "normalized": None})["normalized"], {"duration_minutes": 56, "language": "ko"})
        jikan, _ = migrate_details("jikan", "anime", {"normalized": {"duration_minutes": 24, "language": "ja"}})
        self.assertEqual(jikan["normalized"], {"duration_minutes": 24, "language": "ja"})
        self.assertEqual(derived_values("jikan", "sample-id", "anime", jikan)[0]["duration_minutes"], 24)
        # A provider without these contracts stores its old fields as legacy facts, which the detail shows.
        legacy = details_payload("jikan", "anime", jikan)["screen"]
        self.assertEqual((legacy["runtime"], legacy["original_language"]), ({"minutes": 24, "scope": "episode", "basis": "legacy"}, "ja"))
        manual, _ = migrate_details("", "game", {"normalized": {"platforms": ["PC"], "edition_title": "GOTY"}})
        manual = details_payload("", "game", {key: value for key, value in manual.items() if key != "normalized"})["game"]
        self.assertEqual((manual["platforms"], manual["version_title"]), (["PC"], "GOTY"))
        book, _ = migrate_details("", "book", {"normalized": {"platforms": ["PC"]}})
        book = details_payload("", "book", book)
        self.assertEqual((book["screen"], book["game"], book["overview"]["received"]), (None, None, []))

    def test_summary_columns_and_filters_read_the_facts(self):
        tv = ingest_details({}, "tmdb", "tv", {"episode_run_time": [], "last_episode_to_air": {"runtime": 56}, "original_language": "en"})
        values, facets = derived_values("tmdb", "sample-id", "tv", tv)
        self.assertEqual((values["duration_minutes"], values["language"]), (56, "en"))
        self.assertIn(("language", "en"), facets)
        _, facets = derived_values("igdb", "sample-id", "game", ingest_details({}, "igdb", "game", GAME))
        self.assertEqual({key for kind, key in facets if kind == "platform"}, {"PC", "Switch"})


class DetailsPersistenceTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="details-owner")
        self.other = get_user_model().objects.create_user(username="details-other")
        ProviderConfig.objects.update_or_create(provider_key="igdb", defaults={"display_name": "IGDB", "media_types": ["game"], "capabilities": ["details", "search"], "enabled": True})

    def test_new_game_uses_server_details_and_never_client_facts(self):
        forged = {"platforms": [{"name": "Forged"}], "version_title": "Forged"}
        payload = media_seed(provider_key="igdb", provider_id="77", media_type="game", title="Game", raw=forged)
        with patch("apps.media.library_service.fetch_provider_detail", return_value=GAME):
            detail, observed = fetch_add_detail(payload)
        with transaction.atomic():
            media = upsert_media_from_add_payload(payload, trusted_detail=detail, observed_updated_at=observed)
        self.assertEqual(details_payload("igdb", "game", media.metadata)["game"]["platforms"], ["PC", "Switch"])
        with transaction.atomic():
            offline = upsert_media_from_add_payload(media_seed(provider_key="igdb", provider_id="78", media_type="game", title="Offline", raw=forged), trusted_detail={}, observed_updated_at=None)
        self.assertEqual(details_payload("igdb", "game", offline.metadata)["game"]["received"], [])
        self.assertFalse(offline.facets.filter(kind="platform").exists())

    def test_backup_restores_files_without_these_contracts(self):
        media = MediaItem.objects.create(title="Show", media_type="tv", primary_provider="tmdb", primary_provider_id="9", metadata=ingest_details({}, "tmdb", "tv", {"episode_run_time": [45]}))
        TrackingEntry.objects.create(user=self.user, media=media)
        document = export_user_data(self.user)
        self.assertEqual(document["media"][0]["metadata"]["catalog"]["screen"]["runtime"]["minutes"], 45)
        document["media"][0].update(primary_provider_id="restored", slug="restored")
        metadata = document["media"][0]["metadata"]
        for domain in ("screen", "game"):
            metadata["catalog"].pop(domain)
            metadata["contract_versions"].pop(domain)
        metadata["normalized"] = {"duration_minutes": 30}
        import_user_data(self.other, document, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)
        restored = MediaItem.objects.get(primary_provider_id="restored")
        self.assertEqual(details_payload("tmdb", "tv", restored.metadata)["screen"]["runtime"]["minutes"], 30)
        self.assertEqual(restored.duration_minutes, 30)
        # The old flat fields are facts now and are not kept.
        self.assertNotIn("normalized", restored.metadata)

    def test_backup_of_a_work_without_a_contract_keeps_its_old_description(self):
        # How a naver book looked in a backup from before stored works dropped their old flat fields.
        metadata = {**set_details({}, {}), "normalized": {"description": "옛 소개"}}
        media = MediaItem.objects.create(title="Book", media_type="book", primary_provider="naver-books", primary_provider_id="10", metadata=metadata)
        MediaItem._base_manager.filter(pk=media.pk).update(metadata=metadata)
        TrackingEntry.objects.create(user=self.user, media=media)
        document = export_user_data(self.user)
        document["media"][0].update(primary_provider_id="restored-book", slug="restored-book")
        document["media"][0]["metadata"] = metadata
        import_user_data(self.other, document, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)
        restored = MediaItem.objects.get(primary_provider_id="restored-book")
        self.assertEqual(details_payload("naver-books", "book", restored.metadata)["overview"]["description"], "옛 소개")
        self.assertNotIn("normalized", restored.metadata)

    def test_backfill_dry_run_apply_and_repeat(self):
        legacy = MediaItem.objects.create(title="Legacy", media_type="tv", primary_provider="tmdb", primary_provider_id="400")
        # Saving converts stored metadata, so the old form is written past save() as a row from before.
        MediaItem._base_manager.filter(pk=legacy.pk).update(metadata={"raw": {"episode_run_time": [], "last_episode_to_air": {"runtime": 56}}})
        call_command("backfill_screen_game", stdout=io.StringIO())
        legacy.refresh_from_db()
        self.assertNotIn("screen", legacy.metadata.get("contract_versions", {}))
        out = io.StringIO()
        call_command("backfill_screen_game", apply=True, stdout=out)
        self.assertIn("converted=1", out.getvalue())
        legacy.refresh_from_db()
        self.assertEqual(legacy.duration_minutes, 56)
        out = io.StringIO()
        call_command("backfill_screen_game", apply=True, stdout=out)
        self.assertIn("converted=0", out.getvalue())


class IgdbAdapterTests(SimpleTestCase):
    @patch("apps.providers.http_client.client")
    def test_requested_fields_left_out_mean_none_but_a_failed_time_request_is_unknown(self, client):
        from apps.providers.adapters.igdb import fetch_igdb_detail
        from apps.providers.tests import StubClient
        class Unavailable:
            def raise_for_status(self):
                raise httpx.HTTPError("down")

        provider = ProviderConfig(provider_key="igdb", display_name="IGDB")
        with patch.object(ProviderConfig, "get_credentials", return_value={"client_id": "id", "access_token": "token"}):
            client.return_value = StubClient([{"id": 9, "name": "Game"}], [])
            detail = fetch_igdb_detail(provider, "9")
            self.assertEqual((detail["platforms"], detail["version_title"], detail["_time_to_beat"]), ([], None, None))
            stub = StubClient([{"id": 9, "name": "Game"}])
            stub.responses.append(Unavailable())
            client.return_value = stub
            self.assertNotIn("_time_to_beat", fetch_igdb_detail(provider, "9"))


class DetailsDataMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0041_backfill_contributors")
    migrate_to = ("media", "0042_backfill_screen_game")

    def test_startup_converts_only_derived_values_and_rollback_keeps_later_changes(self):
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        state = executor.loader.project_state([self.migrate_from]).apps
        OldMediaItem, OldFacet, OldSnapshot = (state.get_model("media", name) for name in ("MediaItem", "MediaFacet", "MediaStructureSnapshot"))
        raw = {"episode_run_time": [], "last_episode_to_air": {"runtime": 56}, "original_language": "en", "status": "Ended"}
        media = OldMediaItem.objects.create(title="Show", slug="show-details", media_type="tv", primary_provider="tmdb", primary_provider_id="500", metadata={"raw": raw}, media_status="Kept status")
        OldFacet.objects.create(media_id=media.pk, kind="genre", key="Kept genre")
        groups = [{"id": "1", "title": "S1", "number": 1, "item_count": 8, "release_date": "", "poster_url": "", "duration_minutes": 47}]
        OldSnapshot.objects.create(media_id=media.pk, group_key="", revision="r", payload={"kind": "episodes", "groups": groups, "items": []})
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_to])
            state = executor.loader.project_state([self.migrate_to]).apps
            NewMediaItem, NewFacet, NewSnapshot = (state.get_model("media", name) for name in ("MediaItem", "MediaFacet", "MediaStructureSnapshot"))
            migrated = NewMediaItem.objects.get(pk=media.pk)
            self.assertEqual((migrated.duration_minutes, migrated.language, migrated.media_status), (56, "en", "Kept status"))
            self.assertEqual(set(NewFacet.objects.filter(media_id=media.pk).values_list("kind", "key")), {("genre", "Kept genre"), ("language", "en")})
            self.assertEqual(NewSnapshot.objects.get(media_id=media.pk).payload["groups"][0]["runtime"], {"minutes": 47, "scope": "episode", "basis": "average"})
            refreshed = ingest_details(migrated.metadata, "tmdb", "tv", {"episode_run_time": [44]})
            NewMediaItem.objects.filter(pk=media.pk).update(metadata=refreshed, duration_minutes=44)
            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_from])
            state = executor.loader.project_state([self.migrate_from]).apps
            restored = state.get_model("media", "MediaItem").objects.get(pk=media.pk)
            self.assertEqual(restored.metadata["normalized"], {"duration_minutes": 44, "language": "en"})
            self.assertEqual(restored.duration_minutes, 44)
            self.assertEqual(state.get_model("media", "MediaStructureSnapshot").objects.get(media_id=media.pk).payload["groups"][0]["duration_minutes"], 47)
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())


class SeasonRuntimeMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0053_remove_character_reads")
    migrate_to = ("media", "0054_season_runtimes_from_agreeing_episodes")

    def test_a_stored_season_keeps_a_runtime_only_when_its_episodes_agree(self):
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        state = executor.loader.project_state([self.migrate_from]).apps
        OldMediaItem, OldSnapshot = (state.get_model("media", name) for name in ("MediaItem", "MediaStructureSnapshot"))
        media = OldMediaItem.objects.create(title="Show", slug="show-seasons", media_type="tv", primary_provider="tmdb", primary_provider_id="501")
        average = {"minutes": 50, "scope": "episode", "basis": "average"}
        season = lambda number, runtime: {"id": str(number), "title": f"S{number}", "number": number, "runtime": runtime}
        episodes = lambda *minutes: [{"id": str(index), "duration_minutes": value} for index, value in enumerate(minutes)]
        payloads = {
            "1": {"kind": "episodes", "selected_group": "1", "groups": [season(1, average)], "items": episodes(48, 49, 59)},
            "2": {"kind": "episodes", "selected_group": "2", "groups": [season(2, average)], "items": episodes(24, 24, None)},
            "": {"kind": "episodes", "selected_group": "1", "groups": [season(1, None), season(3, average)], "items": episodes(24)},
        }
        for key, payload in payloads.items():
            OldSnapshot.objects.create(media_id=media.pk, group_key=key, revision="r", payload=payload)
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_to])
            state = executor.loader.project_state([self.migrate_to]).apps
            runtimes = {
                snapshot.group_key: [group["runtime"] for group in snapshot.payload["groups"]]
                for snapshot in state.get_model("media", "MediaStructureSnapshot").objects.filter(media_id=media.pk)
            }
            # Episodes of different lengths have no one runtime; a season stored without its episodes loses its average.
            self.assertEqual(runtimes, {
                "1": [None],
                "2": [{"minutes": 24, "scope": "episode", "basis": "reported"}],
                "": [None, None],
            })
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())


class NormalizedRemovalMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0055_refetch_old_anilist_characters")
    migrate_to = ("media", "0056_remove_normalized_metadata")

    def test_stored_works_drop_old_flat_fields_and_works_without_a_contract_keep_them_as_facts(self):
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        OldMediaItem = executor.loader.project_state([self.migrate_from]).apps.get_model("media", "MediaItem")
        book = OldMediaItem.objects.create(title="Book", slug="naver-book", media_type="book", primary_provider="naver-books", primary_provider_id="10",
                                           metadata={**set_details({}, {}), "normalized": {"description": "옛 소개", "progress_unit": "page"}})
        show = OldMediaItem.objects.create(title="Show", slug="tmdb-show", media_type="tv", primary_provider="tmdb", primary_provider_id="11",
                                           metadata={**ingest_details({}, "tmdb", "tv", {"overview": "소개"}), "normalized": {"progress_unit": "episode"}})
        # Values no longer read that an older release had put in a summary column and filters.
        OldFacet = executor.loader.project_state([self.migrate_from]).apps.get_model("media", "MediaFacet")
        anime = OldMediaItem.objects.create(title="Anime", slug="anilist-anime", media_type="anime", primary_provider="anilist", primary_provider_id="12",
                                            metadata={**set_details({}, {}), "normalized": {"language": "ja"}})
        jikan = OldMediaItem.objects.create(title="Jikan", slug="jikan-anime", media_type="anime", primary_provider="jikan", primary_provider_id="13",
                                            metadata={**set_details({}, {}), "normalized": {"studios": ["Old Studio"]}})
        OldMediaItem.objects.filter(pk=anime.pk).update(language="ja")
        OldFacet.objects.create(media_id=anime.pk, kind="language", key="ja")
        OldFacet.objects.create(media_id=jikan.pk, kind="studio", key="Old Studio")
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_to])
            NewMediaItem = executor.loader.project_state([self.migrate_to]).apps.get_model("media", "MediaItem")
            migrated_book, migrated_show = NewMediaItem.objects.get(pk=book.pk), NewMediaItem.objects.get(pk=show.pk)
            self.assertNotIn("normalized", migrated_book.metadata)
            self.assertNotIn("normalized", migrated_show.metadata)
            self.assertEqual(details_payload("naver-books", "book", migrated_book.metadata)["overview"]["description"], "옛 소개")
            self.assertEqual(details_payload("tmdb", "tv", migrated_show.metadata)["overview"]["description"], "소개")
            self.assertEqual((migrated_book.updated_at, migrated_show.updated_at), (book.updated_at, show.updated_at))
            NewFacet = executor.loader.project_state([self.migrate_to]).apps.get_model("media", "MediaFacet")
            self.assertEqual(NewMediaItem.objects.get(pk=anime.pk).language, "")
            self.assertFalse(NewFacet.objects.filter(media_id__in=[anime.pk, jikan.pk]).exists())
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())
