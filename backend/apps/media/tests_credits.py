"""Credits survive ingestion, concurrent refresh, API projections, backups and backfill."""

import copy
from datetime import datetime, timezone as dt_timezone
import io
import json
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.management import call_command
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import Client as BareClient, SimpleTestCase, TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from ninja.errors import HttpError
from plot.test_client import addition_request, media_seed
from pydantic import ValidationError

from apps.core.data_transfer import export_user_data, import_user_data
from apps.media.catalog_contract import CONTRACT_PATH, serialized_contract
from apps.media.credits import credits_payload, migrate_credits, set_credits
from apps.media.library_service import fetch_add_detail, upsert_media_from_add_payload
from apps.media.metadata import MediaDetailConflict, update_media_from_detail
from apps.media.models import MediaItem, TrackingEntry, TrackingEvent
from apps.media.serializers import item_payload
from apps.providers.credit_types import CatalogOut, StoredCredits
from apps.providers.credits import CreditsParseError, provider_credits
from apps.providers.models import ProviderConfig

FIXTURE = json.loads(Path(__file__).with_name("catalog_credits.fixture.json").read_text())


def tv_raw():
    return {"aggregate_credits": {"cast": [
        {"id": number, "name": f"Actor {number}", "profile_path": None, "roles": [
            {"character": "First role", "credit_id": f"{number}-a", "episode_count": 8},
            {"character": "Second role", "credit_id": f"{number}-b", "episode_count": 0},
        ]} for number in range(1, 15)
    ]}}


class CreditsContractTests(SimpleTestCase):
    def test_public_openapi_snapshot_matches_the_running_api(self):
        self.assertEqual(CONTRACT_PATH.read_text(), serialized_contract())

    def test_fixture_preserves_distinct_entities_multiple_voices_and_request_language(self):
        credits = provider_credits("anilist", "anime", FIXTURE["raw"])
        public = credits_payload("anilist", "anime", set_credits({}, credits))
        self.assertEqual(public, FIXTURE["catalog"]["credits"])
        # Both voices of the first character come with it; the voices tie to listed characters only.
        hero = public["characters"]["items"][0]
        self.assertEqual([credit["performer"]["name"] for credit in hero["performances"]], ["Actor One", "Actor Two"])
        self.assertEqual(hero["performances"][0]["language"], "ja")
        self.assertEqual(public["characters"]["coverage"], "partial")
        self.assertEqual((len(public["characters"]["items"]), public["characters"]["total"]), (2, 2))
        self.assertEqual(public["performers"]["items"], [])
        CatalogOut.model_validate({"credits": public, "contributors": {kind: {"items": [], "sources": {}, "availability": "unavailable"} for kind in ("people", "companies")}})

    def test_groups_keep_each_persons_roles_together_and_never_join_by_name(self):
        from apps.providers.credits import credit_groups
        same = lambda person_id, role: {"performer": {"ref": {"provider": "tmdb", "entity_type": "person", "provider_id": person_id}, "name": "Robin Vale", "native_name": None, "image_url": None, "external_url": None}, "character_ref": None, "character_name": role, "performance_type": "unknown", "language": None, "source_credit_id": role, "episode_count": 8}
        characters, performers = credit_groups({"character_participations": None, "performances": {"items": [same("1", "Pilot"), same("1", "Navigator"), same("2", "Cook")], "coverage": "complete", "language_filter": None}})
        self.assertEqual(characters, [])
        # One person's two roles stay together; a second person of the same name stays apart.
        self.assertEqual([[credit["character_name"] for credit in item["performances"]] for item in performers], [["Pilot", "Navigator"], ["Cook"]])
        stored = provider_credits("anilist", "anime", FIXTURE["raw"])
        characters, performers = credit_groups(stored)
        self.assertEqual(([len(item["performances"]) for item in characters], performers), ([2, 0], []))
        # Without IDs nothing is joined by name: the voices tie to no character and to no one else.
        stored["character_participations"]["items"][0]["character"]["ref"] = None
        for credit in stored["performances"]["items"]:
            credit["character_ref"] = None
            credit["performer"]["ref"] = None
        characters, performers = credit_groups(stored)
        self.assertEqual(([len(item["performances"]) for item in characters], len(performers)), ([0, 0], 2))

    def test_tmdb_all_received_people_and_roles_have_person_ids_and_unknown_performance_type(self):
        value = provider_credits("tmdb", "tv", tv_raw())
        self.assertEqual(len(value["performances"]["items"]), 28)
        self.assertIsNone(value["character_participations"])
        for credit in value["performances"]["items"]:
            self.assertEqual(credit["performer"]["ref"]["entity_type"], "person")
            self.assertIsNone(credit["character_ref"])
            self.assertIsNone(credit["language"])
            self.assertEqual(credit["performance_type"], "unknown")
        self.assertEqual(value["performances"]["items"][1]["episode_count"], 0)

    def test_named_entities_without_ids_are_not_matched_by_name(self):
        raw = copy.deepcopy(FIXTURE["raw"])
        del raw["characters"]["edges"][0]["node"]["id"]
        raw["characters"]["edges"][0]["voiceActors"][0]["id"] = True
        value = provider_credits("anilist", "anime", raw)
        self.assertIsNone(value["character_participations"]["items"][0]["character"]["ref"])
        self.assertIsNone(value["performances"]["items"][0]["character_ref"])
        self.assertIsNone(value["performances"]["items"][0]["performer"]["ref"])
        for bad_id in ("²", "1" * 121):
            raw["characters"]["edges"][0]["node"]["id"] = bad_id
            self.assertIsNone(provider_credits("anilist", "anime", raw)["character_participations"]["items"][0]["character"]["ref"])

    def test_empty_missing_and_invalid_provider_lists_are_distinct(self):
        self.assertEqual(provider_credits("tmdb", "movie", {"credits": {"cast": []}})["performances"]["items"], [])
        self.assertIsNone(provider_credits("tmdb", "movie", {"credits": {}}))
        self.assertIsNone(provider_credits("tmdb", "movie", {}))
        for bad in ({"credits": []}, {"credits": {"cast": [None]}}, {"aggregate_credits": {"cast": [{"name": "Actor", "roles": "bad"}]}}):
            with self.subTest(bad=bad), self.assertRaises(CreditsParseError):
                provider_credits("tmdb", "tv" if "aggregate_credits" in bad else "movie", bad)

    def test_coverage_and_availability_do_not_claim_a_full_unrequested_list(self):
        raw = copy.deepcopy(FIXTURE["raw"])
        raw["characters"]["pageInfo"]["hasNextPage"] = False
        self.assertEqual(provider_credits("anilist", "anime", raw)["character_participations"]["coverage"], "complete")
        del raw["characters"]["pageInfo"]
        self.assertEqual(provider_credits("anilist", "anime", raw)["character_participations"]["coverage"], "unknown")
        self.assertEqual(credits_payload("tmdb", "tv", {})["characters"]["availability"], "unavailable")
        self.assertEqual(credits_payload("anilist", "anime", {})["performers"]["availability"], "not_requested")
        self.assertEqual(credits_payload("igdb", "game", {})["performers"]["availability"], "unavailable")

    def test_invalid_entity_kind_and_unsafe_external_link_are_rejected(self):
        value = provider_credits("anilist", "anime", FIXTURE["raw"])
        value["performances"]["items"][0]["performer"]["ref"]["entity_type"] = "character"
        with self.assertRaises(ValidationError):
            StoredCredits.model_validate(value)
        value = provider_credits("anilist", "anime", FIXTURE["raw"])
        value["performances"]["items"][0]["performer"]["external_url"] = "javascript:alert(1)"
        with self.assertRaises(ValidationError):
            StoredCredits.model_validate(value)


class CreditsPersistenceTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="credits-owner")
        self.other = get_user_model().objects.create_user(username="credits-other")
        self.client.force_login(self.user)
        for provider, media_types in (("anilist", ["anime", "manga"]), ("tmdb", ["movie", "tv"])):
            ProviderConfig.objects.update_or_create(provider_key=provider, defaults={"display_name": provider, "media_types": media_types, "capabilities": ["details", "search"], "enabled": True})
        self.media = MediaItem.objects.create(title="Credits series", primary_provider="tmdb", primary_provider_id="100", media_type="tv", metadata=set_credits({"raw": tv_raw(), "detail_refreshed_at": timezone.now().isoformat()}, provider_credits("tmdb", "tv", tv_raw())))
        self.entry = TrackingEntry.objects.create(user=self.user, media=self.media, total=12)

    def refresh(self, detail):
        update_media_from_detail(self.media, detail)
        self.media.refresh_from_db()
        return credits_payload("tmdb", "tv", self.media.metadata)["performers"]

    def test_missing_or_invalid_refresh_preserves_both_facts_and_last_good_raw(self):
        before = copy.deepcopy(self.media.metadata)
        for detail in ({"name": "New title"}, {"aggregate_credits": {}}, {"aggregate_credits": {"cast": "bad"}}, {"aggregate_credits": {"cast": [{"name": "Valid", "roles": []}, None]}}):
            with self.subTest(detail=detail):
                self.refresh(detail)
                self.assertEqual(self.media.metadata["catalog"]["credits"], before["catalog"]["credits"])
                self.assertEqual(self.media.metadata["raw"]["aggregate_credits"], before["raw"]["aggregate_credits"])
        self.assertFalse(TrackingEvent.objects.exists())

    def test_successful_empty_refresh_clears_stored_and_public_lists(self):
        result = self.refresh({"aggregate_credits": {"cast": []}})
        self.assertEqual(result["availability"], "available")
        self.assertEqual(result["coverage"], "complete")
        self.assertEqual(result["items"], [])
        self.assertEqual(item_payload(self.entry)["catalog"]["credits"]["performers"]["items"], [])

    def test_refresh_replaces_partial_anilist_lists_as_a_pair(self):
        media = MediaItem.objects.create(title="Anime", primary_provider="anilist", primary_provider_id="200", media_type="anime", metadata=set_credits({"raw": FIXTURE["raw"]}, provider_credits("anilist", "anime", FIXTURE["raw"])))
        old = copy.deepcopy(media.metadata["catalog"])
        for actors in ([None], None):
            bad = copy.deepcopy(FIXTURE["raw"])
            if actors is None:
                del bad["characters"]["edges"][0]["voiceActors"]
            else:
                bad["characters"]["edges"][0]["voiceActors"] = actors
            update_media_from_detail(media, bad)
            media.refresh_from_db()
            self.assertEqual(media.metadata["catalog"]["credits"], old["credits"])
            self.assertEqual(media.metadata["raw"]["characters"], FIXTURE["raw"]["characters"])
        update_media_from_detail(media, {"characters": {"edges": [], "pageInfo": {"hasNextPage": False}}})
        media.refresh_from_db()
        self.assertEqual(media.metadata["catalog"]["credits"]["performances"]["items"], [])
        self.assertEqual(media.metadata["catalog"]["credits"]["character_participations"]["items"], [])

    def test_late_detail_response_cannot_overwrite_newer_credits(self):
        stale = MediaItem.objects.get(pk=self.media.pk)
        self.refresh({"aggregate_credits": {"cast": []}})
        with self.assertRaises(MediaDetailConflict):
            update_media_from_detail(stale, tv_raw())
        self.media.refresh_from_db()
        self.assertEqual(self.media.metadata["catalog"]["credits"]["performances"]["items"], [])

    def test_serialization_reads_stored_contract_without_reinterpreting_raw(self):
        with patch("apps.providers.credits.provider_credits", side_effect=AssertionError("No raw parser on reads")):
            payload = item_payload(self.entry)
        self.assertNotIn("characters", payload)
        self.assertEqual(payload["catalog"]["credits"]["performers"]["total"], 14)

    def test_the_work_carries_the_first_performers_and_a_record_change_does_not_send_them_again(self):
        with patch("apps.media.artwork_service.ensure_entry_artwork_point_color", return_value=None):
            detail = self.client.get(f"/api/media/items/{self.media.pk}")
        self.assertEqual(detail.status_code, 200, detail.content)
        # 28 roles of 14 people: the first 12 people with all their roles, and how many there are.
        performers = detail.json()["catalog"]["credits"]["performers"]
        self.assertEqual((len(performers["items"]), performers["total"], performers["coverage"]), (12, 14, "complete"))
        self.assertEqual(sum(len(item["performances"]) for item in performers["items"]), 24)
        changed = self.client.patch(f"/api/media/trackings/{self.entry.pk}", data=json.dumps({"score": 7}), content_type="application/json")
        self.assertEqual(changed.status_code, 200, changed.content)
        self.assertNotIn("catalog", json.dumps(changed.json()))

    def test_old_open_tab_gets_refresh_notice_before_any_write_or_fetch(self):
        bare = BareClient()
        bare.force_login(self.user)
        with patch("apps.providers.search.fetch_provider_detail") as fetch:
            for version in ("", "old"):
                for method, path in (("get", f"/api/media/items/{self.media.pk}"), ("patch", f"/api/media/trackings/{self.entry.pk}")):
                    options = {"HTTP_X_PLOT_CATALOG_CONTRACT": version}
                    if method == "patch":
                        options.update(data=json.dumps({"score": 10}), content_type="application/json")
                    response = getattr(bare, method)(path, **options)
                    self.assertEqual(response.status_code, 409)
                    self.assertEqual(response.json()["code"], "contract_mismatch")
            fetch.assert_not_called()
        self.entry.refresh_from_db()
        self.assertIsNone(self.entry.score)
        self.assertEqual(bare.get("/api/auth/me").status_code, 200)

    def test_old_tab_request_missing_new_fields_gets_refresh_notice_instead_of_validation_error(self):
        bare = BareClient()
        old_query = {"provider_key": "tmdb", "media_id": "100", "media_type": "tv", "character_name": "Role", "entity_id": "1"}
        self.assertEqual(bare.get("/api/media/characters/detail", old_query).status_code, 401)
        bare.force_login(self.user)
        response = bare.get("/api/media/characters/detail", old_query)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "contract_mismatch")

    def test_cross_origin_clients_may_send_the_contract_header(self):
        response = BareClient().options("/api/media/items/1", HTTP_ORIGIN="http://localhost:5173", HTTP_ACCESS_CONTROL_REQUEST_METHOD="GET", HTTP_ACCESS_CONTROL_REQUEST_HEADERS="x-plot-catalog-contract")
        self.assertIn("x-plot-catalog-contract", response.headers["Access-Control-Allow-Headers"])

    def test_character_detail_rejects_unsupported_entity_kind_or_id_without_a_name_lookup(self):
        with patch("apps.providers.characters.fetch_character_detail") as fetch:
            for kind, identifier in (("character", "20"), ("person", ""), ("person", "²"), ("person", "1" * 121)):
                response = self.client.get("/api/media/characters/detail", {"provider_key": "tmdb", "entity_type": kind, "entity_id": identifier})
                self.assertEqual(response.status_code, 400)
            fetch.assert_not_called()

    def test_normal_add_uses_server_facts(self):
        payload = {"provider_key": "anilist", "provider_id": "300", "media_type": "anime", "title": "Added anime"}
        with patch("apps.media.library_service.fetch_provider_detail", return_value=FIXTURE["raw"]) as fetch:
            response = self.client.post("/api/media/library", data=json.dumps(addition_request(payload)), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        fetch.assert_called_once_with("anilist", "300", "anime")
        self.assertEqual(response.json()["item"]["catalog"]["credits"], FIXTURE["catalog"]["credits"])
        media = MediaItem.objects.get(pk=response.json()["media_id"])
        self.assertEqual(media.metadata["raw"]["characters"], FIXTURE["raw"]["characters"])

    def test_add_with_failed_detail_is_allowed_and_has_no_credits(self):
        with patch("apps.media.library_service.fetch_provider_detail", side_effect=ValueError("provider failure")):
            response = self.client.post("/api/media/library", data=json.dumps(addition_request({"provider_key": "anilist", "provider_id": "301", "media_type": "anime", "title": "Offline anime"})), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["item"]["catalog"]["credits"]["performers"]["availability"], "not_requested")
        self.assertEqual(response.json()["item"]["catalog"]["credits"]["performers"]["items"], [])

    def test_add_fetches_again_when_only_the_failed_fetch_placeholder_is_stored(self):
        MediaItem.objects.create(title="Placeholder", media_type="anime", primary_provider="anilist", primary_provider_id="302", metadata=set_credits({}, None))
        self.refresh({"original_name": "Credits series"})
        with patch("apps.media.library_service.fetch_provider_detail", return_value=FIXTURE["raw"]) as fetch:
            detail, _ = fetch_add_detail(media_seed(provider_key="anilist", provider_id="302", media_type="anime", title="Placeholder"))
            fetch_add_detail(media_seed(provider_key="tmdb", provider_id="100", media_type="tv", title="Stored"))
        fetch.assert_called_once_with("anilist", "302", "anime")
        self.assertEqual(detail, FIXTURE["raw"])

    def test_adding_a_record_after_concurrent_refresh_preserves_newer_facts(self):
        observed = self.media.updated_at
        self.refresh({"aggregate_credits": {"cast": []}})
        from django.db import transaction
        with transaction.atomic():
            media = upsert_media_from_add_payload(media_seed(provider_key="tmdb", provider_id="100", media_type="tv", title="Old client title"), trusted_detail=tv_raw(), observed_updated_at=observed)
        self.assertEqual(media.metadata["catalog"]["credits"]["performances"]["items"], [])

    def test_backup_v1_and_v2_restore_new_media_without_enabled_provider_and_keep_existing_shared_facts(self):
        backup = export_user_data(self.user)
        self.assertEqual(backup["version"], 2)
        for version in (1, 2):
            with self.subTest(version=version):
                document = copy.deepcopy(backup)
                document["version"] = version
                document["media"][0]["primary_provider_id"] = f"new-{version}"
                document["media"][0]["slug"] = f"restore-{version}"
                if version == 1:
                    document["media"][0]["metadata"].pop("catalog")
                    document["media"][0]["metadata"].pop("contract_versions")
                ProviderConfig.objects.filter(provider_key="tmdb").update(enabled=False)
                with patch("apps.providers.search.fetch_provider_detail", side_effect=AssertionError("Restore does not fetch")):
                    import_user_data(self.other, document, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)
                restored = MediaItem.objects.get(primary_provider_id=f"new-{version}")
                self.assertEqual(restored.metadata["catalog"]["credits"], self.media.metadata["catalog"]["credits"])
        altered = copy.deepcopy(backup)
        altered["media"][0]["metadata"]["catalog"]["credits"]["performances"]["items"] = []
        import_user_data(self.other, altered, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)
        self.media.refresh_from_db()
        self.assertEqual(len(self.media.metadata["catalog"]["credits"]["performances"]["items"]), 28)

    def test_backup_unknown_top_level_or_domain_versions_and_bad_contract_roll_back(self):
        before = (MediaItem.objects.count(), TrackingEntry.objects.count())
        for change in ("top", "domain", "unknown", "bad", "bad-catalog"):
            document = export_user_data(self.user)
            if change == "top": document["version"] = 3
            elif change == "domain": document["media"][0]["metadata"]["contract_versions"]["credits"] = 2
            elif change == "unknown": document["media"][0]["metadata"]["contract_versions"]["unknown"] = 1
            elif change == "bad-catalog":
                document["media"][0]["metadata"].pop("contract_versions")
                document["media"][0]["metadata"]["catalog"] = []
            else: document["media"][0]["metadata"]["catalog"]["credits"]["performances"]["items"][0]["performer"]["ref"]["entity_type"] = "character"
            with self.subTest(change=change), self.assertRaises(HttpError):
                import_user_data(self.other, document, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)
            self.assertEqual((MediaItem.objects.count(), TrackingEntry.objects.count()), before)

    def test_backfill_dry_run_apply_and_resume_preserve_records_and_do_not_generate_events(self):
        legacy = MediaItem.objects.create(title="Legacy", media_type="tv", primary_provider="tmdb", primary_provider_id="400")
        # Saving converts stored metadata, so the old form is written past save() as a row from before.
        MediaItem._base_manager.filter(pk=legacy.pk).update(metadata={"raw": tv_raw()})
        legacy.refresh_from_db()
        legacy_entry = TrackingEntry.objects.create(user=self.other, media=legacy, progress=3, total=12, repeats=7, playthrough=2, notes="Keep")
        old_stamp = legacy.updated_at
        out = io.StringIO()
        call_command("backfill_credits", stdout=out)
        legacy.refresh_from_db()
        self.assertEqual(legacy.updated_at, old_stamp)
        self.assertNotIn("catalog", legacy.metadata)
        call_command("backfill_credits", apply=True, batch=1, stdout=io.StringIO())
        legacy.refresh_from_db()
        stamp = legacy.updated_at
        self.assertEqual(len(legacy.metadata["catalog"]["credits"]["performances"]["items"]), 28)
        call_command("backfill_credits", apply=True, stdout=io.StringIO())
        legacy.refresh_from_db()
        legacy_entry.refresh_from_db()
        self.assertEqual(legacy.updated_at, stamp)
        self.assertEqual((legacy_entry.progress, legacy_entry.repeats, legacy_entry.playthrough, legacy_entry.notes), (3, 7, 2, "Keep"))
        self.assertFalse(TrackingEvent.objects.exists())

    def test_legacy_empty_default_list_stays_not_requested(self):
        for provider, media_type, keys in (("anilist", "anime", ("characters", "performers")), ("tmdb", "tv", ("performers",))):
            migrated, status = migrate_credits(provider, media_type, {"normalized": {"characters": []}})
            self.assertEqual(status, "preserved")
            public = credits_payload(provider, media_type, migrated)
            for key in keys:
                self.assertEqual(public[key]["availability"], "not_requested")

    def test_legacy_without_raw_is_preserved_with_unknown_coverage_and_not_used_on_normal_reads(self):
        metadata = {"normalized": {"characters": [{"provider_id": "50", "name": "Role", "role": "CAST", "voice_actor_name": "Actor", "image_url": ""}]}}
        migrated, status = migrate_credits("tmdb", "tv", metadata)
        self.assertEqual(status, "preserved")
        self.assertEqual(migrated["catalog"]["credits"]["performances"]["coverage"], "unknown")
        self.assertEqual(migrated["catalog"]["credits"]["performances"]["items"][0]["performer"]["ref"]["entity_type"], "person")
        self.assertEqual(migrated["legacy"]["credits"], metadata["normalized"]["characters"])
        self.assertEqual(migrate_credits("tmdb", "tv", migrated)[0], migrated)
        self.assertEqual(credits_payload("tmdb", "tv", metadata)["performers"]["availability"], "not_requested")



def harbor_cast(count):
    """A long-running series with one role per person, the leads first."""
    return {"aggregate_credits": {"cast": [
        {"id": number, "name": f"Harbor Actor {number}", "profile_path": None, "roles": [
            {"character": "Dock Captain" if number == 37 else f"Sailor {number}", "credit_id": f"harbor-{number}", "episode_count": 100 - number},
        ]} for number in range(1, count + 1)
    ]}}


def orbit_characters(first, count, has_next):
    """One AniList page of a space crew, each with a voice."""
    return {"pageInfo": {"hasNextPage": has_next}, "edges": [
        {"role": "MAIN" if number < 3 else "SUPPORTING",
         "node": {"id": number, "name": {"full": f"Crew {number}"}, "siteUrl": f"https://anilist.co/character/{number}"},
         "voiceActors": [{"id": 1000 + number, "name": {"full": f"Voice {number}"}, "languageV2": "Japanese"}]}
        for number in range(first, first + count)
    ]}


class CreditPageTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="credits-reader")
        self.client.force_login(self.user)
        for provider, media_types in (("anilist", ["anime", "manga"]), ("tmdb", ["movie", "tv"])):
            ProviderConfig.objects.update_or_create(provider_key=provider, defaults={"display_name": provider, "media_types": media_types, "capabilities": ["details", "search"], "enabled": True})

    def library_work(self, provider, provider_id, media_type, raw):
        media = MediaItem.objects.create(title=f"Work {provider_id}", primary_provider=provider, primary_provider_id=provider_id, media_type=media_type, metadata=set_credits({"raw": raw}, provider_credits(provider, media_type, raw)))
        TrackingEntry.objects.create(user=self.user, media=media)
        return media

    def page(self, url, **params):
        response = self.client.get(url, params)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def test_stored_performers_are_read_fifty_at_a_time_and_searched_in_full(self):
        media = self.library_work("tmdb", "700", "tv", harbor_cast(60))
        detail = self.client.get(f"/api/media/items/{media.pk}").json()["catalog"]["credits"]["performers"]
        self.assertEqual((len(detail["items"]), detail["total"]), (12, 60))
        url = f"/api/media/items/{media.pk}/credits/performers"
        first = self.page(url)
        self.assertEqual(len(first["items"]), 50)
        self.assertEqual(first["items"][0]["performer"]["name"], "Harbor Actor 1")
        rest = self.page(url, cursor=first["next"])
        self.assertEqual(([item["performer"]["name"] for item in rest["items"]][0], len(rest["items"]), rest["next"]), ("Harbor Actor 51", 10, None))
        # A search covers every stored person, not only the first page, and matches the role too.
        found = self.page(url, query="dock captain")
        self.assertEqual(([item["performer"]["name"] for item in found["items"]], found["next"]), (["Harbor Actor 37"], None))
        # A cursor is the server's own: a made-up position, or one carried to another search, is refused.
        for cursor in ("o50", "x1", "p2", first["next"] + "x"):
            with self.subTest(cursor=cursor):
                self.assertEqual(self.client.get(url, {"cursor": cursor}).status_code, 400)
        self.assertEqual(self.client.get(url, {"cursor": first["next"], "query": "Harbor"}).status_code, 400)
        # A refresh that changes the cast between two pages makes the list start again rather than skip
        # or repeat someone.
        media.metadata = set_credits(media.metadata, provider_credits("tmdb", "tv", {"aggregate_credits": {"cast": [
            {"id": 999, "name": "Harbor Newcomer", "profile_path": None, "roles": [{"character": "Pilot", "credit_id": "new", "episode_count": 120}]},
            *harbor_cast(60)["aggregate_credits"]["cast"],
        ]}}))
        media.save(update_fields=["metadata"])
        self.assertEqual(self.client.get(url, {"cursor": first["next"]}).status_code, 400)
        again = self.page(url)
        self.assertEqual(again["items"][0]["performer"]["name"], "Harbor Newcomer")
        self.assertEqual(self.page(url, cursor=again["next"])["items"][0]["performer"]["name"], "Harbor Actor 50")

    def test_a_cursor_goes_on_only_in_the_list_it_was_given_for(self):
        from apps.media.credit_pages import CreditPageError, credit_page
        stored = provider_credits("tmdb", "tv", harbor_cast(60))
        read = lambda credits, **options: credit_page("tmdb", "701", "tv", credits, "performers", before_fetch=lambda: None, **options)
        cursor = read(stored)["next"]
        self.assertEqual(read(stored, cursor=cursor)["items"][0]["performer"]["name"], "Harbor Actor 51")
        reordered = copy.deepcopy(stored)
        reordered["performances"]["items"].reverse()
        for credits, options in ((reordered, {}), (stored, {"query": "Harbor"})):
            with self.subTest(options=options), self.assertRaises(CreditPageError):
                read(credits, cursor=cursor, **options)
        # A refresh that changes who a search finds, without changing anyone's place, also starts it again.
        found = read(stored, query="Harbor Actor")
        renamed = copy.deepcopy(stored)
        renamed["performances"]["items"][0]["performer"]["name"] = "Bay Actor 1"
        with self.assertRaises(CreditPageError):
            read(renamed, cursor=found["next"], query="Harbor Actor")
        self.assertEqual(read(stored, cursor=found["next"], query="Harbor Actor")["items"][0]["performer"]["name"], "Harbor Actor 51")
        with self.assertRaises(CreditPageError):
            credit_page("tmdb", "701", "tv", stored, "characters", cursor=cursor, before_fetch=lambda: None)
        with self.assertRaises(CreditPageError):
            credit_page("tmdb", "702", "tv", stored, "performers", cursor=cursor, before_fetch=lambda: None)

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_anilist_pages_are_read_only_at_the_known_end_and_shared(self, fetch):
        cache.clear()
        media = self.library_work("anilist", "800", "anime", {"characters": orbit_characters(1, 25, True)})
        url = f"/api/media/items/{media.pk}/credits/characters"
        fetch.side_effect = lambda provider, provider_id, media_type, page: {2: orbit_characters(26, 25, True), 3: orbit_characters(51, 10, False)}[page]
        first = self.page(url)
        self.assertEqual(len(first["items"]), 25)
        fetch.assert_not_called()
        second = self.page(url, cursor=first["next"])
        self.assertEqual((len(second["items"]), second["items"][0]["character"]["name"]), (25, "Crew 26"))
        self.assertEqual(second["items"][0]["performances"][0]["performer"]["name"], "Voice 26")
        rest = self.page(url, cursor=second["next"])
        self.assertEqual((len(rest["items"]), rest["next"]), (10, None))
        other = get_user_model().objects.create_user(username="other-credit-reader")
        TrackingEntry.objects.create(user=other, media=media)
        self.client.force_login(other)
        cached = self.page(url)
        self.assertEqual(len(cached["items"]), 50)
        self.assertEqual(len(self.page(url, cursor=cached["next"])["items"]), 10)
        found = self.page(url, query="Crew 53")
        self.assertEqual([item["character"]["name"] for item in found["items"]], ["Crew 53"])
        self.assertEqual([call.args[3] for call in fetch.call_args_list], [2, 3])

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_old_first_page_and_duplicate_only_page_each_read_at_most_once(self, fetch):
        cache.clear()
        media = self.library_work("anilist", "801", "anime", {"characters": orbit_characters(1, 6, True)})
        url = f"/api/media/items/{media.pk}/credits/characters"
        fetch.side_effect = lambda provider, provider_id, media_type, page: {
            1: orbit_characters(1, 25, True), 2: orbit_characters(1, 25, True), 3: orbit_characters(26, 5, False),
        }[page]
        first = self.page(url)
        second = self.page(url, cursor=first["next"])
        self.assertEqual((len(second["items"]), fetch.call_count), (19, 1))
        duplicates = self.page(url, cursor=second["next"])
        self.assertEqual((duplicates["items"], fetch.call_count), ([], 2))
        self.assertNotEqual(duplicates["next"], second["next"])
        replay = self.page(url, cursor=second["next"])
        self.assertEqual(replay, duplicates)
        self.assertEqual(fetch.call_count, 2)
        last = self.page(url, cursor=duplicates["next"])
        self.assertEqual((len(last["items"]), last["next"], fetch.call_count), (5, None, 3))
        names = [item["character"]["name"] for page in (first, second, last) for item in page["items"]]
        self.assertEqual(names, [f"Crew {i}" for i in range(1, 31)])

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_characters_without_an_id_are_never_joined_by_name(self, fetch):
        cache.clear()
        nameless = lambda: {"role": "BACKGROUND", "node": {"name": {"full": "Harbor Guard"}}, "voiceActors": []}
        first_page = orbit_characters(1, 24, True)
        first_page["edges"].append(nameless())
        media = self.library_work("anilist", "808", "anime", {"characters": first_page})
        url = f"/api/media/items/{media.pk}/credits/characters"
        # The next page repeats Crew 24 by its ID and has another, different guard of the same name.
        fetch.return_value = {"pageInfo": {"hasNextPage": False}, "edges": orbit_characters(24, 2, False)["edges"] + [nameless()]}
        first = self.page(url)
        second = self.page(url, cursor=first["next"])
        self.assertEqual([item["character"]["name"] for item in second["items"]], ["Crew 25", "Harbor Guard"])
        names = [item["character"]["name"] for page in (first, second) for item in page["items"]]
        self.assertEqual((names.count("Harbor Guard"), names.count("Crew 24")), (2, 1))

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_invalid_foreign_and_expired_cursors_never_fetch(self, fetch):
        cache.clear()
        media = self.library_work("anilist", "806", "anime", {"characters": orbit_characters(1, 25, True)})
        other = self.library_work("anilist", "807", "anime", {"characters": orbit_characters(1, 25, True)})
        url = f"/api/media/items/{media.pk}/credits/characters"
        cursor = self.page(url)["next"]
        for invalid in ("o1000", "o25", "p2", "o-1", "x", "o" + "9" * 5000, cursor + "x"):
            with self.subTest(cursor=invalid[:20]):
                self.assertEqual(self.client.get(url, {"cursor": invalid}).status_code, 400)
        self.assertEqual(self.client.get(f"/api/media/items/{other.pk}/credits/characters", {"cursor": cursor}).status_code, 400)
        self.assertEqual(self.client.get(url, {"cursor": cursor, "query": "Crew"}).status_code, 400)
        cache.clear()
        self.assertEqual(self.client.get(url, {"cursor": cursor}).status_code, 400)
        restarted = self.page(url)
        self.assertNotEqual(restarted["next"], cursor)
        fetch.assert_not_called()

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_a_refreshed_first_page_invalidates_the_cursor_and_tail(self, fetch):
        cache.clear()
        media = self.library_work("anilist", "808", "anime", {"characters": orbit_characters(1, 25, True)})
        url = f"/api/media/items/{media.pk}/credits/characters"
        old_cursor = self.page(url)["next"]
        fetch.return_value = orbit_characters(26, 25, False)
        self.page(url, cursor=old_cursor)
        changed = orbit_characters(1, 26, True)
        del changed["edges"][24]
        media.metadata = set_credits(media.metadata, provider_credits("anilist", "anime", {"characters": changed}))
        media.save(update_fields=["metadata"])
        self.assertEqual(self.client.get(url, {"cursor": old_cursor}).status_code, 400)
        fetch.return_value = {"pageInfo": {"hasNextPage": False}, "edges": orbit_characters(25, 1, False)["edges"] + orbit_characters(27, 24, False)["edges"]}
        first = self.page(url)
        rest = self.page(url, cursor=first["next"])
        names = [item["character"]["name"] for item in first["items"] + rest["items"]]
        self.assertEqual(fetch.call_count, 2)
        self.assertEqual((len(names), len(set(names)), "Crew 25" in names, names.count("Crew 26")), (50, 50, True, 1))
        # A voice/name refresh also invalidates old continuations, even with unchanged character IDs.
        changed["edges"][0]["voiceActors"][0]["name"]["full"] = "Updated Voice"
        media.metadata = set_credits(media.metadata, provider_credits("anilist", "anime", {"characters": changed}))
        media.save(update_fields=["metadata"])
        self.assertEqual(self.client.get(url, {"cursor": first["next"]}).status_code, 400)

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_disabled_provider_and_bad_responses_do_not_complete_the_list(self, fetch):
        cache.clear()
        media = self.library_work("anilist", "809", "anime", {"characters": orbit_characters(1, 25, True)})
        url = f"/api/media/items/{media.pk}/credits/characters"
        cursor = self.page(url)["next"]
        for config in ({"enabled": False}, {"enabled": True, "capabilities": ["search"]}):
            ProviderConfig.objects.filter(provider_key="anilist").update(**config)
            self.assertEqual(self.client.get(url, {"cursor": cursor}).status_code, 503)
        fetch.assert_not_called()
        ProviderConfig.objects.filter(provider_key="anilist").update(enabled=True, capabilities=["details", "search"])
        for raw in ({}, {"edges": []}, {"edges": [], "pageInfo": {"hasNextPage": "false"}}):
            fetch.return_value = raw
            self.assertEqual(self.client.get(url, {"cursor": cursor}).status_code, 503)
        fetch.return_value = orbit_characters(26, 1, False)
        recovered = self.page(url, cursor=cursor)
        self.assertEqual((len(recovered["items"]), recovered["next"]), (1, None))

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_empty_final_page_is_cached_but_transport_failure_is_retryable(self, fetch):
        import httpx
        cache.clear()
        media = self.library_work("anilist", "810", "anime", {"characters": orbit_characters(1, 25, True)})
        url = f"/api/media/items/{media.pk}/credits/characters"
        cursor = self.page(url)["next"]
        fetch.side_effect = httpx.ReadTimeout("upstream timeout")
        self.assertEqual(self.client.get(url, {"cursor": cursor}).status_code, 502)
        fetch.side_effect = None
        fetch.return_value = orbit_characters(26, 0, False)
        self.assertEqual(self.page(url, cursor=cursor), {"items": [], "next": None})
        self.assertIsNone(self.page(url)["next"])
        self.assertEqual(fetch.call_count, 2)

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_cache_outage_does_not_fetch_and_failed_write_does_not_issue_cursor(self, fetch):
        from apps.media.credit_pages import credit_page
        from apps.media.credits import stored_credits
        from apps.providers.types import ProviderUnavailableError
        cache.clear()
        media = self.library_work("anilist", "811", "anime", {"characters": orbit_characters(1, 25, True)})
        def page(cursor=""):
            return credit_page("anilist", "811", "anime", stored_credits(media.metadata), "characters", cursor=cursor, before_fetch=lambda: None)
        cursor = page()["next"]
        with patch("apps.media.credit_pages.cache.get", side_effect=ConnectionError):
            with self.assertRaises(ProviderUnavailableError):
                page(cursor)
        fetch.assert_not_called()
        fetch.return_value = orbit_characters(26, 1, False)
        with patch("apps.media.credit_pages.cache.set", side_effect=ConnectionError):
            with self.assertRaises(ProviderUnavailableError):
                page(cursor)
        self.assertEqual(len(page(cursor)["items"]), 1)

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_search_is_paginated_without_upstream_calls(self, fetch):
        cache.clear()
        media = self.library_work("anilist", "812", "anime", {"characters": orbit_characters(1, 25, True)})
        url = f"/api/media/items/{media.pk}/credits/characters"
        partial = self.page(url, query="Crew")
        self.assertEqual((len(partial["items"]), partial["next"]), (25, None))
        fetch.assert_not_called()
        fetch.side_effect = [orbit_characters(26, 25, True), orbit_characters(51, 25, True)]
        first = self.page(url)
        second = self.page(url, cursor=first["next"])
        self.page(url, cursor=second["next"])
        result = self.page(url, query="Crew")
        self.assertEqual(len(result["items"]), 50)
        rest = self.page(url, query="Crew", cursor=result["next"])
        self.assertEqual((len(rest["items"]), rest["next"], fetch.call_count), (25, None, 2))

    @patch("apps.providers.search.fetch_anilist_characters")
    @patch("apps.providers.search.fetch_anilist_detail")
    def test_catalog_lists_go_on_from_the_cached_details(self, detail, fetch):
        cache.clear()
        detail.return_value = {"characters": orbit_characters(1, 25, True)}
        fetch.return_value = orbit_characters(26, 3, False)
        params = {"provider_key": "anilist", "provider_id": "900", "media_type": "anime"}
        first = self.page("/api/media/catalog/credits/characters", **params)
        self.assertEqual((len(first["items"]), detail.call_count, fetch.call_count), (25, 1, 0))
        rest = self.page("/api/media/catalog/credits/characters", cursor=first["next"], **params)
        self.assertEqual((len(rest["items"]), rest["next"], detail.call_count, fetch.call_count), (3, None, 1, 1))
        self.assertEqual(self.page("/api/media/catalog/credits/performers", **params), {"items": [], "next": None})

    @override_settings(PLOT_SEARCH_REQUESTS_PER_MINUTE=1)
    @patch("apps.providers.search.fetch_anilist_characters")
    def test_only_upstream_reads_share_the_search_limit(self, fetch):
        # The limiter counts per minute; the test stays inside one so the count cannot reset midway.
        with patch("apps.media.rate_limits.timezone.now", return_value=datetime(2026, 1, 1, 0, 0, 30, tzinfo=dt_timezone.utc)):
            cache.clear()
            works = [self.library_work("anilist", str(i), "anime", {"characters": orbit_characters(1, 25, True)}) for i in (813, 814)]
            urls = [f"/api/media/items/{media.pk}/credits/characters" for media in works]
            cursors = [self.page(url)["next"] for url in urls]
            fetch.return_value = orbit_characters(26, 25, True)
            self.page(urls[0], cursor=cursors[0])
            self.assertEqual(self.client.get(urls[1], {"cursor": cursors[1]}).status_code, 429)
            self.assertEqual(fetch.call_count, 1)
            self.assertEqual(len(self.page(urls[0])["items"]), 50)

    @override_settings(PLOT_SEARCH_REQUESTS_PER_MINUTE=1)
    @patch("apps.providers.search.fetch_anilist_detail")
    def test_cold_catalog_details_also_use_the_search_limit(self, detail):
        # The limiter counts per minute; the test stays inside one so the count cannot reset midway.
        with patch("apps.media.rate_limits.timezone.now", return_value=datetime(2026, 1, 1, 0, 0, 30, tzinfo=dt_timezone.utc)):
            cache.clear()
            detail.return_value = {"characters": orbit_characters(1, 25, True)}
            params = {"provider_key": "anilist", "provider_id": "901", "media_type": "anime"}
            self.page("/api/media/catalog/credits/characters", **params)
            self.page("/api/media/catalog/credits/characters", **params)
            params["provider_id"] = "902"
            self.assertEqual(self.client.get("/api/media/catalog/credits/characters", params).status_code, 429)
            self.assertEqual(detail.call_count, 1)

    def test_a_work_outside_the_users_library_has_no_list(self):
        media = self.library_work("tmdb", "701", "tv", harbor_cast(3))
        TrackingEntry.objects.filter(media=media).delete()
        self.assertEqual(self.client.get(f"/api/media/items/{media.pk}/credits/performers").status_code, 404)

