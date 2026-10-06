"""Publication facts retain their scope through storage, API, filters, backup and migration."""

import copy
import io
import json
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.db import connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import Client as BareClient, SimpleTestCase, TestCase, TransactionTestCase
from pydantic import ValidationError
from plot.test_client import addition_request, seed_request, media_seed

from apps.core.data_transfer import export_user_data, import_user_data
from apps.core.data_transfer_validation import validate_backup_document
from apps.media.credits import set_credits
from apps.media.library_service import upsert_media_from_add_payload
from apps.media.metadata import MediaDetailConflict, metadata_from_media, update_media_from_detail
from apps.media.models import MediaFacet, MediaItem, MediaList, MediaStructureSnapshot, TrackingEntry, TrackingEvent
from apps.media.publication import ingest_publication, migrate_publication, stored_publication
from apps.media.serializers import catalog_result_payload
from apps.media.smart_lists import smart_list_media_ids, smart_list_options
from apps.media.structures import get_or_refresh_structure, structure_revision
from apps.providers.models import ProviderConfig
from apps.providers.normalization import canonical_total, normalize_metadata
from apps.providers.publication import MISSING, publication_date, response_publication
from apps.providers.publication_types import Publication
from apps.providers.types import ProviderSearchResult, ProviderSearchResults

FIXTURE = json.loads(Path(__file__).with_name("catalog_publication.fixture.json").read_text())


def assert_subset(test, actual, expected):
    for key, value in expected.items():
        if isinstance(value, dict):
            assert_subset(test, actual.get(key, {}), value)
        else:
            test.assertEqual(actual.get(key), value, key)


