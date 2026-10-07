"""Credits survive ingestion, concurrent refresh, API projections, backups and backfill."""

import copy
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
        self.assertEqual((len(first["items"]), first["next"]), (50, "o50"))
        self.assertEqual(first["items"][0]["performer"]["name"], "Harbor Actor 1")
        rest = self.page(url, cursor=first["next"])
        self.assertEqual(([item["performer"]["name"] for item in rest["items"]][0], len(rest["items"]), rest["next"]), ("Harbor Actor 51", 10, None))
        # A search covers every stored person, not only the first page, and matches the role too.
        found = self.page(url, query="dock captain")
        self.assertEqual(([item["performer"]["name"] for item in found["items"]], found["next"]), (["Harbor Actor 37"], None))
        for cursor in ("x1", "o-1", "p2"):
            with self.subTest(cursor=cursor):
                self.assertEqual(self.client.get(url, {"cursor": cursor}).status_code, 400)

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_anilist_characters_past_the_stored_page_are_read_by_the_server_and_kept_for_everyone(self, fetch):
        cache.clear()
        media = self.library_work("anilist", "800", "anime", {"characters": orbit_characters(1, 25, True)})
        url = f"/api/media/items/{media.pk}/credits/characters"
        fetch.side_effect = lambda provider, provider_id, media_type, page: {2: orbit_characters(26, 25, True), 3: orbit_characters(51, 10, False)}[page]
        # The client asks for the list by position only; the server reads AniList's next page itself.
        first = self.page(url)
        self.assertEqual((len(first["items"]), first["next"]), (50, "o50"))
        self.assertEqual(first["items"][25]["character"]["name"], "Crew 26")
        self.assertEqual(first["items"][25]["performances"][0]["performer"]["name"], "Voice 26")
        self.assertEqual([call.args[3] for call in fetch.call_args_list], [2])
        rest = self.page(url, cursor=first["next"])
        self.assertEqual(([item["character"]["name"] for item in rest["items"]][0], len(rest["items"]), rest["next"]), ("Crew 51", 10, None))
        # What was read is kept: reading the list again, or searching it, asks AniList nothing.
        self.page(url)
        found = self.page(url, query="Crew 53")
        self.assertEqual([item["character"]["name"] for item in found["items"]], ["Crew 53"])
        self.assertEqual([call.args[3] for call in fetch.call_args_list], [2, 3])
        for cursor in ("p2", "o-1", "x"):
            with self.subTest(cursor=cursor):
                self.assertEqual(self.client.get(url, {"cursor": cursor}).status_code, 400)

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_an_older_anilist_work_reads_page_one_again_without_repeating_its_stored_characters(self, fetch):
        cache.clear()
        media = self.library_work("anilist", "801", "anime", {"characters": orbit_characters(1, 6, True)})
        fetch.side_effect = lambda provider, provider_id, media_type, page: {1: orbit_characters(1, 25, True), 2: orbit_characters(26, 25, False)}[page]
        first = self.page(f"/api/media/items/{media.pk}/credits/characters")
        names = [item["character"]["name"] for item in first["items"]]
        self.assertEqual((names[:7], len(names), len(set(names)), first["next"]), (["Crew 1", "Crew 2", "Crew 3", "Crew 4", "Crew 5", "Crew 6", "Crew 7"], 50, 50, None))

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_a_position_past_the_characters_read_so_far_asks_anilist_nothing(self, fetch):
        cache.clear()
        media = self.library_work("anilist", "806", "anime", {"characters": orbit_characters(1, 25, True)})
        url = f"/api/media/items/{media.pk}/credits/characters"
        self.assertEqual(self.client.get(url, {"cursor": "o1000"}).status_code, 400)
        fetch.assert_not_called()
        # The end of the list is where it goes on.
        fetch.return_value = orbit_characters(26, 25, False)
        self.assertEqual(self.page(url, cursor="o25")["items"][0]["character"]["name"], "Crew 26")

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_a_changed_first_page_reads_the_rest_again(self, fetch):
        cache.clear()
        media = self.library_work("anilist", "807", "anime", {"characters": orbit_characters(1, 25, True)})
        url = f"/api/media/items/{media.pk}/credits/characters"
        fetch.return_value = orbit_characters(26, 25, False)
        self.page(url)
        # A refresh moved Crew 26 up to the first page and Crew 25 to the second.
        changed = orbit_characters(1, 26, True)
        del changed["edges"][24]
        media.metadata = set_credits(media.metadata, provider_credits("anilist", "anime", {"characters": changed}))
        media.save(update_fields=["metadata"])
        fetch.return_value = {"pageInfo": {"hasNextPage": False}, "edges": orbit_characters(25, 1, False)["edges"] + orbit_characters(27, 24, False)["edges"]}
        names = [item["character"]["name"] for item in self.page(url)["items"]]
        self.assertEqual(fetch.call_count, 2)
        self.assertEqual((len(names), len(set(names)), "Crew 25" in names, names.count("Crew 26")), (50, 50, True, 1))

    @patch("apps.providers.search.fetch_anilist_characters")
    def test_one_request_reads_a_page_while_another_waits_for_it(self, fetch):
        cache.clear()
        media = self.library_work("anilist", "803", "anime", {"characters": orbit_characters(1, 25, True)})
        fetch.return_value = orbit_characters(26, 25, False)
        # Another request holds the lock and does not finish: this one asks AniList nothing and ends
        # where the list is known, so the client asks again from there.
        with patch("apps.media.credit_pages._read_lock", return_value=False), patch("apps.media.credit_pages.time.sleep"):
            waiting = self.page(f"/api/media/items/{media.pk}/credits/characters")
        fetch.assert_not_called()
        self.assertEqual((len(waiting["items"]), waiting["next"]), (25, "o25"))
        rest = self.page(f"/api/media/items/{media.pk}/credits/characters", cursor=waiting["next"])
        self.assertEqual((rest["items"][0]["character"]["name"], len(rest["items"]), rest["next"]), ("Crew 26", 25, None))

    @patch("apps.providers.search.fetch_anilist_characters")
    @patch("apps.providers.search.fetch_anilist_detail")
    def test_catalog_lists_go_on_from_the_cached_details(self, detail, fetch):
        cache.clear()
        detail.return_value = {"characters": orbit_characters(1, 25, True)}
        fetch.return_value = orbit_characters(26, 3, False)
        params = {"provider_key": "anilist", "provider_id": "900", "media_type": "anime"}
        first = self.page("/api/media/catalog/credits/characters", **params)
        self.assertEqual((len(first["items"]), first["items"][-1]["character"]["name"], first["next"]), (28, "Crew 28", None))
        self.assertEqual(detail.call_count, 1)
        performers = self.page("/api/media/catalog/credits/performers", **params)
        self.assertEqual(performers, {"items": [], "next": None})

    @override_settings(PLOT_SEARCH_REQUESTS_PER_MINUTE=1)
    @patch("apps.providers.search.fetch_anilist_characters")
    def test_reading_more_from_anilist_shares_the_search_limit(self, fetch):
        cache.clear()
        first_work = self.library_work("anilist", "804", "anime", {"characters": orbit_characters(1, 25, True)})
        second_work = self.library_work("anilist", "805", "anime", {"characters": orbit_characters(1, 25, True)})
        fetch.return_value = orbit_characters(26, 25, True)
        self.assertEqual(self.client.get(f"/api/media/items/{first_work.pk}/credits/characters").status_code, 200)
        self.assertEqual(self.client.get(f"/api/media/items/{second_work.pk}/credits/characters").status_code, 429)
        self.assertEqual(fetch.call_count, 1)
        # A list the server already holds asks no provider, so it is not limited.
        self.assertEqual(self.client.get(f"/api/media/items/{first_work.pk}/credits/characters").status_code, 200)

    def test_a_work_outside_the_users_library_has_no_list(self):
        media = self.library_work("tmdb", "701", "tv", harbor_cast(3))
        TrackingEntry.objects.filter(media=media).delete()
        self.assertEqual(self.client.get(f"/api/media/items/{media.pk}/credits/performers").status_code, 404)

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