class CreditPageConcurrencyTests(TransactionTestCase):
    def test_concurrent_read_does_not_duplicate_fetch_and_lock_is_released(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Event

        from django.db import close_old_connections

        from apps.media.credit_pages import credit_page
        from apps.providers.types import ProviderUnavailableError

        cache.clear()
        ProviderConfig.objects.update_or_create(provider_key="anilist", defaults={
            "display_name": "AniList", "enabled": True, "media_types": ["anime"], "capabilities": ["details"],
        })
        stored = provider_credits("anilist", "anime", {"characters": orbit_characters(1, 25, True)})
        def page(cursor=""):
            return credit_page("anilist", "880", "anime", stored, "characters", cursor=cursor, before_fetch=lambda: None)
        cursor = page()["next"]
        started, release = Event(), Event()
        def fetch(*args):
            started.set()
            if not release.wait(5):
                raise AssertionError("Concurrent test did not release the upstream call")
            return orbit_characters(26, 1, False)
        def read():
            close_old_connections()
            try:
                return page(cursor)
            finally:
                close_old_connections()
        with patch("apps.providers.search.fetch_anilist_characters", side_effect=fetch) as upstream:
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending = pool.submit(read)
                try:
                    self.assertTrue(started.wait(5))
                    with self.assertRaises(ProviderUnavailableError):
                        page(cursor)
                    self.assertEqual(upstream.call_count, 1)
                    self.assertEqual(len(page()["items"]), 25)
                finally:
                    release.set()
                self.assertEqual(len(pending.result(timeout=5)["items"]), 1)
            self.assertEqual(page(cursor), {"items": page()["items"][25:], "next": None})
            self.assertEqual(upstream.call_count, 1)


class CreditsMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0037_release_event_date_matches_precision")
    migrate_to = ("media", "0038_backfill_credits")

    def test_backend_startup_converts_existing_media_without_touching_timestamps(self):
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        OldMediaItem = executor.loader.project_state([self.migrate_from]).apps.get_model("media", "MediaItem")
        media = OldMediaItem.objects.create(title="Legacy", slug="legacy", media_type="tv", primary_provider="tmdb", primary_provider_id="400", metadata={"raw": tv_raw()})
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_to])
            migrated = executor.loader.project_state([self.migrate_to]).apps.get_model("media", "MediaItem").objects.get(pk=media.pk)
            self.assertEqual(len(migrated.metadata["catalog"]["credits"]["performances"]["items"]), 28)
            self.assertEqual(migrated.updated_at, media.updated_at)
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())

    def test_anilist_credits_without_ids_are_queued_for_a_detail_refresh(self):
        previous = ("media", "0050_clean_stored_tmdb_titles")
        current = ("media", "0051_refresh_unlinked_anilist_credits")
        executor = MigrationExecutor(connection)
        executor.migrate([previous])
        OldMediaItem = executor.loader.project_state([previous]).apps.get_model("media", "MediaItem")
        later = timezone.now() + timezone.timedelta(days=90)

        def credits(ref):
            character = {"ref": ref, "name": "Mira Tsukishiro", "native_name": None, "image_url": None, "external_url": None}
            return {"catalog": {"credits": {"character_participations": {"items": [{"character": character, "participation_role": "MAIN", "source_role": "MAIN"}]}}}}

        unlinked = OldMediaItem.objects.create(title="Harbor Lights", slug="harbor-lights", media_type="anime", primary_provider="anilist", primary_provider_id="500", metadata=credits(None), detail_refresh_due_at=later)
        linked_ref = {"provider": "anilist", "entity_type": "character", "provider_id": "900"}
        linked = OldMediaItem.objects.create(title="Quiet Orbit", slug="quiet-orbit", media_type="anime", primary_provider="anilist", primary_provider_id="501", metadata=credits(linked_ref), detail_refresh_due_at=later)
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([current])
            CurrentMediaItem = executor.loader.project_state([current]).apps.get_model("media", "MediaItem")
            self.assertLessEqual(CurrentMediaItem.objects.get(pk=unlinked.pk).detail_refresh_due_at, timezone.now())
            migrated = CurrentMediaItem.objects.get(pk=linked.pk)
            self.assertEqual((migrated.detail_refresh_due_at, migrated.updated_at), (later, linked.updated_at))
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())

    def test_rollback_restores_legacy_only_credits_for_the_previous_release(self):
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        OldMediaItem = executor.loader.project_state([self.migrate_from]).apps.get_model("media", "MediaItem")
        characters = [{"provider_id": "50", "name": "Role", "role": "CAST", "voice_actor_name": "Actor", "image_url": ""}]
        before = {"normalized": {"title": "Kept", "characters": characters}}
        media = OldMediaItem.objects.create(title="Legacy", slug="legacy-only", media_type="tv", primary_provider="tmdb", primary_provider_id="401", metadata=before)
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_to])
            executor = MigrationExecutor(connection)
            executor.migrate([self.migrate_from])
            restored = executor.loader.project_state([self.migrate_from]).apps.get_model("media", "MediaItem").objects.get(pk=media.pk)
            self.assertEqual(restored.metadata, before)
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())
