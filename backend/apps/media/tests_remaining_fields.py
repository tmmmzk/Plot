from datetime import date, datetime, timezone
from importlib import import_module

from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import SimpleTestCase, TestCase, TransactionTestCase

from pydantic import ValidationError

from apps.media.details import (
    backdrop_source, details_payload, downgrade_details, downgrade_game_status, ingest_details, migrate_details, stored_details,
    unowned_normalized,
)
from apps.media.media_summary import derived_values, normalized_metadata
from apps.media.models import MediaItem
from apps.media.publication import downgrade_publication, migrate_publication, migrate_publication_structure
from apps.media.serializers import public_catalog
from apps.providers.cache_policy import release_state
from apps.providers.details import response_details


def stamp(day: str) -> int:
    return int(datetime.fromisoformat(day).replace(tzinfo=timezone.utc).timestamp())


ANIME = {
    "format": "TV", "status": "RELEASING", "season": "SPRING", "seasonYear": 2024, "episodes": 12,
    "startDate": {"year": 2024, "month": 4, "day": 5}, "endDate": {"year": None, "month": None, "day": None},
    "description": "<p>봄에 시작한 이야기</p>", "genres": ["Romance", "Drama"], "averageScore": 78, "source": "LIGHT_NOVEL",
    "bannerImage": "https://images.example.com/banners/spring.jpg",
}


