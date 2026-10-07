"""Title meaning survives ingestion, updates, API outputs, migration and old backups."""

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
from django.utils import timezone
from ninja.errors import HttpError
from plot.test_client import addition_request, seed_request, media_seed

from apps.core.data_transfer import export_user_data, import_user_data
from apps.core.data_transfer_validation import validate_backup_document
from apps.media.credits import migrate_credits, set_credits
from apps.media.library_service import fetch_add_detail, upsert_media_from_add_payload
from apps.media.metadata import MediaDetailConflict, needs_detail_enrichment, update_media_from_detail
from apps.media.models import MediaItem, MediaList, TrackingEntry, TrackingEvent
from apps.media.titles import downgrade_titles, migrate_titles
from apps.providers.models import ProviderConfig
from apps.providers.titles import original_title, original_title_source
from apps.providers.types import ProviderSearchResult, ProviderSearchResults

FIXTURE = json.loads(Path(__file__).with_name("catalog_titles.fixture.json").read_text())


class TitlePolicyTests(SimpleTestCase):
    def test_only_explicit_provider_fields_are_original_titles(self):
        for case in FIXTURE:
            with self.subTest(provider=case["provider"], media_type=case["media_type"]):
                self.assertEqual(original_title(case["provider"], case["media_type"], case["raw"]), case["original_title"])
        self.assertIsNone(original_title("tmdb", "movie", {"original_name": "TV title"}))
        self.assertIsNone(original_title("tmdb", "tv", {"original_title": "Film title"}))
        self.assertIsNone(original_title("naver-books", "book", {"author": "Writer", "title": "Book"}))

    def test_unknown_is_distinct_from_missing_or_malformed_source(self):
        for value in (None, "", "  "):
            self.assertEqual(original_title_source("anilist", "anime", {"title": {"native": value}}), (None, True))
        for raw in ({}, {"title": []}, {"title": {"native": 1}}, {"title": {"native": "a" * 256}}):
            self.assertEqual(original_title_source("anilist", "anime", raw), (None, False))
        self.assertEqual(original_title("anilist", "manga", {"title": {"native": " 原題 "}}), "原題")

    def test_legacy_text_is_preserved_and_each_domain_accepts_the_other_version(self):
        before = {"raw": {"author": "Writer"}, "unrelated": {"kept": True}}
        original, metadata, status = migrate_titles("yes24", "book", "Writer", before)
        self.assertEqual((original, status), ("", "preserved"))
        # The old display line is no longer shown; it stays in legacy for a rollback.
        self.assertEqual(metadata["legacy"], {"original_title": "Writer", "display_subtitle": "Writer"})
        self.assertNotIn("display_subtitle", metadata)
        self.assertEqual(before, {"raw": {"author": "Writer"}, "unrelated": {"kept": True}})
        metadata, _ = migrate_credits("yes24", "book", metadata)
        self.assertEqual(metadata["contract_versions"], {"titles": 2, "credits": 1})
        self.assertEqual(migrate_titles("yes24", "book", original, metadata), (original, metadata, "current"))
        for provider in ("", "manual"):
            self.assertEqual(migrate_titles(provider, "book", "Manual original", {})[0], "Manual original")

    def test_version_one_moves_the_display_line_to_legacy_and_back(self):
        stored = {"contract_versions": {"titles": 1}, "display_subtitle": "Writer", "raw": {}}
        original, metadata, status = migrate_titles("yes24", "book", "", stored)
        self.assertEqual((original, status, metadata["contract_versions"]["titles"]), ("", "converted", 2))
        self.assertEqual((metadata["legacy"], "display_subtitle" in metadata), ({"display_subtitle": "Writer"}, False))
        self.assertEqual(downgrade_titles(metadata), stored)
        # An empty line leaves nothing behind.
        _, empty, _ = migrate_titles("anilist", "anime", "原題", {"contract_versions": {"titles": 1}, "display_subtitle": ""})
        self.assertNotIn("legacy", empty)

    def test_conflicting_legacy_text_and_invalid_pending_state_are_rejected(self):
        metadata = {"legacy": {"original_title": "First legacy value"}}
        with self.assertRaises(ValueError):
            migrate_titles("yes24", "book", "Different legacy value", metadata)
        self.assertEqual(metadata["legacy"]["original_title"], "First legacy value")
        with self.assertRaises(ValueError):
            migrate_titles("anilist", "anime", "", {"contract_versions": {"titles": 1}, "original_title_pending": "false"})


class TitlePersistenceTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="title-owner")
        self.other = get_user_model().objects.create_user(username="title-other")
        self.client.force_login(self.user)
        for case in FIXTURE:
            key = case["provider"]
            media_types = ["movie", "tv"] if key == "tmdb" else [case["media_type"]]
            ProviderConfig.objects.update_or_create(provider_key=key, defaults={"display_name": key, "media_types": media_types, "enabled": True})

    def add(self, payload, url="/api/media/library"):
        body = seed_request(payload) if url.endswith("/items") else addition_request(payload)
        return self.client.post(url, data=json.dumps(body), content_type="application/json")

    def test_search_detail_and_saved_api_use_the_same_title_policy(self):
        for index, case in enumerate(FIXTURE, start=1):
            with self.subTest(provider=case["provider"], media_type=case["media_type"]):
                provider, media_type, raw = case["provider"], case["media_type"], case["raw"]
                search_result = ProviderSearchResult(provider, provider, str(index), media_type, "Title", raw=raw)
                with patch("apps.media.api_routes.catalog.providers_search.search_enabled_providers", return_value=(ProviderSearchResults([search_result]), [], False)):
                    search = self.client.get("/api/media/search", {"query": "Title", "media_type": media_type})
                self.assertEqual(search.status_code, 200, search.content)
                self.assertEqual(search.json()["results"][0]["original_title"], case["original_title"])
                self.assertNotIn("subtitle", search.json()["results"][0])
                with patch("apps.providers.search.fetch_provider_detail", return_value=raw):
                    detail = self.client.get("/api/media/catalog/detail", {"provider_key": provider, "provider_id": str(index), "media_type": media_type})
                self.assertEqual(detail.status_code, 200, detail.content)
                self.assertEqual(detail.json()["original_title"], case["original_title"])
                # Both request-level title claims and native-looking raw are untrusted.
                payload = {"provider_key": provider, "provider_id": str(index), "media_type": media_type, "title": "Title", "original_title": "Forged", "raw": {**raw, "original_title": "Forged", "original_name": "Forged", "title": {"native": "Forged"}}}
                with patch("apps.media.library_service.fetch_provider_detail", return_value=raw), patch("apps.media.api_routes.library.fetch_structure", return_value={"groups": []}):
                    response = self.add(payload)
                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(response.json()["item"]["original_title"], case["original_title"])
                media = MediaItem.objects.get(pk=response.json()["media_id"])
                self.assertEqual(media.original_title, case["original_title"] or "")
                self.assertNotIn("display_subtitle", media.metadata)
                self.assertEqual(media.metadata["contract_versions"]["titles"], 2)

    def test_failed_add_keeps_the_seed_and_retries_trusted_title_enrichment(self):
        payload = {"provider_key": "anilist", "provider_id": "20", "media_type": "anime", "title": "Seed"}
        with patch("apps.media.library_service.fetch_provider_detail", side_effect=ValueError("offline")):
            response = self.add(payload)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(response.json()["item"]["original_title"])
        media = MediaItem.objects.get(pk=response.json()["media_id"])
        self.assertTrue(media.metadata["original_title_pending"])
        self.assertEqual((media.title, media.primary_provider_id), ("Seed", "20"))
        with patch("apps.media.library_service.fetch_provider_detail", return_value={"title": {"native": "原題"}}) as fetch:
            detail, observed = fetch_add_detail(media_seed(**payload))
        fetch.assert_called_once()
        with transaction.atomic():
            upsert_media_from_add_payload(media_seed(**payload), trusted_detail=detail, observed_updated_at=observed)
        media.refresh_from_db()
        self.assertEqual(media.original_title, "原題")
        self.assertNotIn("original_title_pending", media.metadata)

    def test_empty_or_invalid_refresh_keeps_verified_titles_and_partial_fetches_back_off(self):
        media = MediaItem.objects.create(title="Title", media_type="anime", primary_provider="anilist", primary_provider_id="21", original_title="原題", metadata={"contract_versions": {"titles": 1}})
        for raw in ({"description": "Updated"}, {"title": {"native": None}}, {"title": {"native": ""}}, {"title": {"native": 123}}):
            update_media_from_detail(media, raw)
            media.refresh_from_db()
            self.assertEqual(media.original_title, "原題")
        media.original_title = ""
        media.metadata["original_title_pending"] = True
        media.save(update_fields=["original_title", "metadata"])
        update_media_from_detail(media, {"description": "Partial response"})
        media.refresh_from_db()
        self.assertTrue(media.metadata["original_title_pending"])
        self.assertGreater(media.detail_refresh_due_at, timezone.now())
        self.assertFalse(needs_detail_enrichment(media))
        update_media_from_detail(media, {"title": {"native": None}})
        media.refresh_from_db()
        self.assertNotIn("original_title_pending", media.metadata)
        self.assertNotIn("detail_refresh_failed_at", media.metadata)

    def test_late_add_or_refresh_cannot_replace_a_newer_title(self):
        media = MediaItem.objects.create(title="Title", media_type="anime", primary_provider="anilist", primary_provider_id="22", metadata={"contract_versions": {"titles": 1}})
        stale = MediaItem.objects.get(pk=media.pk)
        update_media_from_detail(media, {"title": {"native": "New title"}})
        with self.assertRaises(MediaDetailConflict):
            update_media_from_detail(stale, {"title": {"native": "Old title"}})
        with transaction.atomic():
            upsert_media_from_add_payload(media_seed(provider_key="anilist", provider_id="22", media_type="anime", title="Title"), trusted_detail={"title": {"native": "Old title"}}, observed_updated_at=stale.updated_at)
        media.refresh_from_db()
        self.assertEqual(media.original_title, "New title")

    def test_checked_unknown_title_stays_resolved_after_a_partial_refresh(self):
        media = MediaItem.objects.create(title="Title", media_type="anime", primary_provider="anilist", primary_provider_id="26")
        update_media_from_detail(media, {"title": {"native": None}})
        update_media_from_detail(media, {"description": "Only the description changed"})
        media.refresh_from_db()
        self.assertEqual(media.original_title, "")
        self.assertNotIn("original_title_pending", media.metadata)
        self.assertFalse(needs_detail_enrichment(media))

    def test_list_items_give_titles_without_a_display_line_for_catalog_and_library_items(self):
        media_list = MediaList.objects.create(user=self.user, title="Books")
        payload = {"provider_key": "yes24", "provider_id": "23", "media_type": "book", "title": "Book"}
        response = self.add(payload, f"/api/media/lists/{media_list.pk}/items")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertNotIn("subtitle", response.json()["items"][0])
        self.assertIsNone(response.json()["items"][0]["original_title"])
        media = MediaItem.objects.get(pk=response.json()["items"][0]["id"])
        TrackingEntry.objects.create(user=self.user, media=media)
        response = self.client.get(f"/api/media/lists/{media_list.pk}")
        self.assertNotIn("subtitle", response.json()["items"][0])
        self.assertIsNone(response.json()["items"][0]["original_title"])

    def test_old_credits_only_browser_contract_is_rejected_before_fetch(self):
        client = BareClient()
        client.force_login(self.user)
        with patch("apps.providers.search.fetch_provider_detail") as fetch:
            response = client.get("/api/media/catalog/detail", {"provider_key": "anilist", "provider_id": "1", "media_type": "anime"}, HTTP_X_PLOT_CATALOG_CONTRACT="credits-1")
        self.assertEqual(response.status_code, 409)
        fetch.assert_not_called()

    def test_backup_export_and_older_versions_preserve_unverified_text_without_overwriting_shared_media(self):
        media = MediaItem.objects.create(title="Book", media_type="book", primary_provider="yes24", primary_provider_id="24", original_title="Writer", metadata={"raw": {"author": "Writer"}})
        TrackingEntry.objects.create(user=self.user, media=media)
        document = export_user_data(self.user)
        self.assertEqual(document["media"][0]["original_title"], "")
        self.assertEqual(document["media"][0]["metadata"]["legacy"]["original_title"], "Writer")
        media.refresh_from_db()
        self.assertEqual(media.original_title, "Writer")  # Export is read-only.
        ProviderConfig.objects.filter(provider_key="yes24").update(enabled=False)
        for version in (1, 2):
            old = copy.deepcopy(document)
            old["version"] = version
            old["media"][0].update(primary_provider_id=f"restored-{version}", slug=f"restored-{version}", original_title="Writer")
            old["media"][0]["metadata"]["contract_versions"].pop("titles")
            with patch("apps.providers.search.fetch_provider_detail", side_effect=AssertionError("No provider calls on restore")):
                import_user_data(self.other, old, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)
            restored = MediaItem.objects.get(primary_provider_id=f"restored-{version}")
            self.assertEqual(restored.original_title, "")
            legacy = restored.metadata["legacy"]
            self.assertEqual((legacy["original_title"], legacy["display_subtitle"]), ("Writer", "Writer"))
        import_user_data(self.other, document, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)
        media.refresh_from_db()
        self.assertEqual(media.original_title, "Writer")

    def test_unknown_title_contract_version_rejects_the_backup_before_writes(self):
        media = MediaItem.objects.create(title="Book", media_type="book", primary_provider="manual", original_title="Manual original")
        TrackingEntry.objects.create(user=self.user, media=media)
        document = export_user_data(self.user)
        document["media"][0]["metadata"]["contract_versions"]["titles"] = 3
        with self.assertRaises(HttpError):
            validate_backup_document(document)
        self.assertFalse(TrackingEntry.objects.filter(user=self.other).exists())

    def test_version_one_backup_restores_the_verified_column_without_reinterpreting_raw(self):
        media = MediaItem.objects.create(title="Anime", media_type="anime", primary_provider="anilist", primary_provider_id="27", original_title="原題", metadata={"contract_versions": {"titles": 1}, "display_subtitle": "Display", "raw": {"title": {"native": None}}})
        TrackingEntry.objects.create(user=self.user, media=media)
        document = export_user_data(self.user)
        document["media"][0].update(primary_provider_id="restored-27", slug="restored-27")
        ProviderConfig.objects.filter(provider_key="anilist").update(enabled=False)
        import_user_data(self.other, document, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)
        restored = MediaItem.objects.get(primary_provider_id="restored-27")
        self.assertEqual(restored.original_title, "原題")
        self.assertEqual((restored.metadata["legacy"]["display_subtitle"], restored.metadata["contract_versions"]["titles"]), ("Display", 2))

    def test_backfill_is_dry_by_default_idempotent_and_does_not_edit_timestamps_or_tracking(self):
        media = MediaItem.objects.create(title="Book", media_type="book", primary_provider="yes24", primary_provider_id="25", original_title="Writer", metadata={"raw": {"author": "Writer"}, "normalized": {"page_count": 300}})
        entry = TrackingEntry.objects.create(user=self.user, media=media, progress=20, total=300, notes="Keep notes")
        before = (media.slug, media.updated_at, entry.updated_at)
        out = io.StringIO()
        with patch("apps.providers.search.fetch_provider_detail", side_effect=AssertionError("No external calls")):
            call_command("backfill_titles", stdout=out)
            media.refresh_from_db()
            self.assertEqual(media.original_title, "Writer")
            self.assertIn("unverified=1", out.getvalue())
            call_command("backfill_titles", apply=True, batch=1, stdout=io.StringIO())
            media.refresh_from_db()
            stored = copy.deepcopy(media.metadata)
            call_command("backfill_titles", apply=True, stdout=io.StringIO())
        media.refresh_from_db()
        entry.refresh_from_db()
        self.assertEqual(media.original_title, "")
        self.assertEqual(media.metadata, stored)
        self.assertEqual((media.slug, media.updated_at, entry.updated_at), before)
        self.assertEqual((entry.progress, entry.total, entry.notes), (20, 300, "Keep notes"))
        self.assertFalse(TrackingEvent.objects.exists())

    def test_a_tmdb_title_is_stored_without_the_original_title_it_repeats(self):
        movie = MediaItem.objects.create(
            media_type="movie", title="'밤의 항구' - Night Harbor", original_title="Night Harbor", primary_provider="tmdb", primary_provider_id="72",
        )
        self.assertEqual((movie.title, MediaItem.objects.get(pk=movie.pk).title), ("밤의 항구", "밤의 항구"))
        # The original title can come later, as a refresh fills it in; saving it cleans the title too.
        later = MediaItem.objects.create(media_type="movie", title="새벽 정류장 - Dawn Stop", primary_provider="tmdb", primary_provider_id="73")
        self.assertEqual(later.title, "새벽 정류장 - Dawn Stop")
        later.original_title = "Dawn Stop"
        later.save(update_fields=["original_title"])
        self.assertEqual(MediaItem.objects.get(pk=later.pk).title, "새벽 정류장")
        # Other providers keep their titles as they are.
        other = MediaItem.objects.create(media_type="anime", title="'Quoted' - Kept", original_title="Kept", primary_provider="anilist", primary_provider_id="74")
        self.assertEqual(other.title, "'Quoted' - Kept")

    def test_a_stored_tmdb_title_is_not_cleaned_again_on_later_saves(self):
        # Cleaning takes off one repeated original title or one pair of quotes, so a title keeps whatever
        # it still has after that, however often the work is saved.
        movie = MediaItem.objects.create(media_type="movie", title="항구 - Harbor - Harbor", original_title="Harbor", primary_provider="tmdb", primary_provider_id="75")
        quoted = MediaItem.objects.create(media_type="movie", title="\"'정류장'\"", original_title="Stop", primary_provider="tmdb", primary_provider_id="76")
        self.assertEqual((movie.title, quoted.title), ("항구 - Harbor", "'정류장'"))
        for media in (movie, quoted, MediaItem.objects.get(pk=movie.pk), MediaItem.objects.get(pk=quoted.pk)):
            media.save()
            media.save(update_fields=["title", "original_title"])
        movie.refresh_from_db()
        movie.save()
        self.assertEqual(MediaItem.objects.get(pk=movie.pk).title, "항구 - Harbor")
        self.assertEqual(MediaItem.objects.get(pk=quoted.pk).title, "'정류장'")
        # A title the provider gives again is new input and is cleaned once.
        movie.title = "부두 - Harbor"
        movie.save()
        self.assertEqual(MediaItem.objects.get(pk=movie.pk).title, "부두")


