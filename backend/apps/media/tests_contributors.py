"""Contributor roles survive ingestion, partial responses, filters, backups and backfill."""

import copy
import io
import json
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import SimpleTestCase, TestCase, TransactionTestCase
from django.utils import timezone

from apps.core.data_transfer import export_user_data, import_user_data
from apps.media.contributors import contributors_payload, ingest_contributors, migrate_contributors, restore_contributors, set_contributors
from apps.media.library_service import fetch_add_detail, upsert_media_from_add_payload
from apps.media.media_summary import derived_values
from apps.media.metadata import update_media_from_detail
from apps.media.models import MediaItem, TrackingEntry, TrackingEvent
from apps.media.tracking_schemas import AddLibraryItemIn
from apps.providers.contributors import (
    CREATIVE_ROLES, NATIONAL_LIBRARY_ROLE_CODES, YES24_ROLE_CODES, contributors_patch, merge_contributors, response_contributors,
)
from apps.providers.models import ProviderConfig
from apps.providers.normalization import YES24_CREATOR_ROLES, YES24_OTHER_ROLES, national_library_creators

FIXTURE = json.loads(Path(__file__).with_name("catalog_contributors.fixture.json").read_text())


def names(collection, role=None):
    return [item["person"]["name"] if "person" in item else item["name"] for item in collection["items"] if role is None or role in item["roles"]]