class RemainingFieldConversionTests(SimpleTestCase):
    def test_anilist_facts_keep_codes_and_dates_at_their_precision(self):
        details = response_details("anilist", "anime", ANIME)
        screen, overview = details["screen"], details["overview"]
        self.assertEqual((screen["format"], screen["status"]), ("TV", {"code": "ongoing", "source_text": "RELEASING"}))
        self.assertEqual((screen["broadcast_season"], screen["episode_count"]), ({"quarter": "SPRING", "year": 2024}, 12))
        self.assertEqual(screen["released_at"], {"value": "2024-04-05", "precision": "day", "basis": "reported"})
        self.assertIsNone(screen["ended_at"])
        self.assertEqual((overview["description"], overview["genres"]), ("봄에 시작한 이야기", ["Romance", "Drama"]))
        self.assertEqual((overview["rating"], overview["source_material"]), ({"value": 78.0, "scale": 100}, "LIGHT_NOVEL"))
        year_only = response_details("anilist", "anime", {"startDate": {"year": 2023, "month": None, "day": None}})["screen"]
        self.assertEqual(year_only["released_at"], {"value": "2023", "precision": "year", "basis": "reported"})

    def test_tmdb_series_ends_only_once_its_run_is_over(self):
        returning = response_details("tmdb", "tv", {"status": "Returning Series", "first_air_date": "2022-02-17", "last_air_date": "2025-03-20"})["screen"]
        self.assertEqual(returning["status"], {"code": "ongoing", "source_text": "Returning Series"})
        self.assertIsNone(returning["ended_at"])
        self.assertIn("ended_at", returning["received"])
        ended = response_details("tmdb", "tv", {"status": "Ended", "last_air_date": "2013-09-29"})["screen"]
        self.assertEqual(ended["ended_at"]["value"], "2013-09-29")
        # TMDB has no format; the work type is not one.
        self.assertNotIn("format", ended["received"])

    def test_unrated_works_have_no_score(self):
        self.assertIsNone(response_details("tmdb", "movie", {"vote_average": 0})["overview"]["rating"])
        self.assertEqual(response_details("tmdb", "movie", {"vote_average": 7.5})["overview"]["rating"], {"value": 7.5, "scale": 10})
        self.assertIsNone(response_details("yes24", "book", {"starScore": 0})["overview"]["rating"])
        self.assertEqual(response_details("yes24", "book", {"starScore": "9.2"})["overview"]["rating"], {"value": 9.2, "scale": 10})

    def test_igdb_release_keeps_the_precision_igdb_states(self):
        def released(entry):
            raw = {"first_release_date": stamp("2028-12-31"), "release_dates": [{"date": stamp("2028-12-31"), **entry}]}
            return response_details("igdb", "game", raw)["game"]["released_at"]

        self.assertEqual(released({"date_format": 2, "human": "2028"}), {"value": "2028", "precision": "year", "basis": "reported"})
        self.assertEqual(released({"date_format": 1, "human": "Dec 2028"}), {"value": "2028-12", "precision": "month", "basis": "reported"})
        self.assertEqual(released({"date_format": 6, "human": "Q4 2028"}), {"value": "Q4 2028", "precision": "text", "basis": "reported"})
        self.assertIsNone(released({"date_format": 7, "human": "TBD"}))
        self.assertEqual(released({"date_format": 0, "human": "Dec 31, 2028"})["precision"], "day")
        # A response saved before the release entries were requested reads as the day it names.
        old = response_details("igdb", "game", {"first_release_date": stamp("2022-02-25")})["game"]["released_at"]
        self.assertEqual(old, {"value": "2022-02-25", "precision": "day", "basis": "reported"})

    def test_igdb_names_and_empty_fields_are_facts(self):
        game = response_details("igdb", "game", {"game_type": {"type": "Remake"}, "game_status": None, "first_release_date": None})["game"]
        self.assertEqual((game["game_type"], game["status"], game["released_at"]), ("Remake", None, None))
        self.assertEqual(game["received"], ["game_type", "status", "released_at"])

    def test_igdb_status_is_a_release_code_with_igdb_wording(self):
        def status(name):
            return response_details("igdb", "game", {"game_status": {"status": name}})["game"]["status"]

        self.assertEqual(status("Early Access"), {"code": "ongoing", "source_text": "Early Access"})
        self.assertEqual(status("Delisted"), {"code": None, "source_text": "Delisted"})
        # Version 2 kept the wording alone: it reads as the same code, and a rollback returns the wording.
        game = {"received": ["status"], "platforms": [], "version_title": None, "time_to_beat": None, "game_type": None, "status": "Released", "released_at": None}
        stored = {"contract_versions": {"screen": 2, "game": 2, "overview": 1}, "catalog": {"screen": None, "game": game, "overview": None}}
        upgraded, _ = migrate_details("igdb", "game", stored)
        self.assertEqual(upgraded["contract_versions"]["game"], 3)
        self.assertEqual(upgraded["catalog"]["game"]["status"], {"code": "finished", "source_text": "Released"})
        restored = downgrade_game_status(upgraded)
        self.assertEqual((restored["contract_versions"]["game"], restored["catalog"]["game"]["status"]), (2, "Released"))

    def test_responses_give_the_facts_without_what_the_server_keeps_for_itself(self):
        tmdb = response_details("tmdb", "tv", {"genres": [{"name": "Action & Adventure"}, {"name": "드라마"}], "backdrop_path": "/b.jpg", "status": "Ended"})
        catalog = public_catalog("tmdb", tmdb)
        self.assertNotIn("received", catalog["screen"])
        self.assertNotIn("received", catalog["overview"])
        # The backdrop is the work's image, not a fact.
        self.assertNotIn("backdrop_url", catalog["overview"])
        # Genres read as the library's genre filter names them.
        self.assertEqual(catalog["overview"]["genres"], ["액션", "모험", "드라마"])
        igdb = public_catalog("igdb", response_details("igdb", "game", {"genres": [{"name": "Role-playing (RPG)"}, {"name": "Indie"}]}))
        self.assertEqual((igdb["overview"]["genres"], "received" in igdb["game"]), (["RPG", "인디"], False))
        anilist = public_catalog("anilist", response_details("anilist", "anime", {"genres": ["Slice of Life"]}))
        self.assertEqual(anilist["overview"]["genres"], ["일상"])

    def test_stored_structures_move_to_the_response_shape_and_back(self):
        migration = import_module("apps.media.migrations.0046_structure_values")
        old = {
            "kind": "episodes", "provider": "tmdb", "selected_group": "1",
            "groups": [{"id": "1", "title": "시즌 1", "number": 1, "item_count": 2, "release_date": "2022-02-17", "poster_url": "",
                        "description": "", "end_date": "2022-02-24", "media_status": "FINISHED", "average_score": 8.4, "runtime": None}],
            "items": [{"id": "9", "number": 1, "title": "첫 화", "subtitle": "S01E01", "description": "", "release_date": "2022-02-17",
                       "image_url": "", "external_url": "", "duration_minutes": 55, "publication_date": None}],
            "related": [{"id": "77", "title": "다른 작품", "subtitle": "", "original_title": None, "relation": "RECOMMENDATION",
                         "media_type": "tv", "poster_url": "", "external_url": "https://www.themoviedb.org/tv/77", "release_year": 2020}],
        }
        new = migration.convert(old)
        day = {"value": "2022-02-17", "precision": "day", "basis": "reported"}
        self.assertEqual({key: new["groups"][0][key] for key in ("status", "released_at", "rating")}, {"status": "finished", "released_at": day, "rating": {"value": 8.4, "scale": 10}})
        self.assertEqual(new["groups"][0]["ended_at"]["value"], "2022-02-24")
        self.assertEqual((new["items"][0]["released_at"], "release_date" in new["items"][0]), (day, False))
        self.assertEqual(new["related"][0]["source"], {"id": "77", "url": "https://www.themoviedb.org/tv/77"})
        self.assertEqual(migration.convert(new), new)
        self.assertEqual(migration.restore(new), old)
        # A season without a score said 0; it has no rating.
        self.assertIsNone(migration.convert({**old, "groups": [{**old["groups"][0], "average_score": 0.0}]})["groups"][0]["rating"])

    def test_stored_structures_lose_their_display_subtitles_to_the_fields_they_repeated(self):
        migration = import_module("apps.media.migrations.0047_drop_subtitles")
        work = {"title": "Violet Evergarden: Special", "relation": "SIDE_STORY", "media_type": "anime", "poster_url": "", "release_year": 2018}
        anilist = {"kind": "series", "provider": "anilist", "selected_group": "", "groups": [], "items": [], "related": [
            {**work, "source": {"id": "1", "url": ""}, "subtitle": "ヴァイオレット・エヴァーガーデン 外伝"},
            {**work, "source": {"id": "2", "url": ""}, "subtitle": ""},
            {**work, "source": {"id": "3", "url": ""}, "subtitle": "확인된 원제", "original_title": "확인된 원제"}]}
        converted = migration.convert(anilist)
        # Stored before original titles, a related work's subtitle came from the field the original title comes from.
        self.assertEqual([item["original_title"] for item in converted["related"]], ["ヴァイオレット・エヴァーガーデン 外伝", None, "확인된 원제"])
        self.assertFalse(any("subtitle" in item for item in converted["related"]))
        self.assertEqual(migration.convert(converted), converted)
        self.assertEqual(migration.restore(converted)["related"][0]["subtitle"], "ヴァイオレット・エヴァーガーデン 外伝")
        # IGDB's was the edition's name.
        igdb = migration.convert({**anilist, "provider": "igdb", "related": [{**work, "source": {"id": "4", "url": ""}, "subtitle": "Gold Edition", "original_title": None}]})
        self.assertEqual((igdb["related"][0]["version_title"], igdb["related"][0]["original_title"]), ("Gold Edition", None))
        # An episode's line was its season and number; an edition's its publishers and pages.
        episode = {"id": "9", "number": 2, "title": "둘째 화", "subtitle": "S01E02", "description": "", "released_at": None, "image_url": "", "external_url": "", "duration_minutes": 55}
        tv = migration.convert({"kind": "episodes", "provider": "tmdb", "selected_group": "1", "groups": [], "items": [episode], "related": []})
        self.assertEqual((tv["items"][0]["season_number"], "subtitle" in tv["items"][0]), (1, False))
        edition = {**episode, "id": "/books/OL2M", "number": 1, "subtitle": "Press · Other Press · 240페이지"}
        books = {"kind": "editions", "provider": "open-library", "selected_group": "", "groups": [], "items": [edition, {**edition, "subtitle": "Press"}], "related": []}
        converted = migration.convert(books)
        self.assertEqual([(item["publishers"], item["pages"]) for item in converted["items"]], [(["Press", "Other Press"], 240), (["Press"], None)])
        self.assertEqual(migration.restore(converted)["items"], books["items"])
        self.assertEqual(migration.restore(tv)["items"][0]["subtitle"], "S01E02")

    def test_publication_backfill_leaves_editions_already_in_the_response_shape(self):
        current = {"kind": "editions", "items": [{"id": "/books/OL2M", "released_at": None, "publishers": [], "pages": None}]}
        self.assertEqual(migrate_publication_structure(current), current)
        old = {"kind": "editions", "items": [{"id": "/books/OL2M", "release_date": "1991-11"}]}
        self.assertEqual(migrate_publication_structure(old)["items"][0]["publication_date"]["value"], "1991-11")

    def test_books_have_a_description_and_no_screen_facts(self):
        kakao = response_details("kakao-books", "book", {"contents": "서점이 적은 소개"})
        self.assertEqual((kakao["screen"], kakao["overview"]["description"]), (None, "서점이 적은 소개"))
        library = response_details("open-library", "book", {"_work": {"description": {"value": "작품 설명"}}})
        self.assertEqual(library["overview"]["description"], "작품 설명")

    def test_stored_dates_decide_how_often_details_are_fetched_again(self):
        # A year-only release is dated to the year's last day, as IGDB itself does.
        upcoming = str(date.today().year + 2)
        state = lambda **facts: release_state("igdb", "game", **{"code": "", "released": "", "ended": "", **facts})
        self.assertEqual(state(released=upcoming), "upcoming")
        self.assertEqual(state(released="2022-02-25"), "stable")
        self.assertEqual(state(released="Q4 2027"), "active")
        # Codes, not provider wording, decide the rest.
        self.assertEqual(release_state("tmdb", "movie", code="upcoming", released="", ended=""), "upcoming")
        self.assertEqual(release_state("anilist", "anime", code="hiatus", released="2020-01-01", ended=""), "active")