class TitlesMigrationTests(TransactionTestCase):
    def test_startup_migrates_title_evidence_and_rollback_restores_previous_titles(self):
        previous = ("media", "0038_backfill_credits")
        current = ("media", "0039_backfill_titles")
        executor = MigrationExecutor(connection)
        executor.migrate([previous])
        OldMedia = executor.loader.project_state([previous]).apps.get_model("media", "MediaItem")
        book = OldMedia.objects.create(title="Book", slug="legacy-book", media_type="book", primary_provider="yes24", original_title="Writer", metadata=set_credits({"raw": {"author": "Writer"}}, None))
        anime = OldMedia.objects.create(title="Anime", slug="legacy-anime", media_type="anime", primary_provider="anilist", original_title="Display text", metadata=set_credits({"raw": {"title": {"native": "原題"}}}, None))
        cases = [(book, ""), (anime, "原題")]
        for index, (provider, media_type, raw, expected) in enumerate((
            ("anilist", "anime", {"title": {"native": "原題"}}, "原題"),
            ("tmdb", "movie", {"original_title": "Original movie"}, "Original movie"),
            ("tmdb", "tv", {"original_name": "Original series"}, "Original series"),
        )):
            old = OldMedia.objects.create(title="Blank original", slug=f"blank-original-{index}", media_type=media_type, primary_provider=provider, original_title="", metadata=set_credits({"raw": raw}, None))
            cases.append((old, expected))
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([current])
            # Read with the model of that state; later migrations add columns the database lacks yet.
            CurrentMedia = executor.loader.project_state([current]).apps.get_model("media", "MediaItem")
            for old, expected in cases:
                migrated = CurrentMedia.objects.get(pk=old.pk)
                self.assertEqual(migrated.original_title, expected)
                self.assertEqual(migrated.updated_at, old.updated_at)
                # The migration reads titles with the current code, which keeps the old display line in legacy.
                self.assertEqual(migrated.metadata.get("legacy", {}).get("display_subtitle", ""), old.original_title)
                self.assertEqual(migrated.metadata["contract_versions"], {"credits": 1, "titles": 2})
            executor = MigrationExecutor(connection)
            executor.migrate([previous])
            for old, _ in cases:
                restored = OldMedia.objects.get(pk=old.pk)
                self.assertEqual(restored.original_title, old.original_title)
                self.assertEqual(restored.updated_at, old.updated_at)
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())


    def test_startup_cleans_tmdb_titles_stored_before_titles_were_cleaned_on_save(self):
        previous = ("media", "0049_media_external_url")
        current = ("media", "0050_clean_stored_tmdb_titles")
        executor = MigrationExecutor(connection)
        executor.migrate([previous])
        OldMedia = executor.loader.project_state([previous]).apps.get_model("media", "MediaItem")
        cases = [
            (OldMedia.objects.create(title="밤의 항구 - Night Harbor", original_title="Night Harbor", slug="stored-repeat", media_type="movie", primary_provider="tmdb", primary_provider_id="80"), "밤의 항구"),
            (OldMedia.objects.create(title="'새벽 정류장'", original_title="", slug="stored-quoted", media_type="tv", primary_provider="tmdb", primary_provider_id="81"), "새벽 정류장"),
            (OldMedia.objects.create(title="항구 - Harbor", original_title="Harbor", slug="stored-clean", media_type="movie", primary_provider="tmdb", primary_provider_id="82"), "항구"),
            (OldMedia.objects.create(title="부두", original_title="Pier", slug="stored-kept", media_type="movie", primary_provider="tmdb", primary_provider_id="83"), "부두"),
            (OldMedia.objects.create(title="'Quoted' - Kept", original_title="Kept", slug="stored-other", media_type="anime", primary_provider="anilist", primary_provider_id="84"), "'Quoted' - Kept"),
        ]
        try:
            executor = MigrationExecutor(connection)
            executor.migrate([current])
            CurrentMedia = executor.loader.project_state([current]).apps.get_model("media", "MediaItem")
            for old, expected in cases:
                migrated = CurrentMedia.objects.get(pk=old.pk)
                self.assertEqual((migrated.title, migrated.updated_at), (expected, old.updated_at))
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())