class ContributorsContractTests(SimpleTestCase):
    def test_fixture_keeps_roles_per_provider_field(self):
        for case in FIXTURE:
            with self.subTest(provider=case["provider"], media_type=case["media_type"]):
                self.assertEqual(response_contributors(case["provider"], case["media_type"], case["raw"]), case["expected"])

    def test_every_book_role_word_keeps_its_creator_meaning(self):
        for word in YES24_CREATOR_ROLES:
            with self.subTest(word=word):
                self.assertTrue(set(YES24_ROLE_CODES[word]) & CREATIVE_ROLES)
        for word in YES24_OTHER_ROLES:
            with self.subTest(word=word):
                self.assertFalse(set(YES24_ROLE_CODES[word]) & CREATIVE_ROLES)
        for word, codes in NATIONAL_LIBRARY_ROLE_CODES.items():
            with self.subTest(word=word):
                self.assertEqual(bool(set(codes) & CREATIVE_ROLES), word not in {"역자", "옮긴이", "번역자", "번역", "옮김", "역", "감수자", "감수"})

    def test_creator_filter_names_match_the_previous_book_parsers(self):
        # Expected names are what the creator filter held before roles were kept.
        lines = {
            "후지모토 타츠키 글,그림": ["후지모토 타츠키"], "헤르만 헤세 저/전영애 역": ["헤르만 헤세"],
            "J.K. 롤링 저/짐 케이,닐 패커 그림/강동혁 역": ["J.K. 롤링", "닐 패커", "짐 케이"],
            "장성락(REDICE STUDIO) 글그림/추공 원저/기소형 글": ["기소형", "장성락", "추공"],
            "한국철학사상연구회 기획/김교빈 글": ["김교빈"], "홍길동 글,그림,채색": ["홍길동"], "Writer, Translator": ["Translator", "Writer"],
            "김시내 옮김": [], "노희경 원저/이성숙,노을 공편": ["노을", "노희경", "이성숙"],
            "정상민,이홍석 글/뭉선생 그림/이우일 캐릭터": ["뭉선생", "이우일", "이홍석", "정상민"],
        }
        for line, expected in lines.items():
            with self.subTest(line=line):
                _, facets = derived_values("yes24", "sample-id", "book", ingest_contributors({}, "yes24", "book", {"author": line}))
                self.assertEqual(sorted(key for kind, key in facets if kind == "creator"), sorted(expected))
        for statement in ["지은이: J.K. 롤링 ;그린이: 미나리마 ;옮긴이: 강동혁; 박넷", "옮긴이: 강동혁;지은이: J.K. 롤링", "배창환", "김시내 옮김"]:
            with self.subTest(statement=statement):
                _, facets = derived_values("national-library-korea", "sample-id", "book", ingest_contributors({}, "national-library-korea", "book", {"AUTHOR": statement}))
                self.assertEqual(sorted(key for kind, key in facets if kind == "creator"), sorted(national_library_creators(statement)))

    def test_screen_and_game_filters_follow_roles(self):
        movie, tv, game = (FIXTURE[0], FIXTURE[1], FIXTURE[3])
        _, facets = derived_values("tmdb", "sample-id", "movie", ingest_contributors({}, "tmdb", "movie", movie["raw"]))
        # The writer of the source novel now counts as a creator too; the animator does not.
        self.assertEqual({key for kind, key in facets if kind == "creator"}, {"Director One", "Novelist"})
        self.assertEqual({key for kind, key in facets if kind == "studio"}, {"Studio Films"})
        _, facets = derived_values("tmdb", "sample-id", "tv", ingest_contributors({}, "tmdb", "tv", tv["raw"]))
        self.assertEqual({key for kind, key in facets if kind == "studio"}, {"Prod Co"})  # networks are not studios
        _, facets = derived_values("igdb", "sample-id", "game", ingest_contributors({}, "igdb", "game", game["raw"]))
        self.assertEqual({key for kind, key in facets if kind == "studio"}, {"Self Publisher"})
        self.assertEqual({key for kind, key in facets if kind == "publisher"}, {"Self Publisher", "Publisher Inc"})

    def test_missing_empty_and_invalid_fields_are_distinct(self):
        stored = merge_contributors("tmdb", "tv", None, contributors_patch("tmdb", "tv", FIXTURE[1]["raw"]))
        partial = merge_contributors("tmdb", "tv", stored, contributors_patch("tmdb", "tv", {"production_companies": [{"id": 6, "name": "New Prod"}]}))
        self.assertEqual(names(partial["companies"]), ["New Prod", "Network TV"])
        self.assertEqual(names(partial["people"]), ["Show Creator"])
        cleared = merge_contributors("tmdb", "tv", stored, contributors_patch("tmdb", "tv", {"networks": []}))
        self.assertEqual(names(cleared["companies"]), ["Prod Co"])
        self.assertEqual(cleared["companies"]["sources"], {"production_companies": "complete", "networks": "complete"})
        for invalid in ({"networks": "bad"}, {"networks": [{"id": 5}]}, {"created_by": [{"name": " "}]}):
            with self.subTest(invalid=invalid):
                self.assertEqual(merge_contributors("tmdb", "tv", stored, contributors_patch("tmdb", "tv", invalid)), stored)
        kakao = merge_contributors("kakao-books", "book", None, contributors_patch("kakao-books", "book", FIXTURE[6]["raw"]))
        authors_only = merge_contributors("kakao-books", "book", kakao, contributors_patch("kakao-books", "book", {"authors": ["New Author"]}))
        self.assertEqual([(item["person"]["name"], item["roles"]) for item in authors_only["people"]["items"]], [("New Author", ["author"]), ("Deborah Smith", ["translator"])])

    def test_names_are_gathered_only_within_one_field_of_one_response(self):
        value = response_contributors("kakao-books", "book", {"authors": ["Same Name"], "translators": ["Same Name"]})
        self.assertEqual([(item["person"]["name"], item["roles"]) for item in value["people"]["items"]], [("Same Name", ["author"]), ("Same Name", ["translator"])])
        value = response_contributors("tmdb", "movie", {"credits": {"crew": [{"id": 1, "name": "Same", "job": "Director"}, {"id": 2, "name": "Same", "job": "Director"}]}})
        self.assertEqual(len(value["people"]["items"]), 2)

    def test_unsupported_kinds_are_unavailable_and_unrequested_kinds_are_not_requested(self):
        self.assertEqual(response_contributors("anilist", "anime", {})["people"]["availability"], "unavailable")
        self.assertEqual(response_contributors("anilist", "anime", {})["companies"]["availability"], "not_requested")
        self.assertEqual(response_contributors("tmdb", "tv", {"created_by": []})["people"]["availability"], "available")