class RemainingFieldStorageTests(TestCase):
    def test_flat_fields_are_projected_from_the_facts_without_reading_raw(self):
        metadata = ingest_details({"raw": ANIME}, "anilist", "anime", ANIME)
        # Raw that changed after the facts were stored is not read again.
        metadata["raw"] = {**ANIME, "status": "FINISHED", "genres": ["Horror"]}
        flat = normalized_metadata("anilist", "anime", metadata)
        self.assertEqual((flat["media_status"], flat["media_format"], flat["season"], flat["season_year"]), ("RELEASING", "TV", "SPRING", 2024))
        # The flat field keeps AniList's names; the genre filter names them once, in Korean.
        self.assertEqual((flat["genres"], flat["average_score"], flat["score_scale"]), (["Romance", "Drama"], 78.0, 100))
        self.assertEqual({key for kind, key in derived_values("anilist", "1", "anime", metadata)[1] if kind == "genre"}, {"로맨스", "드라마"})
        self.assertEqual((flat["release_date"], flat["end_date"], flat["episode_count"]), ("2024-04-05", "", 12))
        tv = ingest_details({}, "tmdb", "tv", {"status": "Ended", "first_air_date": "2008-01-20", "last_air_date": "2013-09-29"})
        self.assertEqual(normalized_metadata("tmdb", "tv", tv)["media_format"], "TV")
        self.assertEqual(derived_values("tmdb", "1", "tv", tv)[0]["release_status"], "finished")

    def test_version_one_facts_keep_what_they_hold_and_gain_the_rest(self):
        stored = {
            "contract_versions": {"screen": 1, "game": 1},
            "catalog": {"screen": {"received": ["runtime"], "runtime": {"minutes": 24, "scope": "episode", "basis": "reported"}, "original_language": None}, "game": None},
            "raw": {"status": "FINISHED", "episodes": 13},
            "normalized": {"description": "옛 소개", "season": "FALL", "season_year": 2019},
        }
        upgraded, status = migrate_details("anilist", "anime", stored)
        screen, overview = upgraded["catalog"]["screen"], upgraded["catalog"]["overview"]
        self.assertEqual(status, "preserved")
        self.assertEqual((screen["runtime"]["minutes"], screen["episode_count"], screen["status"]["code"]), (24, 13, "finished"))
        self.assertEqual((screen["broadcast_season"], overview["description"]), ({"quarter": "FALL", "year": 2019}, "옛 소개"))
        self.assertEqual(upgraded["contract_versions"], {"screen": 2, "game": 3, "overview": 1})
        self.assertNotIn("description", upgraded["normalized"])
        self.assertEqual(migrate_details("anilist", "anime", upgraded), (upgraded, "current"))
        rolled_back = downgrade_details("anilist", "anime", upgraded)
        self.assertEqual(rolled_back["contract_versions"], {"screen": 1, "game": 1})
        self.assertEqual(set(rolled_back["catalog"]["screen"]), {"received", "runtime", "original_language"})
        self.assertEqual((rolled_back["normalized"]["description"], rolled_back["normalized"]["episode_count"]), ("옛 소개", 13))

    def test_manga_serialization_moves_to_the_publication(self):
        stored = {
            "contract_versions": {"publication": 1},
            "catalog": {"publication": {"chapters": {"value": 120, "unit": "chapter", "basis": "reported"}}},
            "raw": {"status": "RELEASING", "format": "MANGA"},
        }
        _, upgraded, status = migrate_publication("anilist", "manga", "9", None, stored)
        publication = upgraded["catalog"]["publication"]
        self.assertEqual(status, "converted")
        self.assertEqual((publication["status"], publication["work_format"]), ({"code": "ongoing", "source_text": "RELEASING"}, "MANGA"))
        self.assertEqual(normalized_metadata("anilist", "manga", upgraded)["media_status"], "RELEASING")
        restored = downgrade_publication(upgraded)
        self.assertEqual(restored["contract_versions"]["publication"], 1)
        self.assertNotIn("status", restored["catalog"]["publication"])
        self.assertEqual(restored["normalized"], {"media_status": "RELEASING", "media_format": "MANGA"})

    def test_an_unreadable_tmdb_status_leaves_the_end_date_alone(self):
        ended = ingest_details({}, "tmdb", "tv", {"status": "Ended", "last_air_date": "2013-09-29"})
        unreadable = ingest_details(ended, "tmdb", "tv", {"status": 5, "last_air_date": "2013-09-29"})
        self.assertEqual(unreadable["catalog"]["screen"]["ended_at"]["value"], "2013-09-29")

    def test_current_facts_missing_a_field_are_rejected(self):
        stored = ingest_details({}, "tmdb", "tv", {"status": "Ended"})
        del stored["catalog"]["screen"]["format"]
        with self.assertRaises(ValidationError):
            stored_details(stored)

    def test_old_korean_anilist_genres_return_to_anilist_names(self):
        migrated, _ = migrate_details("anilist", "anime", {"normalized": {"genres": ["드라마", "직접 붙인 장르"]}})
        self.assertEqual(migrated["catalog"]["overview"]["genres"], ["Drama", "직접 붙인 장르"])
        self.assertEqual(normalized_metadata("anilist", "anime", migrated)["genres"], ["Drama", "직접 붙인 장르"])
        self.assertEqual({key for kind, key in derived_values("anilist", "1", "anime", migrated)[1] if kind == "genre"}, {"드라마", "직접 붙인 장르"})

    def test_contracted_works_read_no_legacy_facts(self):
        # Not yet converted: the flat field keeps its old value, but no legacy fact is built on each read.
        old = {"normalized": {"description": "옛 소개", "backdrop_url": "https://images.example.com/old.jpg"}}
        self.assertEqual(details_payload("tmdb", "tv", old)["overview"]["received"], [])
        self.assertEqual(normalized_metadata("tmdb", "tv", old)["description"], "옛 소개")
        self.assertEqual(backdrop_source("tmdb", "tv", old), "https://images.example.com/old.jpg")
        stored = ingest_details({}, "tmdb", "tv", {"backdrop_path": "/spring.jpg"})
        self.assertEqual(backdrop_source("tmdb", "tv", stored), "https://image.tmdb.org/t/p/w1280/spring.jpg")

    def test_manga_status_and_format_are_not_written_back_to_old_fields(self):
        kept = unowned_normalized("anilist", "manga", {"media_status": "RELEASING", "media_format": "MANGA", "progress_unit": "chapter"})
        self.assertEqual(kept, {"progress_unit": "chapter"})
        stored = {"contract_versions": {"publication": 1}, "catalog": {"publication": None}, "raw": {}, "normalized": {"media_status": "FINISHED"}}
        _, upgraded, status = migrate_publication("anilist", "manga", "9", None, stored)
        self.assertEqual((status, upgraded["catalog"]["publication"]["status"]["code"]), ("preserved", "finished"))

    def test_manga_status_survives_the_screen_and_game_conversion_running_first(self):
        # 0044 and save() convert these facts before the publication, so they must not drop its old fields.
        stored = {"contract_versions": {"publication": 1}, "catalog": {"publication": None}, "raw": {}, "normalized": {"media_status": "HIATUS", "media_format": "MANGA"}}
        metadata, _ = migrate_details("anilist", "manga", stored)
        _, upgraded, _ = migrate_publication("anilist", "manga", "9", None, metadata)
        self.assertEqual(upgraded["catalog"]["publication"]["status"]["code"], "hiatus")
        self.assertEqual(upgraded["catalog"]["publication"]["work_format"], "MANGA")
        # Rolling back a publication made only to hold them gives the null back.
        self.assertIsNone(downgrade_publication(upgraded)["catalog"]["publication"])

    def test_an_out_of_range_igdb_date_is_skipped_not_fatal(self):
        game = response_details("igdb", "game", {"first_release_date": 10**20, "game_type": {"type": "Main Game"}})["game"]
        self.assertEqual((game["received"], game["game_type"]), (["game_type"], "Main Game"))

    def test_version_one_fields_are_not_rewritten_from_an_older_search_raw(self):
        # Added from a search result: raw kept the search's platforms while the server's details set the facts.
        stored = {
            "contract_versions": {"screen": 1, "game": 1},
            "catalog": {"screen": None, "game": {"received": ["platforms", "version_title"], "platforms": ["PC", "PlayStation 5"], "version_title": "Definitive", "time_to_beat": None}},
            "raw": {"platforms": [{"name": "PC"}], "version_title": None, "game_type": {"type": "Main Game"}},
        }
        game = migrate_details("igdb", "game", stored)[0]["catalog"]["game"]
        self.assertEqual((game["platforms"], game["version_title"], game["game_type"]), (["PC", "PlayStation 5"], "Definitive", "Main Game"))
        # A field the earlier version had not received stays so, even when raw has it.
        emptied = {**stored, "catalog": {"screen": None, "game": {"received": ["platforms"], "platforms": [], "version_title": None, "time_to_beat": None}}}
        game = migrate_details("igdb", "game", {**emptied, "raw": {"platforms": [{"name": "PC"}], "version_title": "Old"}})[0]["catalog"]["game"]
        self.assertEqual((game["platforms"], game["version_title"], game["received"]), ([], None, ["platforms"]))

    def test_a_response_without_a_description_or_with_bad_genres_keeps_them(self):
        stored = ingest_details({}, "open-library", "book", {"_work": {"description": "작품 설명"}})
        kept = ingest_details(stored, "open-library", "book", {"_work": {"key": "/works/OL1W", "title": "책"}})
        self.assertEqual(kept["catalog"]["overview"]["description"], "작품 설명")
        cleared = ingest_details(stored, "open-library", "book", {"_work": {"description": ""}})
        self.assertIsNone(cleared["catalog"]["overview"]["description"])
        yes24 = ingest_details({}, "yes24", "book", {"contentDetail": {"bookSummary": "서점 소개"}})
        self.assertEqual(ingest_details(yes24, "yes24", "book", {"contentDetail": {}})["catalog"]["overview"]["description"], "서점 소개")
        genres = ingest_details({}, "tmdb", "movie", {"genres": [{"name": "드라마"}]})
        self.assertEqual(ingest_details(genres, "tmdb", "movie", {"genres": 123})["catalog"]["overview"]["genres"], ["드라마"])
        self.assertEqual(ingest_details(genres, "tmdb", "movie", {"genres": None})["catalog"]["overview"]["genres"], [])

    def test_saving_old_metadata_converts_it(self):
        media = MediaItem.objects.create(
            title="봄의 이야기", media_type="anime", primary_provider="anilist", primary_provider_id="77", metadata={"raw": ANIME},
        )
        media.refresh_from_db()
        self.assertEqual(media.metadata["contract_versions"]["overview"], 1)
        self.assertEqual((media.media_status, media.release_status, media.season), ("RELEASING", "ongoing", "SPRING"))
        self.assertEqual(details_payload("anilist", "anime", media.metadata)["overview"]["source_material"], "LIGHT_NOVEL")