class PublicationPolicyTests(SimpleTestCase):
    def test_provider_fixture_preserves_scope_units_and_date_precision(self):
        for case in FIXTURE:
            with self.subTest(provider=case["provider"], raw=case["raw"]):
                value = response_publication(case["provider"], case["media_type"], case["raw"])
                assert_subset(self, value, case["expected"])
        self.assertIsNone(response_publication("tmdb", "movie", {"release_date": "2024-01-01"}))

    def test_dates_do_not_invent_missing_parts_or_timezone_shift(self):
        for raw, value, precision in (("2024", "2024", "year"), ("202405", "2024-05", "month"), ("20240500", "2024-05", "month"), ("May 5, 1991", "1991-05-05", "day"), ("circa 1984", "circa 1984", "text"), ("2024-02-30", "2024-02-30", "text")):
            with self.subTest(raw=raw):
                self.assertEqual(publication_date(raw), {"value": value, "precision": precision, "basis": "reported"})
        self.assertIs(publication_date(True), MISSING)
        self.assertIs(publication_date({"year": 2024, "month": "5"}), MISSING)

    def test_missing_invalid_and_explicitly_empty_fields_have_different_updates(self):
        _, metadata = ingest_publication({}, "open-library", "book", FIXTURE[0]["raw"], release_year=None)
        before = stored_publication(metadata)
        for detail in ({}, {"_edition": {"key": "/books/OL1M", "languages": "eng", "number_of_pages": "xiv, 200 p."}}, {"_edition": {"key": "/books/OL1M", "isbn_13": ["9788936434596"], "languages": [{"key": "/languages/invalid"}]}}):
            _, updated = ingest_publication(metadata, "open-library", "book", detail, release_year=None)
            self.assertEqual(stored_publication(updated), before)
        _, updated = ingest_publication(metadata, "open-library", "book", {"_edition": {"key": "/books/OL1M", "languages": [], "isbn_13": [], "isbn_10": [], "publishers": [], "number_of_pages": None, "physical_format": None, "publish_date": None}}, release_year=None)
        edition = stored_publication(updated)["edition"]
        self.assertEqual((edition["languages"], edition["isbns"], edition["publishers"]), ([], [], []))
        self.assertEqual((edition["pages"], edition["binding"], edition["published_at"]), (None, None, None))
        self.assertEqual(stored_publication(metadata), before)

    def test_search_all_edition_values_are_not_selected_edition_facts_or_totals(self):
        metadata = normalize_metadata("open-library", "book", FIXTURE[1]["raw"])
        self.assertIsNone(canonical_total("book", metadata))
        self.assertEqual(metadata["publishers"], [])
        self.assertEqual(metadata["isbn"], "")
        self.assertEqual(metadata["genres"], [])
        self.assertEqual(metadata["catalog"]["publication"]["subjects"], ["History"])

    def test_summary_publishers_do_not_share_the_canonical_publication_list(self):
        _, stored = ingest_publication({}, "open-library", "book", FIXTURE[0]["raw"], release_year=None)
        for metadata in (
            normalize_metadata("open-library", "book", FIXTURE[0]["raw"]),
            metadata_from_media(MediaItem(media_type="book", primary_provider="open-library", metadata=stored)),
        ):
            before = copy.deepcopy(metadata["catalog"]["publication"])
            metadata["publishers"].append("Display-only publisher")
            self.assertEqual(metadata["catalog"]["publication"], before)

    def test_isbn_partial_updates_preserve_the_unmentioned_or_invalid_family(self):
        isbn13, isbn10 = "9788936434595", "8936434594"
        for provider, initial, keys in (
            ("open-library", FIXTURE[0]["raw"], ("isbn_13", "isbn_10")),
            ("yes24", FIXTURE[2]["raw"], ("isbn13", "isbn10")),
        ):
            _, metadata = ingest_publication({}, provider, "book", initial, release_year=None)
            before = copy.deepcopy(metadata)
            for fields, expected in (
                ({keys[1]: []}, [isbn13]),
                ({keys[0]: None}, [isbn10]),
                ({keys[0]: [isbn13]}, [isbn13, isbn10]),
                ({keys[0]: "invalid", keys[1]: []}, [isbn13]),
                ({keys[0]: [isbn10]}, [isbn13, isbn10]),
                ({keys[0]: [], keys[1]: []}, []),
            ):
                with self.subTest(provider=provider, fields=fields):
                    detail = {"_edition": {"key": "/books/OL1M", **fields}} if provider == "open-library" else fields
                    _, updated = ingest_publication(metadata, provider, "book", detail, release_year=None)
                    self.assertEqual(stored_publication(updated)["edition"]["isbns"], expected)
            self.assertEqual(metadata, before)

    def test_sales_and_physical_values_do_not_become_work_status_or_format(self):
        metadata = normalize_metadata("yes24", "book", FIXTURE[2]["raw"])
        self.assertEqual((metadata["media_status"], metadata["media_format"]), ("", ""))
        self.assertEqual(metadata["catalog"]["publication"]["edition"]["physical_description"], "128*188mm")
        self.assertNotIn("statement", metadata["catalog"]["publication"]["edition"])
        old = {"raw": FIXTURE[2]["raw"], "normalized": {"edition_statement": "128*188mm", "media_status": "품절"}}
        migrated = migrate_publication("yes24", "book", "1", None, old)[1]
        self.assertIsNone(stored_publication(migrated)["edition"]["statement"])
        self.assertEqual(migrated["legacy"]["publication"]["normalized"]["edition_statement"], "128*188mm")

    def test_actual_publication_date_survives_a_partial_scheduled_date_response(self):
        _, metadata = ingest_publication({}, "national-library-korea", "book", FIXTURE[4]["raw"], release_year=None)
        _, updated = ingest_publication(metadata, "national-library-korea", "book", {"PUBLISH_PREDATE": "20270101"}, release_year=None)
        self.assertEqual(stored_publication(updated)["edition"]["published_at"], {"value": "2023-02", "precision": "month", "basis": "reported"})
        _, changed = ingest_publication(updated, "national-library-korea", "book", {"REAL_PUBLISH_DATE": None, "PUBLISH_PREDATE": "20270101"}, release_year=None)
        self.assertEqual(stored_publication(changed)["edition"]["published_at"]["basis"], "scheduled")

    def test_old_normalized_facts_are_only_used_by_explicit_migration(self):
        old = {"normalized": {"page_count": 321, "release_date": "1999", "language": "en", "publishers": ["Publisher"]}}
        self.assertIsNone(metadata_from_media(MediaItem(media_type="book", primary_provider="manual", metadata=old))["page_count"])
        year, metadata, _ = migrate_publication("manual", "book", "", None, old)
        self.assertEqual(year, 1999)
        self.assertEqual(stored_publication(metadata)["edition"]["pages"]["basis"], "legacy")
        self.assertEqual(migrate_publication("manual", "book", "", year, metadata), (year, metadata, "current"))
        self.assertEqual(old["normalized"]["page_count"], 321)
        ol = migrate_publication("open-library", "book", "/works/OL1W", None, old)[1]
        self.assertIsNone(stored_publication(ol))
        self.assertEqual(ol["legacy"]["publication"]["normalized"]["page_count"], 321)

    def test_migration_preserves_existing_year_without_a_convertible_date(self):
        for provider, kind in (("yes24", "book"), ("kakao-books", "book"), ("open-library", "book"), ("anilist", "manga"), ("manual", "comic")):
            for normalized in ({}, {"release_date": "", "page_count": None}, {"chapter_count": 12}, {"release_date": "unknown"}):
                with self.subTest(provider=provider, normalized=normalized):
                    year, metadata, _ = migrate_publication(provider, kind, "1", 1999, {"normalized": normalized})
                    self.assertEqual(year, 1999)
                    self.assertEqual(migrate_publication(provider, kind, "1", year, metadata), (year, metadata, "current"))
        year, _, _ = migrate_publication("open-library", "book", "/works/OL1W", 1999, {"raw": FIXTURE[0]["raw"]})
        self.assertEqual(year, 1951)

    def test_year_projection_distinguishes_omitted_invalid_replaced_and_cleared_dates(self):
        for provider, media_type, date_key, detail in (
            ("yes24", "book", "publishDate", {"pages": 200}),
            ("anilist", "manga", "startDate", {"chapters": 20}),
            ("open-library", "book", "first_publish_date", {"subjects": ["History"]}),
        ):
            year, metadata, _ = migrate_publication(provider, media_type, "1", 1999, {})
            for fields, expected in (
                ({}, 1999),
                ({date_key: []}, 1999),
                ({date_key: "2005-06"}, 2005),
                ({date_key: "circa 2005"}, None),
                ({date_key: None}, None),
            ):
                with self.subTest(provider=provider, fields=fields):
                    actual, updated = ingest_publication(metadata, provider, media_type, {**detail, **fields}, "1", release_year=year)
                    self.assertEqual(actual, expected)
                    # A subsequent partial response must not resurrect a cleared legacy year.
                    repeated, _ = ingest_publication(updated, provider, media_type, detail, "1", release_year=actual)
                    self.assertEqual(repeated, expected)

    def test_year_projection_uses_only_accepted_edition_dates(self):
        _, metadata = ingest_publication({}, "open-library", "book", {"_edition": {"key": "/books/OL1M"}}, release_year=None)
        for edition in (None, {"key": "/books/OL2M", "publish_date": "2020"}):
            with self.subTest(edition=edition):
                year, _ = ingest_publication(metadata, "open-library", "book", {"_edition": edition}, release_year=1999)
                self.assertEqual(year, 1999)
        year, _ = ingest_publication(metadata, "open-library", "book", {"_edition": {"key": "/books/OL1M", "publish_date": None}}, release_year=1999)
        self.assertIsNone(year)

    def test_search_migration_and_ingestion_share_year_precedence(self):
        for provider, kind, date_key in (
            ("yes24", "book", "publishDate"),
            ("kakao-books", "book", "datetime"),
            ("national-library-korea", "book", "REAL_PUBLISH_DATE"),
            ("open-library", "book", "first_publish_date"),
            ("anilist", "manga", "startDate"),
        ):
            for raw, expected in (
                ({}, 1999),
                ({date_key: []}, 1999),
                ({date_key: "2005-06"}, 2005),
                ({date_key: "circa 2005"}, None),
                ({date_key: None}, None),
            ):
                with self.subTest(provider=provider, raw=raw):
                    result = ProviderSearchResult(provider, provider, "1", kind, "Title", year=1999, raw=raw)
                    self.assertEqual(catalog_result_payload(result)["release_year"], expected)
                    migrated, _, _ = migrate_publication(provider, kind, "1", 1999, {"raw": raw})
                    ingested, _ = ingest_publication({}, provider, kind, raw, "1", release_year=1999)
                    self.assertEqual((migrated, ingested), (expected, expected))

    def test_invalid_domain_units_isbns_languages_dates_and_versions_are_rejected(self):
        for value in ({"chapters": {"value": 1, "unit": "page", "basis": "reported"}}, {"edition": {"isbns": ["9788936434596"]}}, {"edition": {"languages": ["English"]}}, {"edition": {"published_at": {"value": "2024-02-30", "precision": "day"}}}):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                Publication.model_validate(value)
            with self.subTest(stored=value), self.assertRaises(ValidationError):
                metadata_from_media(MediaItem(media_type="book", primary_provider="yes24", metadata={"catalog": {"publication": value}}))
        with self.assertRaises(ValueError):
            migrate_publication("yes24", "book", "1", None, {"contract_versions": {"publication": 3}})

    def test_empty_legacy_defaults_do_not_create_publication_facts(self):
        for provider in ("yes24", "kakao-books", "national-library-korea", "open-library", "anilist"):
            for normalized in (
                {"release_date": "", "end_date": ""},
                {"page_count": None, "chapter_count": None, "volume_count": None},
            ):
                with self.subTest(provider=provider, normalized=normalized):
                    provider_id = "9788936434595" if provider in {"kakao-books", "national-library-korea"} else "1"
                    _, metadata, _ = migrate_publication(provider, "book", provider_id, None, {"normalized": normalized})
                    self.assertIsNone(stored_publication(metadata))
                    self.assertTrue(metadata["publication_pending"])
                    self.assertEqual(metadata["legacy"]["publication"]["normalized"], normalized)
        # A book the detail lookup cannot take never gets those facts, so it does not wait for them.
        _, metadata, _ = migrate_publication("kakao-books", "book", "절판된 책", None, {"normalized": {"release_date": ""}})
        self.assertNotIn("publication_pending", metadata)

    def test_legacy_zero_quantities_and_explicit_source_clears_are_preserved(self):
        normalized = {"page_count": 0, "chapter_count": 0, "volume_count": 0, "release_date": "1999"}
        for raw in ({}, {"pages": None, "publishDate": None}):
            with self.subTest(raw=raw):
                _, metadata, _ = migrate_publication("yes24", "book", "1", None, {"raw": raw, "normalized": normalized})
                publication = stored_publication(metadata)
                self.assertEqual(publication["chapters"]["value"], 0)
                self.assertEqual(publication["volumes"]["value"], 0)
                if raw:
                    self.assertIsNone(publication["edition"]["pages"])
                    self.assertIsNone(publication["edition"]["published_at"])
                else:
                    self.assertEqual(publication["edition"]["pages"]["value"], 0)
                    self.assertEqual(publication["edition"]["published_at"]["value"], "1999")


class PublicationPersistenceTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="publication-owner")
        self.client.force_login(self.user)
        for case in FIXTURE:
            if case["provider"] != "naver-books":
                ProviderConfig.objects.update_or_create(provider_key=case["provider"], defaults={"display_name": case["provider"], "enabled": True, "media_types": [case["media_type"]]})

    @staticmethod
    def total(added):
        """The total of the record an add created."""
        return next(record for record in added["trackings"] if record["id"] == added["entry_id"])["progress"]["total"]

    def add(self, provider, raw, *, media_type="book", provider_id="1", url="/api/media/library"):
        payload = {"provider_key": provider, "provider_id": provider_id, "media_type": media_type, "title": "Seed"}
        with patch("apps.media.library_service.fetch_provider_detail", return_value=raw):
            body = seed_request(payload) if url.endswith("/items") else addition_request(payload)
            response = self.client.post(url, json.dumps(body), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def test_search_detail_library_and_list_use_the_same_publication_contract(self):
        for index, case in enumerate(FIXTURE[:-1], 1):
            with self.subTest(provider=case["provider"], index=index):
                provider, media_type, raw = case["provider"], case["media_type"], case["raw"]
                # Kakao and the National Library look details up by ISBN, so their works are known by one.
                provider_id = {"kakao-books": raw.get("isbn"), "national-library-korea": raw.get("EA_ISBN")}.get(provider) or str(index)
                result = ProviderSearchResult(provider, provider, provider_id, media_type, "Title", total=9999, raw=raw)
                with patch("apps.media.api_routes.catalog.providers_search.search_enabled_providers", return_value=(ProviderSearchResults([result]), [], False)):
                    search = self.client.get("/api/media/search", {"query": "Title", "media_type": media_type})
                self.assertEqual(search.status_code, 200, search.content)
                # The card previews the edition's statement and volume; the details give the rest.
                edition = case["expected"].get("edition") or {}
                preview = search.json()["results"][0]["preview"]
                self.assertEqual((preview["edition"], preview["volume"]), (edition.get("statement"), edition.get("volume_label")))
                if index == 2:
                    self.assertIsNone(search.json()["results"][0]["total"])
                with patch("apps.providers.search.fetch_provider_detail", return_value=raw):
                    detail = self.client.get("/api/media/catalog/detail", {"provider_key": provider, "provider_id": provider_id, "media_type": media_type})
                self.assertEqual(detail.status_code, 200, detail.content)
                assert_subset(self, detail.json()["catalog"]["publication"], case["expected"])
                # The details preview the work as its search result does.
                self.assertEqual(detail.json()["preview"], search.json()["results"][0]["preview"])
                saved = self.add(provider, raw, media_type=media_type, provider_id=provider_id)
                assert_subset(self, saved["item"]["catalog"]["publication"], case["expected"])
                self.assertFalse({"page_count", "isbn", "publication_format", "edition_statement"} & saved["item"].keys())
                media = MediaItem.objects.get(pk=saved["media_id"])
                self.assertEqual(media.metadata["contract_versions"]["publication"], 2)
                self.assertEqual(saved["item"]["progress_unit"], "chapter" if media_type == "manga" else "page")
        media_list = MediaList.objects.create(user=self.user, title="Publication list")
        self.add("yes24", FIXTURE[2]["raw"], provider_id="list", url=f"/api/media/lists/{media_list.pk}/items")
        item = self.client.get(f"/api/media/lists/{media_list.pk}").json()["items"][0]
        # A catalog-only item previews its card; its pages come with the details and as its total.
        self.assertEqual((item["total"], "catalog" in item), (207, False))

    def test_failed_source_keeps_seed_pending_and_does_not_trust_request_raw(self):
        saved = self.add("yes24", {})
        self.assertIsNone(saved["item"]["catalog"]["publication"])
        self.assertIsNone(self.total(saved))
        media = MediaItem.objects.get(pk=saved["media_id"])
        self.assertTrue(media.metadata["publication_pending"])
        self.assertEqual(media.title, "Seed")
        update_media_from_detail(media, FIXTURE[2]["raw"])
        media.refresh_from_db()
        self.assertNotIn("publication_pending", media.metadata)
        self.assertEqual(stored_publication(media.metadata)["edition"]["pages"]["value"], 207)

    def test_preview_and_add_share_facts_and_keep_automatic_totals_in_sync(self):
        saved = self.add("yes24", FIXTURE[2]["raw"])
        media = MediaItem.objects.get(pk=saved["media_id"])
        original_entry = TrackingEntry.objects.get(pk=saved["entry_id"])
        custom_entry = TrackingEntry.objects.create(user=self.user, media=media, playthrough=2, total=999)
        fresh = {**FIXTURE[2]["raw"], "pages": 400}
        with patch("apps.providers.search.fetch_provider_detail", return_value=fresh):
            preview = self.client.get("/api/media/catalog/detail", {"provider_key": "yes24", "provider_id": "1", "media_type": "book"})
        self.assertEqual(preview.status_code, 200, preview.content)
        preview_publication = preview.json()["catalog"]["publication"]
        payload = {"provider_key": "yes24", "provider_id": "1", "media_type": "book", "title": "Seed", "progress": {"total": preview_publication["edition"]["pages"]["value"]}}
        with patch("apps.media.library_service.fetch_provider_detail", return_value=fresh):
            response = self.client.post("/api/media/library", json.dumps(addition_request(payload)), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        added = response.json()
        self.assertEqual(added["item"]["catalog"]["publication"], preview_publication)
        original_entry.refresh_from_db()
        custom_entry.refresh_from_db()
        self.assertEqual((original_entry.total, self.total(added), custom_entry.total), (400, 400, 999))

        media.refresh_from_db()
        update_media_from_detail(media, {"pages": 500})
        original_entry.refresh_from_db()
        custom_entry.refresh_from_db()
        self.assertEqual((original_entry.total, TrackingEntry.objects.get(pk=added["entry_id"]).total, custom_entry.total), (500, 500, 999))

    def test_list_add_refreshes_existing_publication_and_library_totals(self):
        saved = self.add("yes24", FIXTURE[2]["raw"])
        media_list = MediaList.objects.create(user=self.user, title="Updated publications")
        self.add("yes24", {"pages": 400}, url=f"/api/media/lists/{media_list.pk}/items")
        media = MediaItem.objects.get(pk=saved["media_id"])
        self.assertEqual(stored_publication(media.metadata)["edition"]["pages"]["value"], 400)
        self.assertEqual(TrackingEntry.objects.get(pk=saved["entry_id"]).total, 400)

    def test_add_with_unavailable_detail_keeps_existing_publication_and_total(self):
        saved = self.add("yes24", FIXTURE[2]["raw"])
        payload = {"provider_key": "yes24", "provider_id": "1", "media_type": "book", "title": "Seed"}
        with patch("apps.media.library_service.fetch_provider_detail", side_effect=ValueError("Unavailable")):
            response = self.client.post("/api/media/library", json.dumps(addition_request(payload)), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["item"]["catalog"]["publication"], saved["item"]["catalog"]["publication"])
        self.assertEqual(self.total(response.json()), self.total(saved))

    def test_migrated_year_survives_partial_refresh_and_add_until_date_is_cleared(self):
        year, metadata, _ = migrate_publication("yes24", "book", "legacy-year", 1999, {"normalized": {"page_count": 100}})
        media = MediaItem.objects.create(title="Legacy year", primary_provider="yes24", primary_provider_id="legacy-year", media_type="book", release_year=year, metadata=metadata)
        update_media_from_detail(media, {"pages": 200})
        media.refresh_from_db()
        self.assertEqual(media.release_year, 1999)
        self.add("yes24", {"pages": 300}, provider_id="legacy-year")
        media.refresh_from_db()
        self.assertEqual(media.release_year, 1999)
        self.add("yes24", {"publishDate": None}, provider_id="legacy-year")
        media.refresh_from_db()
        self.assertIsNone(media.release_year)
        update_media_from_detail(media, {"pages": 400})
        media.refresh_from_db()
        self.assertIsNone(media.release_year)

    def test_date_clear_on_refresh_and_replacement_on_add_update_the_year(self):
        saved = self.add("yes24", FIXTURE[2]["raw"])
        media = MediaItem.objects.get(pk=saved["media_id"])
        self.assertIsNotNone(media.release_year)
        update_media_from_detail(media, {"publishDate": None})
        media.refresh_from_db()
        self.assertIsNone(media.release_year)
        self.add("yes24", {"publishDate": "2005-06"})
        media.refresh_from_db()
        self.assertEqual(media.release_year, 2005)

    def test_search_year_survives_outage_and_cannot_resurrect_after_a_date_clear(self):
        payload = {"provider_key": "yes24", "provider_id": "year-seed", "media_type": "book", "title": "Seed", "year": 1999}
        with patch("apps.media.library_service.fetch_provider_detail", side_effect=ValueError("Unavailable")):
            response = self.client.post("/api/media/library", json.dumps(addition_request(payload)), content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        saved = response.json()
        self.assertEqual(saved["item"]["release_year"], 1999)
        self.assertIsNone(saved["item"]["catalog"]["publication"])
        media = MediaItem.objects.get(pk=saved["media_id"])
        self.assertTrue(media.metadata["publication_pending"])

        # Seeding a new item must not become permission to overwrite an existing year.
        with patch("apps.media.library_service.fetch_provider_detail", return_value={"pages": 200}):
            repeated = self.client.post("/api/media/library", json.dumps(addition_request({**payload, "year": 2010})), content_type="application/json")
        self.assertEqual(repeated.status_code, 200, repeated.content)
        self.assertEqual(repeated.json()["item"]["release_year"], 1999)
        media.refresh_from_db()
        self.assertIsNone(stored_publication(media.metadata)["edition"]["published_at"])
        backup = validate_backup_document(export_user_data(self.user))
        self.assertEqual(backup.media[0]["release_year"], 1999)

        update_media_from_detail(media, {"publishDate": "2005-06"})
        media.refresh_from_db()
        self.assertEqual(media.release_year, 2005)
        update_media_from_detail(media, {"publishDate": None})
        media.refresh_from_db()
        self.assertIsNone(media.release_year)
        with patch("apps.media.library_service.fetch_provider_detail", side_effect=ValueError("Unavailable")):
            cleared = self.client.post("/api/media/library", json.dumps(addition_request(payload)), content_type="application/json")
        self.assertEqual(cleared.status_code, 200, cleared.content)
        self.assertIsNone(cleared.json()["item"]["release_year"])
        backup = validate_backup_document(export_user_data(self.user))
        self.assertIsNone(backup.media[0]["release_year"])

    def test_detail_year_distinguishes_no_evidence_from_an_explicit_clear(self):
        query = {"provider_key": "yes24", "provider_id": "preview-year", "media_type": "book"}
        for detail, expected in (({}, MISSING), ({"pages": 200}, MISSING), ({"publishDate": "2005"}, 2005), ({"publishDate": None}, None)):
            with self.subTest(detail=detail), patch("apps.providers.search.fetch_provider_detail", return_value=detail):
                response = self.client.get("/api/media/catalog/detail", query)
                self.assertEqual(response.status_code, 200, response.content)
                if expected is MISSING:
                    self.assertNotIn("release_year", response.json())
                else:
                    self.assertEqual(response.json()["release_year"], expected)

        year, metadata, _ = migrate_publication("yes24", "book", "preview-year", 1999, {})
        media = MediaItem.objects.create(title="Legacy", primary_provider="yes24", primary_provider_id="preview-year", media_type="book", release_year=year, metadata=metadata)
        for detail, expected in (({}, 1999), ({"pages": 200}, 1999), ({"publishDate": "2005"}, 2005), ({"publishDate": None}, None)):
            with self.subTest(saved_detail=detail), patch("apps.providers.search.fetch_provider_detail", return_value=detail):
                response = self.client.get("/api/media/catalog/detail", query)
                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(response.json()["release_year"], expected)
        media.refresh_from_db()
        self.assertEqual(media.release_year, 1999)

    def test_backfilled_empty_book_fetches_publication_when_added(self):
        for case in FIXTURE:
            if case["provider"] not in {"yes24", "kakao-books", "national-library-korea"}:
                continue
            with self.subTest(provider=case["provider"]):
                media = MediaItem.objects.create(title="Legacy", media_type="book", primary_provider=case["provider"], primary_provider_id="9788936434595", metadata={
                    "raw": {}, "normalized": {"release_date": "", "end_date": "", "page_count": None, "chapter_count": None, "volume_count": None, "language": "", "isbn": "", "publishers": []},
                })
                call_command("backfill_publication", apply=True, stdout=io.StringIO())
                media.refresh_from_db()
                self.assertIsNone(stored_publication(media.metadata))
                self.assertTrue(media.metadata["publication_pending"])
                payload = {"provider_key": case["provider"], "provider_id": "9788936434595", "media_type": "book", "title": "Legacy"}
                with patch("apps.media.library_service.fetch_provider_detail", return_value=case["raw"]) as fetch:
                    response = self.client.post("/api/media/library", json.dumps(addition_request(payload)), content_type="application/json")
                self.assertEqual(response.status_code, 200, response.content)
                fetch.assert_called_once_with(case["provider"], "9788936434595", "book")
                assert_subset(self, response.json()["item"]["catalog"]["publication"], case["expected"])
                media.refresh_from_db()
                self.assertNotIn("publication_pending", media.metadata)

    def test_selected_edition_partial_refresh_and_user_total_are_preserved(self):
        saved = self.add("open-library", FIXTURE[0]["raw"], provider_id="/works/OL1W")
        media = MediaItem.objects.get(pk=saved["media_id"])
        entry = TrackingEntry.objects.get(pk=saved["entry_id"])
        entry.total, entry.progress = 999, 20
        entry.save()
        for incoming in ({"key": "/books/OL2M", "number_of_pages": 800}, None, {}):
            with self.subTest(incoming=incoming):
                detail = {"_edition": incoming}
                update_media_from_detail(media, detail)
                media.refresh_from_db()
                payload = media_seed(provider_key="open-library", provider_id="/works/OL1W", media_type="book", title="Seed")
                with transaction.atomic():
                    upsert_media_from_add_payload(payload, trusted_detail=detail, observed_updated_at=media.updated_at)
                media.refresh_from_db()
                self.assertEqual(stored_publication(media.metadata)["edition"]["id"], "/books/OL1M")
                self.assertEqual(media.metadata["raw"]["_edition"]["key"], "/books/OL1M")
        update_media_from_detail(media, {"_edition": {"key": "/books/OL1M", "number_of_pages": 400}})
        media.refresh_from_db(); entry.refresh_from_db()
        edition = stored_publication(media.metadata)["edition"]
        self.assertEqual((edition["pages"]["value"], edition["languages"]), (400, ["en", "fr"]))
        self.assertEqual((entry.total, entry.progress), (999, 20))
        self.assertEqual(media.release_year, 1951)

    def test_catalog_preview_keeps_the_saved_edition_and_isbn_families_without_writing(self):
        saved = self.add("open-library", FIXTURE[0]["raw"], provider_id="/works/OL1W")
        media = MediaItem.objects.get(pk=saved["media_id"])
        before = copy.deepcopy(media.metadata)
        for detail, expected_isbns in (
            ({"_work": {"subjects": ["Updated subject"]}, "_edition": {"key": "/books/OL2M", "number_of_pages": 800}}, ["9788936434595", "8936434594"]),
            ({"_edition": None}, ["9788936434595", "8936434594"]),
            ({"_edition": {"key": "/books/OL1M", "isbn_10": []}}, ["9788936434595"]),
        ):
            with self.subTest(detail=detail), patch("apps.providers.search.fetch_provider_detail", return_value=detail):
                response = self.client.get("/api/media/catalog/detail", {"provider_key": "open-library", "provider_id": "/works/OL1W", "media_type": "book"})
                self.assertEqual(response.status_code, 200, response.content)
                publication = response.json()["catalog"]["publication"]
                edition = publication["edition"]
                self.assertEqual((edition["id"], edition["pages"]["value"]), ("/books/OL1M", 320))
                self.assertEqual(edition["isbns"], expected_isbns)
                if "_work" in detail:
                    self.assertEqual(publication["subjects"], ["Updated subject"])
        media.refresh_from_db()
        self.assertEqual(media.metadata, before)

    def test_isbn_partial_refresh_is_preserved_in_storage_and_backup(self):
        saved = self.add("open-library", FIXTURE[0]["raw"], provider_id="/works/OL1W")
        media = MediaItem.objects.get(pk=saved["media_id"])
        update_media_from_detail(media, {"_edition": {"key": "/books/OL1M", "isbn_10": []}})
        media.refresh_from_db()
        self.assertEqual(stored_publication(media.metadata)["edition"]["isbns"], ["9788936434595"])
        backup = validate_backup_document(export_user_data(self.user))
        self.assertEqual(stored_publication(backup.media[0]["metadata"])["edition"]["isbns"], ["9788936434595"])

    def test_late_detail_and_add_cannot_overwrite_newer_publication(self):
        saved = self.add("yes24", FIXTURE[2]["raw"])
        media = MediaItem.objects.get(pk=saved["media_id"])
        stale = MediaItem.objects.get(pk=media.pk)
        update_media_from_detail(media, {"pages": 500})
        with self.assertRaises(MediaDetailConflict):
            update_media_from_detail(stale, {"pages": 100})
        payload = media_seed(provider_key="yes24", provider_id="1", media_type="book", title="Seed")
        with transaction.atomic():
            upsert_media_from_add_payload(payload, trusted_detail={"pages": 100}, observed_updated_at=stale.updated_at)
        media.refresh_from_db()
        self.assertEqual(stored_publication(media.metadata)["edition"]["pages"]["value"], 500)

    def test_language_filters_include_all_edition_languages(self):
        saved = self.add("open-library", FIXTURE[0]["raw"], provider_id="/works/OL1W")
        rules = {"conditions": [{"field": "language", "values": ["fr"]}], "sort": "title", "limit": None}
        self.assertEqual(smart_list_media_ids(self.user, rules), [saved["media_id"]])
        self.assertEqual(smart_list_options(self.user)["language"], [{"value": "en", "count": 1}, {"value": "fr", "count": 1}])

    def test_current_and_old_backups_work_without_fetching_or_overwriting_shared_media(self):
        saved = self.add("yes24", FIXTURE[2]["raw"])
        media = MediaItem.objects.get(pk=saved["media_id"])
        backup = export_user_data(self.user)
        update_media_from_detail(media, {"pages": 500})
        other = get_user_model().objects.create_user(username="publication-restore")
        with patch("apps.media.library_service.fetch_provider_detail", side_effect=AssertionError("No external call")):
            import_user_data(other, backup, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)
        media.refresh_from_db()
        self.assertEqual(stored_publication(media.metadata)["edition"]["pages"]["value"], 500)
        for version in (1, 2):
            old = copy.deepcopy(backup)
            old["version"] = version
            old["media"][0]["metadata"] = {"raw": FIXTURE[2]["raw"]}
            converted = validate_backup_document(old)
            self.assertEqual(converted.media[0]["metadata"]["catalog"]["publication"]["edition"]["pages"]["value"], 207)
        ProviderConfig.objects.filter(provider_key="yes24").update(enabled=False)
        for version in (1, 2):
            offline = copy.deepcopy(backup)
            offline["version"] = version
            offline["media"][0]["primary_provider_id"] = f"offline-{version}"
            offline["media"][0]["slug"] = f"offline-{version}"
            offline["media"][0]["external_ids"] = []
            if version == 1:
                offline["media"][0]["metadata"] = {"raw": FIXTURE[2]["raw"]}
            with patch("apps.providers.search.fetch_provider_detail", side_effect=AssertionError("No external call")):
                import_user_data(other, offline, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)
            restored = MediaItem.objects.get(primary_provider_id=f"offline-{version}")
            self.assertEqual(stored_publication(restored.metadata)["edition"]["pages"]["value"], 207)
            self.assertEqual(TrackingEntry.objects.get(user=other, media=restored).total, backup["trackings"][0]["total"])

    def test_old_backup_conversion_and_export_preserve_year_only_publications(self):
        for provider, kind in (("yes24", "book"), ("anilist", "manga"), ("manual", "comic")):
            media = MediaItem.objects.create(title="Year only", media_type=kind, primary_provider=provider, primary_provider_id=f"year-only-{kind}", release_year=1999)
            TrackingEntry.objects.create(user=self.user, media=media)
        backup = export_user_data(self.user)
        self.assertEqual([item["release_year"] for item in backup["media"]], [1999] * 3)
        for version in (1, 2):
            with self.subTest(version=version):
                old = copy.deepcopy(backup)
                old["version"] = version
                for item in old["media"]:
                    item["metadata"] = {"normalized": {"release_date": "", "chapter_count": 12}}
                converted = validate_backup_document(old)
                self.assertEqual([item["release_year"] for item in converted.media], [1999] * 3)

    def test_old_browser_contract_is_rejected(self):
        client = BareClient(); client.force_login(self.user)
        response = client.get("/api/media/search", {"query": "Book"}, HTTP_X_PLOT_CATALOG_CONTRACT="credits-1,titles-1")
        self.assertEqual(response.status_code, 409)

    def test_backfill_is_read_only_by_default_and_idempotent_without_tracking_changes(self):
        media = MediaItem.objects.create(title="Legacy", media_type="book", primary_provider="yes24", metadata={"raw": FIXTURE[2]["raw"], "normalized": {"page_count": 207}}, release_year=2021)
        entry = TrackingEntry.objects.create(user=self.user, media=media, progress=20, total=999, notes="Keep")
        before = (media.updated_at, entry.updated_at, media.slug, copy.deepcopy(media.metadata))
        with patch("apps.media.library_service.fetch_provider_detail", side_effect=AssertionError("No external call")):
            call_command("backfill_publication", stdout=io.StringIO())
            media.refresh_from_db()
            self.assertEqual(media.metadata, before[3])
            call_command("backfill_publication", apply=True, batch=1, stdout=io.StringIO())
            media.refresh_from_db()
            current = copy.deepcopy(media.metadata)
            call_command("backfill_publication", apply=True, stdout=io.StringIO())
        media.refresh_from_db(); entry.refresh_from_db()
        self.assertEqual(media.metadata, current)
        self.assertEqual((media.updated_at, entry.updated_at, media.slug), before[:3])
        self.assertEqual((entry.progress, entry.total, entry.notes), (20, 999, "Keep"))
        self.assertFalse(TrackingEvent.objects.exists())

    def test_backfill_upgrades_cached_edition_dates_even_when_publication_is_current(self):
        saved = self.add("open-library", FIXTURE[0]["raw"], provider_id="/works/OL1W")
        media = MediaItem.objects.get(pk=saved["media_id"])
        payload = {"kind": "editions", "items": [{"id": "/books/OL1M", "release_date": "1991-11"}]}
        snapshot = MediaStructureSnapshot.objects.create(media=media, payload=payload, revision=structure_revision(media))
        before = (snapshot.refreshed_at, media.updated_at, copy.deepcopy(media.metadata))
        with patch("apps.media.structures.fetch_provider_structure", side_effect=AssertionError("No external call")):
            out = io.StringIO()
            call_command("backfill_publication", stdout=out)
            self.assertIn("structures=1", out.getvalue())
            snapshot.refresh_from_db()
            self.assertEqual(snapshot.payload, payload)
            call_command("backfill_publication", apply=True, stdout=io.StringIO())
            upgraded = get_or_refresh_structure(media)
            self.assertEqual(upgraded["items"][0]["publication_date"], {"value": "1991-11", "precision": "month", "basis": "reported"})
            out = io.StringIO()
            call_command("backfill_publication", apply=True, stdout=out)
            self.assertIn("structures=0", out.getvalue())
        snapshot.refresh_from_db(); media.refresh_from_db()
        self.assertEqual((snapshot.refreshed_at, media.updated_at, media.metadata), before)


class PublicationMigrationTests(TransactionTestCase):
    def test_migration_round_trip_restores_blank_year_metadata_summary_and_facets(self):
        previous, current = ("media", "0039_backfill_titles"), ("media", "0040_backfill_publication")
        executor = MigrationExecutor(connection); executor.migrate([previous])
        OldMedia = executor.loader.project_state([previous]).apps.get_model("media", "MediaItem")
        OldFacet = executor.loader.project_state([previous]).apps.get_model("media", "MediaFacet")
        OldSnapshot = executor.loader.project_state([previous]).apps.get_model("media", "MediaStructureSnapshot")
        old_metadata = set_credits({"raw": FIXTURE[0]["raw"], "contract_versions": {"titles": 1}}, None)
        media = OldMedia.objects.create(title="Old", slug="old-publication", media_type="book", primary_provider="open-library", primary_provider_id="/works/OL1W", metadata=old_metadata, release_year=None, page_count=999, language="en", release_date="1991")
        year_only = [OldMedia.objects.create(title=f"Year only {kind}", slug=f"year-only-{kind}", media_type=kind, primary_provider="manual", metadata={}, release_year=1999) for kind in ("book", "manga", "comic")]
        OldFacet.objects.create(media_id=media.pk, kind="publisher", key="Original facet")
        payload = {"kind": "editions", "items": [{"id": "/books/OL1M", "release_date": "1991-11"}, {"id": "/books/OL2M", "release_date": "circa 1984"}]}
        cached = OldSnapshot.objects.create(media_id=media.pk, payload=payload, revision="")
        before = (media.updated_at, copy.deepcopy(media.metadata), media.page_count, media.release_date)
        try:
            executor = MigrationExecutor(connection); executor.migrate([current])
            # Read with the model of that state; later migrations add columns the database lacks yet.
            CurrentMedia = executor.loader.project_state([current]).apps.get_model("media", "MediaItem")
            migrated = CurrentMedia.objects.get(pk=media.pk)
            self.assertEqual(list(CurrentMedia.objects.filter(pk__in=[item.pk for item in year_only]).values_list("release_year", flat=True)), [1999] * 3)
            self.assertEqual((migrated.release_year, migrated.page_count), (1951, 320))
            self.assertEqual(set(migrated.facets.filter(kind="language").values_list("key", flat=True)), {"en", "fr"})
            # The stored editions move without asking the provider; today's code reads them once later migrations shape them.
            items = MediaStructureSnapshot.objects.get(pk=cached.pk).payload["items"]
            self.assertEqual([item["publication_date"]["precision"] for item in items], ["month", "text"])
            self.assertEqual(MediaStructureSnapshot.objects.get(pk=cached.pk).refreshed_at, cached.refreshed_at)
            executor = MigrationExecutor(connection); executor.migrate([previous])
            restored = OldMedia.objects.get(pk=media.pk)
            self.assertEqual(list(OldMedia.objects.filter(pk__in=[item.pk for item in year_only]).values_list("release_year", flat=True)), [1999] * 3)
            self.assertIsNone(restored.release_year)
            self.assertEqual((restored.updated_at, restored.metadata, restored.page_count, restored.release_date), before)
            self.assertEqual(list(restored.facets.values_list("kind", "key")), [("publisher", "Original facet")])
            self.assertEqual(MediaStructureSnapshot.objects.get(pk=cached.pk).payload, payload)
        finally:
            executor = MigrationExecutor(connection); executor.migrate(executor.loader.graph.leaf_nodes())