class ContributorsMigrationRulesTests(SimpleTestCase):
    def test_legacy_names_move_only_with_a_certain_role_and_give_way_to_real_fields(self):
        movie, status = migrate_contributors("tmdb", "movie", {"normalized": {"creators": ["Old Director"], "studios": ["Old Studio"], "title": "Kept"}})
        self.assertEqual(status, "preserved")
        public = contributors_payload("tmdb", "movie", movie)
        self.assertEqual([(item["person"]["name"], item["roles"], item["source"]) for item in public["people"]["items"]], [("Old Director", ["director"], "credits.crew")])
        self.assertEqual(public["companies"]["sources"], {"production_companies": "unknown"})
        self.assertEqual(movie["normalized"], {"title": "Kept"})
        self.assertNotIn("legacy", movie)
        self.assertEqual(migrate_contributors("tmdb", "movie", movie), (movie, "current"))
        refreshed = ingest_contributors(movie, "tmdb", "movie", {"credits": {"crew": [{"id": 1, "name": "New Director", "job": "Director"}]}})
        self.assertEqual(names(contributors_payload("tmdb", "movie", refreshed)["people"]), ["New Director"])
        self.assertEqual(names(contributors_payload("tmdb", "movie", refreshed)["companies"]), ["Old Studio"])

        game, _ = migrate_contributors("igdb", "game", {"normalized": {"studios": ["Dev"], "publishers": ["Dev", "Pub"]}})
        self.assertEqual([(item["name"], item["roles"]) for item in game["catalog"]["contributors"]["companies"]["items"]], [("Dev", ["developer", "publisher"]), ("Pub", ["publisher"])])

    def test_legacy_names_are_replaced_only_by_the_field_they_came_from(self):
        tv, _ = migrate_contributors("tmdb", "tv", {"normalized": {"studios": ["Old Production"]}})
        refreshed = ingest_contributors(tv, "tmdb", "tv", {"networks": [{"id": 5, "name": "Network TV"}]})
        companies = contributors_payload("tmdb", "tv", refreshed)["companies"]
        self.assertEqual([(item["name"], item["roles"]) for item in companies["items"]], [("Old Production", ["production"]), ("Network TV", ["network"])])
        self.assertEqual(companies["sources"], {"production_companies": "unknown", "networks": "complete"})
        # A backfill whose raw has only networks keeps the production companies from old metadata.
        mixed, status = migrate_contributors("tmdb", "tv", {"raw": {"networks": [{"id": 5, "name": "Network TV"}]}, "normalized": {"studios": ["Old Production"]}})
        self.assertEqual(status, "preserved")
        self.assertEqual(names(contributors_payload("tmdb", "tv", mixed)["companies"]), ["Old Production", "Network TV"])
        replaced = ingest_contributors(mixed, "tmdb", "tv", {"production_companies": [{"id": 6, "name": "New Prod"}]})
        self.assertEqual(names(contributors_payload("tmdb", "tv", replaced)["companies"]), ["New Prod", "Network TV"])

    def test_malformed_author_arrays_do_not_clear_stored_authors(self):
        for provider, key in (("yes24", "author"), ("national-library-korea", "AUTHOR")):
            with self.subTest(provider=provider):
                stored = merge_contributors(provider, "book", None, contributors_patch(provider, "book", {key: "홍길동 글"}))
                for bad in ([42], ["홍길동", None], {"name": "홍길동"}, 42):
                    self.assertEqual(merge_contributors(provider, "book", stored, contributors_patch(provider, "book", {key: bad})), stored)
                self.assertEqual(names(merge_contributors(provider, "book", stored, contributors_patch(provider, "book", {key: ["김철수 글"]}))["people"]), ["김철수"])

    def test_empty_legacy_defaults_stay_not_requested_and_raw_wins(self):
        migrated, status = migrate_contributors("tmdb", "tv", {"normalized": {"creators": [], "studios": []}})
        self.assertEqual(status, "converted")
        self.assertEqual(contributors_payload("tmdb", "tv", migrated)["people"]["availability"], "not_requested")
        migrated, _ = migrate_contributors("tmdb", "tv", {"raw": FIXTURE[1]["raw"], "normalized": {"creators": ["Stale"]}})
        self.assertEqual(names(contributors_payload("tmdb", "tv", migrated)["people"]), ["Show Creator"])

    def test_unsupported_providers_keep_their_old_lists_and_filters(self):
        migrated, _ = migrate_contributors("jikan", "anime", {"normalized": {"creators": ["Someone"], "studios": ["Studio"]}})
        self.assertEqual(migrated["normalized"], {"creators": ["Someone"], "studios": ["Studio"]})
        _, facets = derived_values("jikan", "sample-id", "anime", migrated)
        self.assertEqual({pair for pair in facets if pair[0] in {"creator", "studio"}}, {("creator", "Someone"), ("studio", "Studio")})
        self.assertEqual(restore_contributors("jikan", "anime", migrated)["normalized"], migrated["normalized"])

    def test_rollback_translates_the_current_contributors(self):
        metadata = ingest_contributors({}, "tmdb", "movie", FIXTURE[0]["raw"])
        restored = restore_contributors("tmdb", "movie", metadata)
        self.assertEqual(restore_contributors("tmdb", "movie", {**metadata, "normalized": None}), restored)
        # The previous release listed film directors only.
        self.assertEqual(restored, {"normalized": {"creators": ["Director One"], "studios": ["Studio Films"]}})
        game = restore_contributors("igdb", "game", ingest_contributors({}, "igdb", "game", FIXTURE[3]["raw"]))
        self.assertEqual(game["normalized"], {"studios": ["Self Publisher"], "publishers": ["Self Publisher", "Publisher Inc"]})


class ContributorsPersistenceTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="contributors-owner")
        self.other = get_user_model().objects.create_user(username="contributors-other")
        self.client.force_login(self.user)
        for provider, media_types in (("tmdb", ["movie", "tv"]), ("igdb", ["game"])):
            ProviderConfig.objects.update_or_create(provider_key=provider, defaults={"display_name": provider, "media_types": media_types, "capabilities": ["details", "search"], "enabled": True})
        raw = FIXTURE[1]["raw"]
        metadata = ingest_contributors({"raw": raw, "detail_refreshed_at": timezone.now().isoformat()}, "tmdb", "tv", raw)
        self.media = MediaItem.objects.create(title="Show", primary_provider="tmdb", primary_provider_id="100", media_type="tv", metadata=metadata)
        self.entry = TrackingEntry.objects.create(user=self.user, media=self.media)

    def test_refresh_replaces_only_received_fields_and_updates_filters(self):
        update_media_from_detail(self.media, {"production_companies": [{"id": 6, "name": "New Prod"}]})
        self.media.refresh_from_db()
        public = contributors_payload("tmdb", "tv", self.media.metadata)
        self.assertEqual(names(public["companies"]), ["New Prod", "Network TV"])
        self.assertEqual(set(self.media.facets.filter(kind="studio").values_list("key", flat=True)), {"New Prod"})
        self.assertEqual(set(self.media.facets.filter(kind="creator").values_list("key", flat=True)), {"Show Creator"})

    def test_library_detail_returns_stored_contributors(self):
        response = self.client.get(f"/api/media/library/{self.entry.id}")
        self.assertEqual(response.status_code, 200, response.content)
        contributors = response.json()["catalog"]["contributors"]
        self.assertEqual(contributors, FIXTURE[1]["expected"])
        self.assertNotIn("creators", response.json())

    def test_new_game_uses_server_details_and_never_client_companies(self):
        forged = {"involved_companies": [{"developer": True, "company": {"name": "Forged"}}]}
        payload = AddLibraryItemIn(provider_key="igdb", provider_id="77", media_type="game", title="Game", raw=forged)
        with patch("apps.media.library_service.fetch_provider_detail", return_value=FIXTURE[3]["raw"]) as fetch:
            detail, observed = fetch_add_detail(payload)
        fetch.assert_called_once_with("igdb", "77", "game")
        from django.db import transaction
        with transaction.atomic():
            media = upsert_media_from_add_payload(payload, trusted_detail=detail, observed_updated_at=observed)
        self.assertEqual(names(contributors_payload("igdb", "game", media.metadata)["companies"]), ["Self Publisher", "Publisher Inc", "Port House"])
        self.assertEqual(media.metadata["raw"]["involved_companies"], FIXTURE[3]["raw"]["involved_companies"])
        with patch("apps.media.library_service.fetch_provider_detail", side_effect=ValueError("down")):
            failed, observed = fetch_add_detail(AddLibraryItemIn(provider_key="igdb", provider_id="78", media_type="game", title="Offline", raw=forged))
        with transaction.atomic():
            offline = upsert_media_from_add_payload(AddLibraryItemIn(provider_key="igdb", provider_id="78", media_type="game", title="Offline", raw=forged), trusted_detail=failed, observed_updated_at=observed)
        self.assertEqual(contributors_payload("igdb", "game", offline.metadata)["companies"]["availability"], "not_requested")
        self.assertFalse(offline.facets.filter(kind="studio").exists())
        # The client raw stays unread later too: export does not convert it into facts.
        self.assertEqual(migrate_contributors("igdb", "game", offline.metadata)[1], "current")

    def test_adding_a_stored_work_without_the_contract_converts_its_names(self):
        legacy = MediaItem.objects.create(title="Old", media_type="tv", primary_provider="tmdb", primary_provider_id="300", metadata={"normalized": {"creators": ["Old Creator"], "studios": ["Old Prod"]}})
        from django.db import transaction
        with transaction.atomic():
            media = upsert_media_from_add_payload(AddLibraryItemIn(provider_key="tmdb", provider_id="300", media_type="tv", title="Old"), trusted_detail={}, observed_updated_at=legacy.updated_at)
        public = contributors_payload("tmdb", "tv", media.metadata)
        self.assertEqual((names(public["people"]), names(public["companies"])), (["Old Creator"], ["Old Prod"]))
        self.assertEqual(set(media.facets.filter(kind__in=["creator", "studio"]).values_list("key", flat=True)), {"Old Creator", "Old Prod"})

    def test_backup_restores_versions_without_contributors(self):
        backup = export_user_data(self.user)
        self.assertEqual(backup["media"][0]["metadata"]["catalog"]["contributors"], self.media.metadata["catalog"]["contributors"])
        document = copy.deepcopy(backup)
        document["media"][0]["primary_provider_id"] = "restored"
        document["media"][0]["slug"] = "restored"
        metadata = document["media"][0]["metadata"]
        metadata["catalog"].pop("contributors")
        metadata["contract_versions"].pop("contributors")
        metadata["normalized"] = {"creators": ["Old Creator"]}
        metadata.pop("raw")
        import_user_data(self.other, document, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)
        restored = MediaItem.objects.get(primary_provider_id="restored")
        self.assertEqual(names(contributors_payload("tmdb", "tv", restored.metadata)["people"], "creator"), ["Old Creator"])
        self.assertEqual(set(restored.facets.filter(kind="creator").values_list("key", flat=True)), {"Old Creator"})

    def test_backfill_dry_run_apply_and_repeat_preserve_records(self):
        legacy = MediaItem.objects.create(title="Legacy", media_type="tv", primary_provider="tmdb", primary_provider_id="400", metadata={"raw": FIXTURE[1]["raw"]})
        entry = TrackingEntry.objects.create(user=self.other, media=legacy, progress=3, notes="Keep")
        call_command("backfill_contributors", stdout=io.StringIO())
        legacy.refresh_from_db()
        self.assertNotIn("contributors", legacy.metadata.get("contract_versions", {}))
        out = io.StringIO()
        call_command("backfill_contributors", apply=True, batch=1, stdout=out)
        self.assertIn("converted=1", out.getvalue())
        legacy.refresh_from_db()
        self.assertEqual(set(legacy.facets.filter(kind="studio").values_list("key", flat=True)), {"Prod Co"})
        before = copy.deepcopy(legacy.metadata)
        out = io.StringIO()
        call_command("backfill_contributors", apply=True, stdout=out)
        self.assertIn("converted=0", out.getvalue())
        legacy.refresh_from_db()
        entry.refresh_from_db()
        self.assertEqual(legacy.metadata, before)
        self.assertEqual((entry.progress, entry.notes), (3, "Keep"))
        self.assertFalse(TrackingEvent.objects.exists())


class ContributorsDataMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0040_backfill_publication")
    migrate_to = ("media", "0041_backfill_contributors")

    def test_startup_converts_and_rollback_keeps_changes_made_after_it(self):
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        state = executor.loader.project_state([self.migrate_from]).apps
        OldMediaItem, OldFacet = state.get_model("media", "MediaItem"), state.get_model("media", "MediaFacet")
        before = {"raw": FIXTURE[1]["raw"], "normalized": {"creators": ["Show Creator"], "studios": ["Prod Co"], "title": "Kept"}}
        media = OldMediaItem.objects.create(title="Legacy", slug="legacy-contributors", media_type="tv", primary_provider="tmdb", primary_provider_id="500", metadata=before)
        OldFacet.objects.create(media_id=media.pk, kind="studio", key="Prod Co")
        OldFacet.objects.create(media_id=media.pk, kind="genre", key="Kept genre")
        jikan = OldMediaItem.objects.create(title="Jikan", slug="jikan-contributors", media_type="anime", primary_provider="jikan", primary_provider_id="9", metadata={"normalized": {"studios": ["Old Studio"]}})
        OldFacet.objects.create(media_id=jikan.pk, kind="studio", key="Old Studio")
        jikan_facets = lambda state: set(state.get_model("media", "MediaFacet").objects.filter(media_id=jikan.pk).values_list("kind", "key"))
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_to])
            state = executor.loader.project_state([self.migrate_to]).apps
            NewMediaItem, NewFacet = state.get_model("media", "MediaItem"), state.get_model("media", "MediaFacet")
            migrated = NewMediaItem.objects.get(pk=media.pk)
            self.assertEqual(migrated.metadata["contract_versions"]["contributors"], 1)
            self.assertEqual(migrated.updated_at, media.updated_at)
            facets = set(NewFacet.objects.filter(media_id=media.pk).values_list("kind", "key"))
            # Only contributor facets are rebuilt; other facets stay as they were.
            self.assertEqual(facets, {("creator", "Show Creator"), ("studio", "Prod Co"), ("genre", "Kept genre")})
            self.assertEqual(jikan_facets(state), {("studio", "Old Studio")})

            # A refresh after the backfill: new production company and a changed summary column.
            refreshed = ingest_contributors(migrated.metadata, "tmdb", "tv", {"production_companies": [{"id": 6, "name": "New Prod"}]})
            NewMediaItem.objects.filter(pk=media.pk).update(metadata=refreshed, media_status="Ended")
            NewFacet.objects.filter(media_id=media.pk, kind="studio").update(key="New Prod")

            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_from])
            state = executor.loader.project_state([self.migrate_from]).apps
            restored = state.get_model("media", "MediaItem").objects.get(pk=media.pk)
            self.assertEqual(restored.metadata["normalized"], {"creators": ["Show Creator"], "studios": ["New Prod"], "title": "Kept"})
            self.assertNotIn("contributors", restored.metadata.get("catalog", {}))
            self.assertEqual(restored.media_status, "Ended")
            facets = set(state.get_model("media", "MediaFacet").objects.filter(media_id=media.pk).values_list("kind", "key"))
            self.assertEqual(facets, {("creator", "Show Creator"), ("studio", "New Prod"), ("genre", "Kept genre")})
            self.assertEqual(jikan_facets(state), {("studio", "Old Studio")})
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())

    def test_rollback_drops_new_only_creators_of_media_added_after_the_backfill(self):
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_to])
        state = executor.loader.project_state([self.migrate_to]).apps
        NewMediaItem, NewFacet = state.get_model("media", "MediaItem"), state.get_model("media", "MediaFacet")
        raw = FIXTURE[0]["raw"]
        metadata = ingest_contributors({"raw": raw}, "tmdb", "movie", raw)
        media = NewMediaItem.objects.create(title="Added later", slug="added-later", media_type="movie", primary_provider="tmdb", primary_provider_id="600", metadata=metadata)
        _, facets = derived_values("tmdb", "sample-id", "movie", metadata)
        NewFacet.objects.bulk_create([NewFacet(media_id=media.pk, kind=kind, key=key) for kind, key in facets])
        self.assertIn(("creator", "Novelist"), facets)
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_from])
            state = executor.loader.project_state([self.migrate_from]).apps
            restored = set(state.get_model("media", "MediaFacet").objects.filter(media_id=media.pk).values_list("kind", "key"))
            self.assertEqual({pair for pair in restored if pair[0] in {"creator", "studio"}}, {("creator", "Director One"), ("studio", "Studio Films")})
            self.assertNotIn("contributors", state.get_model("media", "MediaItem").objects.get(pk=media.pk).metadata.get("catalog", {}))
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())