class RemainingFieldMigrationTests(TransactionTestCase):
    def migrate(self, target):
        executor = MigrationExecutor(connection)
        executor.migrate([("media", target)])
        return executor.loader.project_state([("media", target)]).apps

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())

    def test_display_lines_move_only_for_version_one_titles(self):
        MediaItem = self.migrate("0046_structure_values").get_model("media", "MediaItem")
        moved = MediaItem.objects.create(title="책", slug="title-v1", media_type="book", primary_provider="yes24", primary_provider_id="1",
                                         metadata={"contract_versions": {"titles": 1}, "display_subtitle": "한강 저"})
        untouched = MediaItem.objects.create(title="애니", slug="title-none", media_type="anime", primary_provider="anilist", primary_provider_id="2",
                                             metadata={"display_subtitle": "原題", "raw": {"title": {"native": "原題"}}})
        MediaItem = self.migrate("0047_drop_subtitles").get_model("media", "MediaItem")
        moved, untouched = MediaItem.objects.get(pk=moved.pk), MediaItem.objects.get(pk=untouched.pk)
        self.assertEqual((moved.metadata["contract_versions"]["titles"], moved.metadata["legacy"]), (2, {"display_subtitle": "한강 저"}))
        # Its original title column is set when its details are fetched next, so the migration leaves it.
        self.assertEqual((untouched.metadata, untouched.original_title), ({"display_subtitle": "原題", "raw": {"title": {"native": "原題"}}}, ""))
        MediaItem = self.migrate("0046_structure_values").get_model("media", "MediaItem")
        self.assertEqual(MediaItem.objects.get(pk=moved.pk).metadata, {"contract_versions": {"titles": 1}, "display_subtitle": "한강 저"})

    def test_stored_works_move_to_the_facts_and_back(self):
        MediaItem = self.migrate("0043_relation_codes").get_model("media", "MediaItem")
        raw = {"status": "Returning Series", "first_air_date": "2022-02-17", "last_air_date": "2025-03-20", "vote_average": 0, "overview": "다시 돌아오는 이야기"}
        series = MediaItem.objects.create(
            title="돌아오는 이야기", slug="returning-story", media_type="tv", primary_provider="tmdb", primary_provider_id="300",
            metadata={"contract_versions": {"screen": 1, "game": 1, "publication": 1}, "catalog": {"screen": {"received": [], "runtime": None, "original_language": None}, "game": None, "publication": None}, "raw": raw,
                      "normalized": {"media_status": "Returning Series", "end_date": "2025-03-20", "description": "다시 돌아오는 이야기"}},
            media_status="Returning Series", release_date="2022-02-17",
        )
        MediaItem = self.migrate("0044_remaining_fields").get_model("media", "MediaItem")
        moved = MediaItem.objects.get(pk=series.pk)
        screen = moved.metadata["catalog"]["screen"]
        self.assertEqual((screen["status"]["code"], screen["ended_at"]), ("ongoing", None))
        self.assertEqual(moved.metadata["catalog"]["overview"]["description"], "다시 돌아오는 이야기")
        self.assertEqual((moved.media_status, moved.release_status, moved.release_date), ("Returning Series", "ongoing", "2022-02-17"))
        self.assertNotIn("end_date", moved.metadata["normalized"])

        MediaItem = self.migrate("0043_relation_codes").get_model("media", "MediaItem")
        back = MediaItem.objects.get(pk=series.pk)
        self.assertEqual(back.metadata["contract_versions"], {"screen": 1, "game": 1, "publication": 1})
        self.assertNotIn("overview", back.metadata["catalog"])
        self.assertEqual((back.metadata["normalized"]["media_status"], back.metadata["normalized"]["description"]), ("Returning Series", "다시 돌아오는 이야기"))
