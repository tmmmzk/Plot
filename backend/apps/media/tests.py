import json
from datetime import datetime, timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import IntegrityError, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import Client, TestCase, TransactionTestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.core.models import get_user_preferences
from apps.providers.cache import search_cache_namespace
from apps.providers.discover import DiscoverSection
from apps.providers.models import ProviderConfig
from apps.providers.types import (
    ProviderSearchResult,
    ProviderSearchResults,
    SearchCacheError,
)

from .activity import activity_counts_by_day
from .metadata import refresh_due_media_details
from .models import (
    EpisodeWatch,
    MediaItem,
    MediaStructureSnapshot,
    TrackingEntry,
    TrackingEvent,
)
from .tracking import create_tracking_entry
from .tracking_schemas import TrackingEntryCreateIn


@override_settings(PLOT_IMAGE_ALLOWED_HOSTS=["example.com"])
class MediaApiTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = get_user_model().objects.create_user(username="media-user", password="Strong-pass-123")
        self.other_user = get_user_model().objects.create_user(username="other-user", password="Strong-pass-123")
        self.provider, _ = ProviderConfig.objects.update_or_create(
            provider_key="open-library",
            defaults={
                "display_name": "Open Library",
                "enabled": True,
                "media_types": ["book"],
                "capabilities": ["search", "details"],
                "settings": {"locale": "en"},
            },
        )
        self.media = MediaItem.objects.create(
            media_type="book",
            title="A Book",
            primary_provider="open-library",
            primary_provider_id="/works/OL1W",
            metadata={"raw": {"author_name": ["Writer"], "number_of_pages_median": 300}},
        )
        self.entry = TrackingEntry.objects.create(user=self.user, media=self.media, status="in_progress", progress=12)
        self.client = Client(enforce_csrf_checks=True)
        self.client.force_login(self.user)
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value

    def patch_entry(self, payload: dict):
        return self.client.patch(
            f"/api/media/library/{self.entry.id}",
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def add_entry(self, payload: dict):
        return self.client.post(
            "/api/media/library",
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def post_json(self, path: str, payload: dict):
        return self.client.post(
            path,
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    @patch("apps.providers.search.fetch_provider_detail")
    def test_book_detail_enriches_edition_and_syncs_page_total(self, fetch_detail):
        fetch_detail.return_value = {
            "_work": {"title": "A Book", "description": {"value": "Description"}, "subjects": ["Fiction"]},
            "_edition": {
                "title": "A Book",
                "number_of_pages": 321,
                "publishers": ["Publisher"],
                "publish_date": "2022",
                "isbn_13": ["9780000000001"],
            },
        }
        response = self.client.get(f"/api/media/library/{self.entry.id}")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["page_count"], 321)
        self.assertEqual(payload["total"], 321)
        self.assertEqual(payload["progress_unit"], "page")
        self.assertEqual(payload["creators"], ["Writer"])
        self.assertEqual(payload["publishers"], ["Publisher"])

        self.entry.refresh_from_db()
        self.assertEqual(self.entry.total, 321)
        self.assertIn("detail_refreshed_at", self.entry.media.metadata)

    @override_settings(PLOT_METADATA_RETRY_SECONDS=300)
    @patch("apps.providers.search.fetch_provider_detail", return_value={})
    def test_failed_detail_refresh_uses_retry_cooldown(self, fetch_detail):
        first = self.client.get(f"/api/media/library/{self.entry.id}")
        second = self.client.get(f"/api/media/library/{self.entry.id}")
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(fetch_detail.call_count, 1)
        self.media.refresh_from_db()
        self.assertIn("detail_refresh_failed_at", self.media.metadata)

    def test_entries_are_isolated_per_user(self):
        other_client = Client()
        other_client.force_login(self.other_user)
        response = other_client.get(f"/api/media/library/{self.entry.id}")
        self.assertEqual(response.status_code, 404)

    @patch("apps.providers.search.fetch_provider_detail", return_value={})
    def test_library_item_can_be_opened_by_stable_slug(self, fetch_detail):
        second = TrackingEntry.objects.create(
            user=self.user,
            media=self.media,
            playthrough=2,
            status="completed",
        )

        response = self.client.get(f"/api/media/library/by-slug/book/{self.media.slug}")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["id"], second.id)
        self.assertEqual(response.json()["slug"], "a-book")

        other_client = Client()
        other_client.force_login(self.other_user)
        self.assertEqual(
            other_client.get(f"/api/media/library/by-slug/book/{self.media.slug}").status_code,
            404,
        )

    def test_media_slugs_are_readable_and_unique_within_a_media_type(self):
        same_title = MediaItem.objects.create(
            media_type="book",
            title="A Book",
            release_year=2024,
            primary_provider="open-library",
            primary_provider_id="/works/OL2W",
        )
        other_type = MediaItem.objects.create(media_type="movie", title="A Book")

        self.assertEqual(self.media.slug, "a-book")
        self.assertEqual(same_title.slug, "a-book-2024")
        self.assertEqual(other_type.slug, "a-book")

    def test_existing_shared_media_is_not_overwritten_by_add_payload(self):
        response = self.add_entry(
            {
                "provider_key": "open-library",
                "provider_id": "/works/OL1W",
                "media_type": "book",
                "title": "Tampered title",
                "poster_url": "https://example.com/tampered.jpg",
                "raw": {"author_name": ["Someone else"], "number_of_pages_median": 1},
            }
        )
        self.assertEqual(response.status_code, 200)
        self.media.refresh_from_db()
        self.assertEqual(self.media.title, "A Book")
        self.assertEqual(self.media.metadata["raw"]["author_name"], ["Writer"])
        self.assertEqual(self.media.metadata["raw"]["number_of_pages_median"], 300)

    def test_provider_ids_are_scoped_by_media_type(self):
        ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={
                "display_name": "TMDB",
                "enabled": True,
                "media_types": ["movie", "tv"],
                "capabilities": ["search", "details"],
            },
        )
        base = {
            "provider_key": "tmdb",
            "provider_id": "42",
            "poster_url": "https://example.com/poster.jpg",
            "raw": {},
        }
        movie = self.add_entry({**base, "media_type": "movie", "title": "A Movie"})
        television = self.add_entry({**base, "media_type": "tv", "title": "A Series"})
        self.assertEqual(movie.status_code, 200)
        self.assertEqual(television.status_code, 200)
        self.assertNotEqual(movie.json()["media_id"], television.json()["media_id"])
        self.assertEqual(MediaItem.objects.filter(primary_provider="tmdb", primary_provider_id="42").count(), 2)

    def test_add_rejects_invalid_year_and_url(self):
        base = {
            "provider_key": "open-library",
            "provider_id": "/works/OL2W",
            "media_type": "book",
            "title": "Another Book",
            "raw": {},
        }
        self.assertEqual(self.add_entry({**base, "year": -1}).status_code, 400)
        self.assertEqual(self.add_entry({**base, "poster_url": "javascript:alert(1)"}).status_code, 400)

    def test_tracking_validation_rejects_invalid_ranges(self):
        response = self.patch_entry({"score": float("nan")})
        self.assertEqual(response.status_code, 400)

        response = self.patch_entry({"total": 10, "progress": 50})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["progress"], 10)

        response = self.patch_entry({"status": "completed", "total": 24, "progress": 5})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["progress"], 24)

        response = self.patch_entry({"started_on": "2025-02-02", "finished_on": "2025-01-01"})
        self.assertEqual(response.status_code, 400)

    def test_tracking_patch_rejects_null_for_nonnullable_fields(self):
        for field in ("progress", "repeats", "started_on_unknown", "finished_on_unknown", "notes"):
            with self.subTest(field=field):
                response = self.patch_entry({field: None})
                self.assertEqual(response.status_code, 400)

    def test_unknown_dates_are_persisted_and_block_automatic_dates(self):
        response = self.patch_entry(
            {
                "status": "completed",
                "started_on_unknown": True,
                "finished_on_unknown": True,
            }
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["started_on_unknown"])
        self.assertTrue(response.json()["finished_on_unknown"])
        self.assertIsNone(response.json()["started_on"])
        self.assertIsNone(response.json()["finished_on"])

    @patch("apps.media.structures.fetch_provider_structure")
    def test_structure_endpoint_is_scoped_to_the_users_entry(self, fetch_structure):
        fetch_structure.return_value = {
            "kind": "editions",
            "provider": "open-library",
            "selected_group": "",
            "groups": [],
            "items": [],
            "related": [],
        }
        response = self.client.get(f"/api/media/library/{self.entry.id}/structure")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["kind"], "editions")
        cached = self.client.get(f"/api/media/library/{self.entry.id}/structure")
        self.assertEqual(cached.status_code, 200)
        self.assertEqual(fetch_structure.call_count, 1)
        self.assertTrue(MediaStructureSnapshot.objects.filter(media=self.media, group_key="").exists())

        other_client = Client()
        other_client.force_login(self.other_user)
        self.assertEqual(other_client.get(f"/api/media/library/{self.entry.id}/structure").status_code, 404)

    @patch("apps.media.structures.fetch_provider_structure")
    def test_structure_batch_combines_entries_and_keeps_user_scope(self, fetch_structure):
        structure = {
            "kind": "series",
            "provider": "open-library",
            "selected_group": "",
            "groups": [],
            "items": [{"id": "edition-1"}],
            "related": [{"id": "related-1"}],
        }
        second_media = MediaItem.objects.create(
            media_type="book",
            title="Second Book",
            primary_provider="open-library",
            primary_provider_id="/works/OL2W",
        )
        second_entry = TrackingEntry.objects.create(user=self.user, media=second_media)
        foreign_entry = TrackingEntry.objects.create(user=self.other_user, media=second_media)
        MediaStructureSnapshot.objects.create(media=self.media, payload=structure)
        MediaStructureSnapshot.objects.create(media=second_media, payload=structure)

        response = self.client.get(
            f"/api/media/library/structures?entry_ids={self.entry.id},{second_entry.id},{foreign_entry.id}"
        )

        self.assertEqual(response.status_code, 200)
        results = response.json()["results"]
        self.assertEqual([result["entry_id"] for result in results], [self.entry.id, second_entry.id, foreign_entry.id])
        self.assertEqual(results[0]["structure"]["kind"], "series")
        self.assertEqual(results[1]["structure"]["kind"], "series")
        self.assertEqual(results[0]["structure"]["items"], [])
        self.assertEqual(results[0]["structure"]["related"], [])
        self.assertEqual(results[2]["error"], "작품을 찾지 못했습니다")
        fetch_structure.assert_not_called()

    @patch("apps.media.structures.fetch_provider_structure")
    def test_structure_batch_does_not_hydrate_missing_snapshots(self, fetch_structure):
        response = self.client.get(f"/api/media/library/structures?entry_ids={self.entry.id}")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["results"][0]["structure"]["kind"], "none")
        fetch_structure.assert_not_called()

    @patch("apps.media.structures.fetch_provider_structure")
    def test_tv_season_trackings_are_attached_to_new_parent_records(self, fetch_structure):
        tv = MediaItem.objects.create(
            media_type="tv",
            title="A Series",
            primary_provider="tmdb",
            primary_provider_id="77",
        )
        parent = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            status="in_progress",
            progress=3,
            total=18,
        )
        fetch_structure.return_value = {
            "kind": "episodes",
            "provider": "tmdb",
            "selected_group": "2",
            "groups": [
                {
                    "id": "2",
                    "title": "시즌 2",
                    "number": 2,
                    "item_count": 8,
                    "release_date": "2025-01-01",
                    "poster_url": "https://example.com/season-2.jpg",
                }
            ],
            "items": [],
            "related": [],
        }

        created = self.post_json(
            f"/api/media/library/{parent.id}/seasons/2/trackings",
            {"status": "in_progress", "progress": 3},
        )
        self.assertEqual(created.status_code, 200)
        self.assertEqual(created.json()["season_number"], 2)
        self.assertEqual(created.json()["season_title"], "시즌 2")
        self.assertEqual(created.json()["total"], 8)
        self.assertEqual(created.json()["playthrough"], 1)
        first_parent = TrackingEntry.objects.get(id=created.json()["parent_entry_id"])
        self.assertNotEqual(first_parent.id, parent.id)

        repeated = self.post_json(
            f"/api/media/library/{created.json()['id']}/trackings",
            {"status": "completed", "progress": 1},
        )
        self.assertEqual(repeated.status_code, 200)
        self.assertEqual(repeated.json()["season_number"], 2)
        self.assertEqual(repeated.json()["playthrough"], 2)
        self.assertEqual(repeated.json()["progress"], 8)

        parent.refresh_from_db()
        self.assertEqual(parent.playthrough, 1)
        self.assertEqual(parent.status, "in_progress")
        self.assertEqual(parent.progress, 3)
        second_parent = TrackingEntry.objects.get(
            id=repeated.json()["parent_entry_id"],
        )
        self.assertNotEqual(second_parent.id, first_parent.id)
        self.assertEqual(second_parent.status, "completed")
        self.assertEqual(second_parent.progress, 8)
        self.assertIsNone(second_parent.score)
        self.assertEqual(
            TrackingEntry.objects.filter(user=self.user, media=tv, season_number=2).count(),
            2,
        )

        deleted = self.client.delete(
            f"/api/media/library/{repeated.json()['id']}",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(deleted.status_code, 200)
        self.assertFalse(TrackingEntry.objects.filter(id=second_parent.id).exists())

    def test_tv_parent_cannot_create_a_tracking_without_selecting_a_season(self):
        tv = MediaItem.objects.create(media_type="tv", title="Season Required TV")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned")

        response = self.post_json(
            f"/api/media/library/{parent.id}/trackings",
            {"status": "completed"},
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            TrackingEntry.objects.filter(user=self.user, media=tv, season_number__isnull=True).count(),
            1,
        )

    def test_deleting_tv_parent_playthrough_deletes_only_matching_season_records(self):
        tv = MediaItem.objects.create(media_type="tv", title="Delete Parent Playthrough TV")
        parent_one = TrackingEntry.objects.create(user=self.user, media=tv, playthrough=1)
        parent_two = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            playthrough=2,
        )
        season_one = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            parent_entry=parent_one,
            season_number=1,
            playthrough=1,
        )
        season_two = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            parent_entry=parent_two,
            season_number=1,
            playthrough=2,
        )

        response = self.client.delete(
            f"/api/media/library/{parent_two.id}",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(response.status_code, 200)
        self.assertTrue(TrackingEntry.objects.filter(id=parent_one.id).exists())
        self.assertTrue(TrackingEntry.objects.filter(id=season_one.id).exists())
        self.assertFalse(TrackingEntry.objects.filter(id=parent_two.id).exists())
        self.assertFalse(TrackingEntry.objects.filter(id=season_two.id).exists())

    @patch("apps.media.structures.fetch_provider_structure")
    def test_adding_tv_creates_only_a_synced_season_one_tracking(self, fetch_structure):
        ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={
                "display_name": "TMDB",
                "enabled": True,
                "media_types": ["movie", "tv"],
                "capabilities": ["search", "details"],
                "settings": {"locale": "ko-KR"},
            },
        )
        fetch_structure.return_value = {
            "kind": "episodes",
            "provider": "tmdb",
            "selected_group": "1",
            "groups": [
                {"id": "1", "number": 1, "title": "시즌 1", "item_count": 8, "poster_url": ""},
                {"id": "2", "number": 2, "title": "시즌 2", "item_count": 10, "poster_url": ""},
            ],
            "items": [],
            "related": [],
        }

        response = self.add_entry(
            {
                "provider_key": "tmdb",
                "provider_id": "501",
                "media_type": "tv",
                "title": "Synced TV",
                "status": "in_progress",
                "progress": 3,
            }
        )

        self.assertEqual(response.status_code, 200)
        parent = TrackingEntry.objects.get(id=response.json()["id"])
        season = TrackingEntry.objects.get(user=self.user, media=parent.media, season_number=1)
        self.assertEqual(season.status, "in_progress")
        self.assertEqual(float(season.progress), 3)
        self.assertEqual(season.total, 8)
        initial_watches = list(season.episode_watches.order_by("episode_number"))
        self.assertEqual([watch.episode_number for watch in initial_watches], [1, 2, 3])
        self.assertTrue(all(watch.watched_at_unknown for watch in initial_watches))
        self.assertFalse(TrackingEntry.objects.filter(user=self.user, media=parent.media, season_number=2).exists())

    @patch("apps.media.structures.fetch_provider_structure")
    def test_tv_notes_and_score_do_not_load_provider_structure(self, fetch_structure):
        self.media.media_type = "tv"
        self.media.save(update_fields=["media_type"])
        response = self.patch_entry({
            "notes": "메모", "score": 8,
            "status": self.entry.status, "progress": float(self.entry.progress),
        })
        self.assertEqual(response.status_code, 200)
        self.entry.refresh_from_db()
        self.assertEqual(self.entry.notes, "메모")
        self.assertEqual(self.entry.score, 8)
        fetch_structure.assert_not_called()

    @patch("apps.media.structures.fetch_provider_structure")
    def test_tv_readd_preserves_current_structure_and_group_snapshots(self, fetch_structure):
        self.test_adding_tv_creates_only_a_synced_season_one_tracking()
        media = MediaItem.objects.get(primary_provider="tmdb", primary_provider_id="501")
        media.metadata = {**media.metadata, "detail_refreshed_at": "new-revision"}
        media.save()
        latest = {"groups": [{"id": "1", "number": 1, "item_count": 15}]}
        MediaStructureSnapshot.objects.update_or_create(
            media=media, group_key="", defaults={"payload": latest, "revision": "new-revision"},
        )
        MediaStructureSnapshot.objects.create(media=media, group_key="2", payload={"items": []}, revision="new-revision")
        response = self.add_entry({"provider_key": "tmdb", "provider_id": "501", "media_type": "tv", "title": media.title})
        self.assertEqual(response.status_code, 200)
        fetch_structure.assert_not_called()
        self.assertEqual(MediaStructureSnapshot.objects.get(media=media, group_key="").payload, latest)
        self.assertTrue(MediaStructureSnapshot.objects.filter(media=media, group_key="2").exists())
        self.assertEqual(TrackingEntry.objects.filter(media=media, season_number=1).latest("id").total, 15)

    @patch("apps.media.structures.fetch_provider_structure")
    def test_tv_add_rejects_revision_changed_during_collection(self, fetch_structure):
        self.test_adding_tv_creates_only_a_synced_season_one_tracking()
        media = MediaItem.objects.get(primary_provider="tmdb", primary_provider_id="501")
        media.metadata = {**media.metadata, "detail_refreshed_at": "before"}
        media.save()
        count = TrackingEntry.objects.filter(media=media).count()
        def collect(*args, **kwargs):
            self.assertEqual(kwargs["cache_revision"], "before")
            concurrent = MediaItem.objects.get(pk=media.pk)
            concurrent.metadata = {**media.metadata, "detail_refreshed_at": "after"}
            concurrent.save(update_fields=["metadata"])
            return {"groups": []}
        fetch_structure.side_effect = collect
        response = self.add_entry({"provider_key": "tmdb", "provider_id": "501", "media_type": "tv", "title": media.title})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(TrackingEntry.objects.filter(media=media).count(), count)

    @patch("apps.media.structures.fetch_provider_structure")
    def test_tv_parent_status_syncs_to_attached_season(self, fetch_structure):
        tv = MediaItem.objects.create(
            media_type="tv",
            title="Status TV",
            primary_provider="tmdb",
            primary_provider_id="502",
        )
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned")
        season_one = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            parent_entry=parent,
            season_number=1,
            season_title="시즌 1",
            status="planned",
            total=8,
        )
        fetch_structure.return_value = {
            "groups": [
                {"id": "0", "number": 0, "title": "스페셜", "item_count": 2, "poster_url": ""},
                {"id": "1", "number": 1, "title": "시즌 1", "item_count": 8, "poster_url": ""},
                {"id": "2", "number": 2, "title": "시즌 2", "item_count": 10, "poster_url": ""},
            ]
        }

        started = self.client.patch(
            f"/api/media/library/{parent.id}",
            data=json.dumps({"status": "in_progress"}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(started.status_code, 200)
        season_one.refresh_from_db()
        self.assertEqual(season_one.status, "in_progress")

        completed = self.client.patch(
            f"/api/media/library/{parent.id}",
            data=json.dumps({"status": "completed"}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(completed.status_code, 200)
        season_one.refresh_from_db()
        self.assertEqual(season_one.status, "completed")
        self.assertFalse(TrackingEntry.objects.filter(user=self.user, media=tv, season_number=2).exists())

    @patch("apps.media.structures.fetch_provider_structure")
    def test_current_season_status_drives_parent_status(self, fetch_structure):
        tv = MediaItem.objects.create(
            media_type="tv",
            title="Aggregate Status TV",
            primary_provider="tmdb",
            primary_provider_id="aggregate-status-tv",
        )
        other_parent = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            status="completed",
            progress=8,
            total=8,
        )
        parent = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            playthrough=2,
            status="planned",
            total=8,
        )
        TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            parent_entry=other_parent,
            season_number=1,
            season_title="시즌 1",
            status="completed",
            progress=8,
            total=8,
        )
        season_two = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            parent_entry=parent,
            season_number=2,
            season_title="시즌 2",
            status="planned",
            total=8,
        )
        fetch_structure.return_value = {
            "groups": [
                {"id": "1", "number": 1, "title": "시즌 1", "item_count": 8, "poster_url": "", "release_date": "2020-01-01"},
                {"id": "2", "number": 2, "title": "시즌 2", "item_count": 8, "poster_url": "", "release_date": "2021-01-01"},
            ]
        }

        for status in ("paused", "dropped", "planned"):
            response = self.client.patch(
                f"/api/media/library/{season_two.id}",
                data=json.dumps({"status": status}),
                content_type="application/json",
                HTTP_X_CSRFTOKEN=self.csrf,
            )
            self.assertEqual(response.status_code, 200)
            parent.refresh_from_db()
            self.assertEqual(parent.status, status)

        resumed = self.client.patch(
            f"/api/media/library/{season_two.id}",
            data=json.dumps({"status": "in_progress", "progress": 1}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(resumed.status_code, 200)
        parent.refresh_from_db()
        self.assertEqual(parent.status, "in_progress")
        self.assertEqual(float(parent.progress), 1)
        watch = season_two.episode_watches.get(episode_number=1)
        self.assertFalse(watch.watched_at_unknown)

    @patch("apps.media.structures.fetch_provider_structure")
    def test_tv_parent_completion_can_complete_all_released_seasons(self, fetch_structure):
        tv = MediaItem.objects.create(
            media_type="tv",
            title="Completed TV",
            primary_provider="tmdb",
            primary_provider_id="503",
        )
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress")
        preferences = get_user_preferences(self.user)
        preferences.complete_all_tv_seasons = True
        preferences.save(update_fields=["complete_all_tv_seasons"])
        fetch_structure.return_value = {
            "groups": [
                {"id": "1", "number": 1, "title": "시즌 1", "item_count": 8, "poster_url": "", "release_date": "2020-01-01"},
                {"id": "2", "number": 2, "title": "시즌 2", "item_count": 10, "poster_url": "", "release_date": "2021-01-01"},
                {"id": "3", "number": 3, "title": "시즌 3", "item_count": 12, "poster_url": "", "release_date": "2999-01-01"},
                {"id": "4", "number": 4, "title": "시즌 4", "item_count": 0, "poster_url": "", "release_date": ""},
            ]
        }

        completed = self.client.patch(
            f"/api/media/library/{parent.id}",
            data=json.dumps({"status": "completed"}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(completed.status_code, 200)
        self.assertEqual(completed.json()["synced_season_count"], 2)
        released = TrackingEntry.objects.filter(user=self.user, media=tv, season_number__in=[1, 2])
        self.assertEqual(released.count(), 2)
        self.assertTrue(all(entry.status == "completed" for entry in released))
        self.assertTrue(all(entry.progress == entry.total for entry in released))
        self.assertFalse(TrackingEntry.objects.filter(user=self.user, media=tv, season_number=3).exists())
        self.assertFalse(TrackingEntry.objects.filter(user=self.user, media=tv, season_number=4).exists())

    @patch("apps.media.structures.fetch_provider_structure")
    def test_resuming_completed_parent_resumes_its_attached_season(self, fetch_structure):
        tv = MediaItem.objects.create(
            media_type="tv",
            title="Next Season TV",
            primary_provider="tmdb",
            primary_provider_id="next-season-tv",
        )
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="completed", progress=8, total=16)
        season_one = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            parent_entry=parent,
            season_number=1,
            season_title="시즌 1",
            status="completed",
            progress=8,
            total=8,
        )
        fetch_structure.return_value = {
            "groups": [
                {"id": "1", "number": 1, "title": "시즌 1", "item_count": 8, "poster_url": "", "release_date": "2020-01-01"},
                {"id": "2", "number": 2, "title": "시즌 2", "item_count": 8, "poster_url": "", "release_date": "2021-01-01"},
            ]
        }

        resumed = self.client.patch(
            f"/api/media/library/{parent.id}",
            data=json.dumps({"status": "in_progress"}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(resumed.status_code, 200)
        season_one.refresh_from_db()
        self.assertEqual(season_one.status, "in_progress")
        self.assertFalse(TrackingEntry.objects.filter(user=self.user, media=tv, season_number=2).exists())

    def test_episode_watches_preserve_rewatches_and_sync_season_progress(self):
        tv = MediaItem.objects.create(
            media_type="tv",
            title="Episode TV",
            primary_provider="tmdb",
            primary_provider_id="episode-tv",
        )
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned")
        season = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            parent_entry=parent,
            season_number=1,
            season_title="시즌 1",
            status="planned",
            total=3,
        )
        path = f"/api/media/library/{parent.id}/seasons/1/episode-watches"

        first = self.post_json(
            path,
            {"episode_number": 1, "provider_episode_id": "ep-1", "watched_at": "2026-07-10T20:00:00+09:00"},
        )
        repeated = self.post_json(
            path,
            {"episode_number": 1, "provider_episode_id": "ep-1", "watched_at": "2026-07-11T21:00:00+09:00"},
        )

        self.assertEqual(first.status_code, 200)
        self.assertEqual(repeated.status_code, 200)
        season.refresh_from_db()
        self.assertEqual(float(season.progress), 1)
        self.assertEqual(season.status, "in_progress")
        history = self.client.get(path)
        self.assertEqual(history.status_code, 200)
        self.assertEqual(len(history.json()), 2)
        self.assertEqual([watch["episode_number"] for watch in history.json()], [1, 1])

        finale = self.post_json(
            path,
            {"episode_number": 3, "provider_episode_id": "ep-3", "watched_at": "2026-07-12T22:00:00+09:00"},
        )
        self.assertEqual(finale.status_code, 200)
        season.refresh_from_db()
        self.assertEqual(float(season.progress), 3)
        self.assertEqual(season.status, "completed")
        self.assertEqual(season.episode_watches.count(), 4)
        self.assertTrue(
            season.episode_watches.get(episode_number=2).watched_at_unknown
        )

        deleted = self.client.delete(
            f"/api/media/episode-watches/{finale.json()['id']}",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(deleted.status_code, 200)
        season.refresh_from_db()
        self.assertEqual(float(season.progress), 2)
        self.assertEqual(season.status, "in_progress")

    @patch("apps.media.structures.fetch_provider_structure")
    def test_season_progress_records_current_watch_time_and_aggregates_parent_status(self, fetch_structure):
        fetch_structure.return_value = {
            "groups": [
                {"id": "1", "number": 1, "title": "시즌 1", "item_count": 2, "poster_url": "", "release_date": "2020-01-01"},
            ]
        }
        tv = MediaItem.objects.create(
            media_type="tv",
            title="Automatic Episode TV",
            primary_provider="tmdb",
            primary_provider_id="automatic-episode-tv",
        )
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned", total=2)
        season = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            parent_entry=parent,
            season_number=1,
            season_title="시즌 1",
            status="in_progress",
            total=2,
        )

        incremented = self.post_json(f"/api/media/library/{season.id}/progress", {"delta": 1})

        self.assertEqual(incremented.status_code, 200)
        first_watch = season.episode_watches.get(episode_number=1)
        self.assertFalse(first_watch.watched_at_unknown)
        self.assertIsNotNone(first_watch.watched_at)
        parent.refresh_from_db()
        self.assertEqual(parent.status, "in_progress")
        self.assertEqual(float(parent.progress), 1)

        completed = self.client.patch(
            f"/api/media/library/{season.id}",
            data=json.dumps({"progress": 2}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(completed.status_code, 200)
        season.refresh_from_db()
        second_watch = season.episode_watches.get(episode_number=2)
        self.assertFalse(second_watch.watched_at_unknown)
        self.assertIsNotNone(second_watch.watched_at)
        self.assertEqual(season.status, "completed")
        parent.refresh_from_db()
        self.assertEqual(parent.status, "completed")
        self.assertEqual(float(parent.progress), 2)

    @patch("apps.media.structures.fetch_provider_structure")
    def test_parent_tv_progress_updates_active_season_with_request_time(self, fetch_structure):
        fetch_structure.return_value = {
            "groups": [
                {"id": "1", "number": 1, "title": "시즌 1", "item_count": 3, "poster_url": "", "release_date": "2020-01-01"},
            ]
        }
        tv = MediaItem.objects.create(
            media_type="tv",
            title="Parent Progress TV",
            primary_provider="tmdb",
            primary_provider_id="parent-progress-tv",
        )
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress", total=3)
        season = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            parent_entry=parent,
            season_number=1,
            season_title="시즌 1",
            status="in_progress",
            total=3,
        )

        requested_at = timezone.now()
        incremented = self.post_json(f"/api/media/library/{parent.id}/progress", {"delta": 1})
        completed_at = timezone.now()

        self.assertEqual(incremented.status_code, 200)
        self.assertEqual(incremented.json()["id"], parent.id)
        self.assertEqual(incremented.json()["progress"], 1)
        season.refresh_from_db()
        self.assertEqual(float(season.progress), 1)
        first_watch = season.episode_watches.get(episode_number=1)
        self.assertFalse(first_watch.watched_at_unknown)
        self.assertGreaterEqual(first_watch.watched_at, requested_at)
        self.assertLessEqual(first_watch.watched_at, completed_at)

        decremented = self.post_json(f"/api/media/library/{parent.id}/progress", {"delta": -1})
        self.assertEqual(decremented.status_code, 200)
        self.assertEqual(decremented.json()["progress"], 0)
        season.refresh_from_db()
        self.assertEqual(float(season.progress), 0)
        self.assertFalse(season.episode_watches.exists())

    def test_completing_season_creates_unknown_date_episode_history(self):
        tv = MediaItem.objects.create(media_type="tv", title="Completed Episode TV")
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="in_progress")
        season = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            parent_entry=parent,
            season_number=1,
            season_title="시즌 1",
            status="in_progress",
            progress=2,
            total=4,
        )

        completed = self.client.patch(
            f"/api/media/library/{season.id}",
            data=json.dumps({"status": "completed", "progress": 2}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(completed.status_code, 200)
        watches = list(season.episode_watches.order_by("episode_number"))
        self.assertEqual([watch.episode_number for watch in watches], [1, 2, 3, 4])
        self.assertTrue(all(watch.watched_at is None for watch in watches))
        self.assertTrue(all(watch.watched_at_unknown for watch in watches))

        recorded = self.post_json(
            f"/api/media/library/{parent.id}/seasons/1/episode-watches",
            {"episode_number": 2, "watched_at": "2026-07-13T20:00:00+09:00"},
        )
        self.assertEqual(recorded.status_code, 200)
        self.assertFalse(recorded.json()["watched_at_unknown"])
        self.assertEqual(season.episode_watches.count(), 4)
        episode_two = season.episode_watches.get(episode_number=2)
        self.assertFalse(episode_two.watched_at_unknown)
        self.assertIsNotNone(episode_two.watched_at)

    @patch("apps.media.structures.fetch_provider_structure")
    def test_first_episode_watch_creates_season_tracking_and_is_user_scoped(self, fetch_structure):
        tv = MediaItem.objects.create(
            media_type="tv",
            title="New Season TV",
            primary_provider="tmdb",
            primary_provider_id="new-season-tv",
        )
        parent = TrackingEntry.objects.create(user=self.user, media=tv, status="planned")
        fetch_structure.return_value = {
            "groups": [
                {"number": 2, "title": "두 번째 시즌", "poster_url": "", "item_count": 8},
            ]
        }
        path = f"/api/media/library/{parent.id}/seasons/2/episode-watches"

        created = self.post_json(path, {"episode_number": 2, "watched_at": "2026-07-12T20:00:00+09:00"})

        self.assertEqual(created.status_code, 200)
        season = TrackingEntry.objects.get(user=self.user, media=tv, season_number=2)
        self.assertEqual(season.season_title, "두 번째 시즌")
        self.assertEqual(season.total, 8)
        self.assertEqual(float(season.progress), 2)
        self.assertEqual(created.json()["entry_id"], season.id)

        other_client = Client()
        other_client.force_login(self.other_user)
        other_client.get("/api/auth/csrf")
        other_csrf = other_client.cookies["csrftoken"].value
        self.assertEqual(other_client.get(path).status_code, 404)
        self.assertEqual(
            other_client.patch(
                f"/api/media/episode-watches/{created.json()['id']}",
                data=json.dumps({"watched_at": "2026-07-13T20:00:00+09:00"}),
                content_type="application/json",
                HTTP_X_CSRFTOKEN=other_csrf,
            ).status_code,
            404,
        )

    def test_episode_watch_date_can_be_edited(self):
        tv = MediaItem.objects.create(media_type="tv", title="Edit TV")
        season = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            season_number=1,
            status="in_progress",
        )
        watch = EpisodeWatch.objects.create(
            entry=season,
            episode_number=1,
            watched_at=timezone.now(),
        )

        response = self.client.patch(
            f"/api/media/episode-watches/{watch.id}",
            data=json.dumps({"watched_at": "2026-07-01T19:30:00+09:00"}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(response.status_code, 200)
        watch.refresh_from_db()
        self.assertEqual(watch.watched_at, datetime.fromisoformat("2026-07-01T19:30:00+09:00"))

        cleared = self.client.patch(
            f"/api/media/episode-watches/{watch.id}",
            data=json.dumps({"watched_at": None, "watched_at_unknown": True}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(cleared.status_code, 200)
        watch.refresh_from_db()
        self.assertTrue(watch.watched_at_unknown)
        self.assertIsNone(watch.watched_at)

    @patch("apps.media.structures.fetch_provider_structure")
    @patch("apps.providers.search.fetch_provider_detail")
    def test_yes24_detail_enrichment_and_manual_refresh_update_saved_book(self, fetch_detail, fetch_structure):
        self.media.primary_provider = "yes24"
        self.media.primary_provider_id = "12345678"
        self.media.metadata = {"raw": {"isbn13": "9780000000001", "pages": 300}}
        self.media.save()
        # A total that followed the provider moves with the refresh in the same response.
        self.entry.total = 300
        self.entry.save(update_fields=["total"])
        fetch_detail.return_value = {
            "itemId": 12345678,
            "title": "Updated Book",
            "author": "Writer",
            "cover": "https://example.com/cover.jpg",
            "link": "https://www.yes24.com/product/goods/12345678",
            "publishDate": "2024-02-03",
            "pages": 321,
            "contentDetail": {"bookSummary": "Updated synopsis"},
        }
        fetch_structure.return_value = {
            "kind": "none", "provider": "yes24", "selected_group": "",
            "groups": [], "items": [], "related": [],
        }

        response = self.client.get(f"/api/media/library/{self.entry.id}")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["total"], 321)
        self.assertEqual(response.json()["description"], "Updated synopsis")
        fetch_detail.assert_called_once_with("yes24", "12345678", "book", force=False)
        self.media.refresh_from_db()
        self.assertEqual(self.media.title, "Updated Book")
        self.assertEqual(self.media.original_title, "Writer")
        self.assertEqual(self.media.poster_url, "https://example.com/cover.jpg")
        self.assertEqual(self.media.release_year, 2024)
        self.assertEqual(self.media.metadata["external_url"], fetch_detail.return_value["link"])

        fetch_detail.reset_mock()
        self.client.get(f"/api/media/library/{self.entry.id}")
        fetch_detail.assert_not_called()
        fetch_detail.return_value = {
            **fetch_detail.return_value,
            "title": "Refreshed Book",
            "cover": "https://example.com/new-cover.jpg",
            "pages": 360,
            "contentDetail": {"bookSummary": "Refreshed synopsis"},
        }

        response = self.post_json(f"/api/media/library/{self.entry.id}/refresh", {})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["title"], "Refreshed Book")
        self.assertEqual(response.json()["description"], "Refreshed synopsis")
        self.assertEqual(response.json()["total"], 360)
        self.assertEqual(response.json()["progress"], 12)
        fetch_detail.assert_called_once_with("yes24", "12345678", "book", force=True)
        self.media.refresh_from_db()
        self.assertEqual(self.media.poster_url, "https://example.com/new-cover.jpg")
        self.assertEqual(self.media.metadata["raw"]["isbn13"], "9780000000001")

    @patch("apps.media.structures.fetch_provider_structure")
    @patch("apps.providers.search.fetch_provider_detail")
    def test_metadata_refresh_forces_provider_fetch(self, fetch_detail, fetch_structure):
        detail = {
            "_work": {"title": "Refreshed Book"},
            "_edition": {"number_of_pages": 360},
        }
        structure = {
            "kind": "editions",
            "provider": "open-library",
            "selected_group": "",
            "groups": [],
            "items": [],
            "related": [],
        }
        transaction_depth = len(connection.atomic_blocks)
        provider_call_depths = []

        def detail_response(*args, **kwargs):
            provider_call_depths.append(len(connection.atomic_blocks))
            return detail

        def structure_response(*args, **kwargs):
            provider_call_depths.append(len(connection.atomic_blocks))
            return structure

        fetch_detail.side_effect = detail_response
        fetch_structure.side_effect = structure_response
        MediaStructureSnapshot.objects.create(
            media=self.media,
            group_key="legacy",
            payload={"kind": "editions"},
        )
        response = self.client.post(
            f"/api/media/library/{self.entry.id}/refresh",
            data="{}",
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["title"], "Refreshed Book")
        self.assertEqual(response.json()["total"], 360)
        fetch_detail.assert_called_once_with("open-library", "/works/OL1W", "book", force=True)
        fetch_structure.assert_called_once()
        self.assertGreaterEqual(len(provider_call_depths), 2)
        self.assertTrue(all(depth == transaction_depth for depth in provider_call_depths))
        self.assertTrue(MediaStructureSnapshot.objects.filter(media=self.media, group_key="").exists())
        self.assertFalse(MediaStructureSnapshot.objects.filter(media=self.media, group_key="legacy").exists())

    @patch("apps.media.api_routes.library.fetch_structure", return_value={})
    @patch("apps.providers.search.fetch_provider_detail")
    def test_metadata_refresh_rejects_concurrent_media_change(self, fetch_detail, _fetch_structure):
        def concurrent_update(*args, **kwargs):
            MediaItem.objects.filter(id=self.media.id).update(title="다른 요청의 제목", updated_at=timezone.now())
            return {"_work": {"title": "늦게 도착한 제목"}, "_edition": {"number_of_pages": 360}}

        fetch_detail.side_effect = concurrent_update

        response = self.client.post(
            f"/api/media/library/{self.entry.id}/refresh",
            data="{}",
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(response.status_code, 409)
        self.media.refresh_from_db()
        self.assertEqual(self.media.title, "다른 요청의 제목")

    def test_search_rejects_invalid_media_type_before_provider_calls(self):
        with patch("apps.providers.search.search_enabled_providers") as search:
            response = self.client.get("/api/media/search", {"query": "book", "media_type": "invalid"})
        self.assertEqual(response.status_code, 400)
        search.assert_not_called()

    def test_discover_rejects_invalid_media_type_before_provider_calls(self):
        with patch("apps.providers.discover.discover_media_type") as discover:
            response = self.client.get("/api/media/discover", {"media_type": "comic"})
        self.assertEqual(response.status_code, 400)
        discover.assert_not_called()

    def test_discover_returns_normalized_section_items(self):
        result = ProviderSearchResult(
            provider_key="yes24",
            provider_name="YES24",
            provider_id="123",
            media_type="book",
            title="New Book",
            subtitle="Writer",
            year=2026,
            poster_url="https://example.com/book.jpg",
            raw={"author": "Writer", "pages": 320},
        )
        sections = [DiscoverSection(
            key="realtime",
            title="실시간 베스트셀러",
            items=[result],
        )]
        with patch("apps.providers.discover.discover_media_type", return_value=(sections, [])) as discover:
            response = self.client.get("/api/media/discover", {"media_type": "book"})

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["media_type"], "book")
        self.assertEqual(payload["sections"][0]["key"], "realtime")
        self.assertEqual(payload["sections"][0]["items"][0]["metadata"]["page_count"], 320)
        discover.assert_called_once_with("book", limit=20)

    def test_discover_requires_authentication(self):
        response = Client().get("/api/media/discover", {"media_type": "movie"})
        self.assertEqual(response.status_code, 401)

    def test_search_results_include_normalized_preview_metadata(self):
        result = ProviderSearchResult(
            provider_key="open-library",
            provider_name="Open Library",
            provider_id="/works/OL2W",
            media_type="book",
            title="Preview Book",
            raw={"author_name": ["Writer"], "number_of_pages_median": 240},
        )
        with patch("apps.providers.search.search_enabled_providers", return_value=(ProviderSearchResults([result]), [], False)):
            response = self.client.get("/api/media/search", {"query": "preview", "media_type": "book"})
        self.assertEqual(response.status_code, 200)
        metadata = response.json()["results"][0]["metadata"]
        self.assertEqual(metadata["creators"], ["Writer"])
        self.assertEqual(metadata["page_count"], 240)

    def test_search_cleans_legacy_national_library_cached_subtitles(self):
        author = "저자: Tatsuki Fujimoto ;역자: 김시내"
        for raw in [{"AUTHOR": author}, {"author": author}, {}]:
            with self.subTest(raw=raw):
                result = ProviderSearchResult(
                    provider_key="national-library-korea", provider_name="국립중앙도서관",
                    provider_id="1", media_type="book", title="체인소 맨", subtitle=author, raw=raw,
                )
                with patch("apps.providers.search.search_enabled_providers", return_value=(ProviderSearchResults([result]), [], False)):
                    response = self.client.get("/api/media/search", {"query": "체인소맨", "media_type": "book"})
                self.assertEqual(response.status_code, 200)
                item = response.json()["results"][0]
                self.assertEqual(item["subtitle"], "Tatsuki Fujimoto")
                if raw:
                    self.assertEqual(item["metadata"]["creators"], ["Tatsuki Fujimoto"])
                self.assertEqual(item["raw"], raw)
                self.assertEqual(result.subtitle, author)

    def test_search_normalizes_query_before_provider_calls(self):
        with patch("apps.providers.search.search_enabled_providers", return_value=(ProviderSearchResults([]), [], False)) as search:
            response = self.client.get(
                "/api/media/search",
                {"query": "  Ｆｏｏ\u3000bar ", "media_type": "book"},
            )
        self.assertEqual(response.status_code, 200)
        search.assert_called_once_with(
            "Foo bar",
            "book",
            cache_namespace=search_cache_namespace(self.user.id),
            search_sources={},
            page=1,
        )

    @patch("apps.media.image_storage.clear_proxy_image_cache")
    def test_search_cache_can_be_cleared_without_touching_unrelated_cache(self, clear_images):
        cache.set("unrelated-cache-key", "keep", timeout=None)
        previous_namespace = search_cache_namespace(self.user.id)
        other_namespace = search_cache_namespace(self.other_user.id)

        response = self.client.delete(
            "/api/media/search/cache",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"ok": True})
        self.assertNotEqual(search_cache_namespace(self.user.id), previous_namespace)
        self.assertEqual(search_cache_namespace(self.other_user.id), other_namespace)
        self.assertEqual(cache.get("unrelated-cache-key"), "keep")
        clear_images.assert_not_called()

    @patch("apps.media.image_storage.clear_proxy_image_cache")
    def test_staff_can_clear_shared_image_cache(self, clear_images):
        self.user.is_staff = True
        self.user.save(update_fields=["is_staff"])

        response = self.client.delete(
            "/api/media/search/cache",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(response.status_code, 200)
        clear_images.assert_called_once_with()

    def test_search_cache_clear_is_rate_limited_per_user(self):
        first = self.client.delete(
            "/api/media/search/cache",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        second = self.client.delete(
            "/api/media/search/cache",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 429)

    def test_search_cache_clear_requires_authentication(self):
        response = Client().delete("/api/media/search/cache")
        self.assertEqual(response.status_code, 401)

    @patch("apps.providers.cache.invalidate_search_cache", side_effect=SearchCacheError)
    def test_search_cache_clear_reports_cache_outage(self, invalidate):
        response = self.client.delete(
            "/api/media/search/cache",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(response.status_code, 503)

    @patch("apps.providers.search.fetch_provider_detail")
    def test_catalog_detail_returns_normalized_provider_metadata(self, fetch_detail):
        fetch_detail.return_value = {
            "_work": {"description": "Preview description", "subjects": ["Fiction"]},
            "_edition": {"number_of_pages": 275},
        }
        response = self.client.get(
            "/api/media/catalog/detail",
            {"provider_key": "open-library", "provider_id": "/works/OL2W", "media_type": "book"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["metadata"]["description"], "Preview description")
        self.assertEqual(response.json()["metadata"]["page_count"], 275)

    @patch("apps.media.api_routes.catalog.remote_artwork_point_color", return_value="#336699")
    @patch("apps.providers.search.fetch_provider_detail", return_value={})
    def test_catalog_detail_returns_server_artwork_point_color(self, fetch_detail, point_color):
        response = self.client.get(
            "/api/media/catalog/detail",
            {
                "provider_key": "open-library",
                "provider_id": "/works/OL2W",
                "media_type": "book",
                "poster_url": "/images/proxy/signed-poster",
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["artwork_point_color"], "#336699")
        point_color.assert_called_once_with("/images/proxy/signed-poster")

    def test_saved_anilist_detail_preserves_multiple_voice_actors(self):
        media = MediaItem.objects.create(
            media_type="anime",
            title="Two Voices",
            primary_provider="anilist",
            primary_provider_id="21827",
            metadata={
                "detail_refreshed_at": timezone.now().isoformat(),
                "raw": {
                    "characters": {"edges": [{
                        "role": "MAIN",
                        "node": {"id": 10, "name": {"full": "Hero"}},
                        "voiceActors": [
                            {
                                "id": 20,
                                "name": {"full": "Actor One", "native": "声優一"},
                                "image": {"large": "https://example.com/one.jpg"},
                                "languageV2": "Japanese",
                                "siteUrl": "https://anilist.co/staff/20",
                            },
                            {"id": 21, "name": {"full": "Actor Two"}, "languageV2": "Japanese"},
                        ],
                    }]},
                },
            },
        )
        entry = TrackingEntry.objects.create(user=self.user, media=media, status="planned")

        response = self.client.get(f"/api/media/library/{entry.id}")

        self.assertEqual(response.status_code, 200)
        credit = response.json()["characters"][0]
        self.assertEqual(credit["voice_actor_name"], "Actor One")
        self.assertEqual([actor["name"] for actor in credit["voice_actors"]], ["Actor One", "Actor Two"])
        self.assertEqual(credit["voice_actors"][0]["native_name"], "声優一")
        self.assertEqual(credit["voice_actors"][0]["external_url"], "https://anilist.co/staff/20")

    @patch("apps.providers.characters.fetch_character_detail")
    def test_character_detail_returns_provider_profile(self, fetch_character_detail):
        ProviderConfig.objects.update_or_create(
            provider_key="anilist",
            defaults={
                "display_name": "AniList",
                "enabled": True,
                "media_types": ["anime"],
                "capabilities": ["search", "details"],
            },
        )
        fetch_character_detail.return_value = {
            "provider_key": "anilist",
            "entity_type": "character",
            "name": "Hero",
            "native_name": "勇者",
            "alternative_names": [
                {"text": "The Hero", "spoiler": False},
                {"text": "Secret alias", "spoiler": True},
            ],
            "role": "MAIN",
            "image_url": "https://example.com/hero.jpg",
            "description": "Description",
            "gender": "",
            "birth_date": "",
            "age": "",
            "height": "161 cm",
            "blood_type": "",
            "episode_count": None,
            "external_url": "https://anilist.co/character/10",
            "performer": None,
            "appearances": [],
        }

        response = self.client.get("/api/media/characters/detail", {
            "provider_key": "anilist",
            "media_id": "1",
            "media_type": "anime",
            "character_name": "Hero",
            "entity_id": "10",
            "role": "MAIN",
        })

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["name"], "Hero")
        self.assertEqual(response.json()["alternative_names"], [
            {"text": "The Hero", "spoiler": False},
            {"text": "Secret alias", "spoiler": True},
        ])
        self.assertTrue(response.json()["image_url"].startswith("/images/proxy/"))
        fetch_character_detail.assert_called_once_with(
            "anilist",
            entity_id="10",
            media_id="1",
            media_type="anime",
            character_name="Hero",
            role="MAIN",
            credit_id="",
            episode_count=None,
        )

    @patch("apps.providers.structure.fetch_provider_structure")
    def test_catalog_structure_returns_provider_structure(self, fetch_structure):
        fetch_structure.return_value = {
            "kind": "editions",
            "provider": "open-library",
            "selected_group": "",
            "groups": [],
            "items": [],
            "related": [
                {
                    "id": "/works/OL3W",
                    "title": "Related Book",
                    "subtitle": "",
                    "relation": "RELATED",
                    "media_type": "book",
                    "poster_url": "https://example.com/related.jpg",
                    "external_url": "https://example.com/related",
                    "release_year": 2024,
                }
            ],
        }

        response = self.client.get(
            "/api/media/catalog/structure",
            {"provider_key": "open-library", "provider_id": "/works/OL2W", "media_type": "book"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["related"][0]["title"], "Related Book")
        fetch_structure.assert_called_once_with(
            "open-library",
            "/works/OL2W",
            "book",
            group="",
        )

    def test_tracking_can_be_recreated_from_media_after_last_entry_is_deleted(self):
        deleted = self.client.delete(
            f"/api/media/library/{self.entry.id}",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(deleted.status_code, 200)
        recreated = self.client.post(
            f"/api/media/items/{self.media.id}/trackings",
            data=json.dumps({"status": "planned", "repeats": 2}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(recreated.status_code, 200)
        self.assertEqual(recreated.json()["media_id"], self.media.id)
        self.assertEqual(recreated.json()["repeats"], 2)

    def test_playthrough_is_distinct_and_server_assigned(self):
        second = self.post_json(
            f"/api/media/items/{self.media.id}/trackings",
            {"status": "planned", "repeats": 2, "playthrough": 99},
        )
        third = self.post_json(
            f"/api/media/items/{self.media.id}/trackings",
            {"status": "planned", "repeats": 2, "playthrough": 99},
        )
        self.assertEqual(second.status_code, 200)
        self.assertEqual(third.status_code, 200)
        self.assertEqual(second.json()["playthrough"], 2)
        self.assertEqual(third.json()["playthrough"], 3)
        self.assertEqual(second.json()["repeats"], 2)
        self.assertEqual(third.json()["repeats"], 2)

        response = self.client.get(f"/api/media/items/{self.media.id}/trackings")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["playthrough"] for item in response.json()], [1, 2, 3])

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                TrackingEntry.objects.create(
                    user=self.user,
                    media=self.media,
                    playthrough=2,
                )

    def test_same_media_trackings_are_isolated_per_user(self):
        TrackingEntry.objects.create(user=self.other_user, media=self.media, progress=99)
        response = self.client.get(f"/api/media/items/{self.media.id}/trackings")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["id"] for item in response.json()], [self.entry.id])

    def test_activity_events_capture_field_level_before_and_after_values(self):
        created = self.post_json(
            f"/api/media/items/{self.media.id}/trackings",
            {"status": "planned", "score": 7, "progress": 1},
        )
        self.assertEqual(created.status_code, 200)
        created_entry_id = created.json()["id"]
        created_event = TrackingEvent.objects.get(entry_id=created_entry_id, kind="created")
        self.assertIsNone(created_event.payload["from"])
        self.assertEqual(created_event.payload["to"]["score"], 7.0)
        self.assertEqual(created_event.payload["to"]["playthrough"], 2)

        response = self.patch_entry(
            {
                "score": 8.5,
                "progress": 20,
                "status": "paused",
                "started_on": "2025-01-02",
                "notes": "changed",
            }
        )
        self.assertEqual(response.status_code, 200)
        events = self.client.get(f"/api/media/library/{self.entry.id}/events").json()
        by_kind = {event["kind"]: event for event in events}
        self.assertEqual(by_kind["score_changed"]["payload"]["from"], None)
        self.assertEqual(by_kind["score_changed"]["payload"]["to"], 8.5)
        self.assertEqual(by_kind["progress_changed"]["payload"]["from"], 12)
        self.assertEqual(by_kind["progress_changed"]["payload"]["to"], 20)
        self.assertEqual(by_kind["status_changed"]["payload"]["to"], "paused")
        self.assertEqual(by_kind["started_on_changed"]["payload"]["to"], "2025-01-02")
        self.assertEqual(by_kind["notes_changed"]["payload"]["to"], "changed")

        media_events = self.client.get(f"/api/media/items/{self.media.id}/events").json()
        self.assertEqual({event["entry_id"] for event in media_events}, {self.entry.id, created_entry_id})

        other_client = Client()
        other_client.force_login(self.other_user)
        self.assertEqual(other_client.get(f"/api/media/library/{self.entry.id}/events").status_code, 404)

        event_to_delete = by_kind["notes_changed"]
        self.assertEqual(
            other_client.delete(f"/api/media/events/{event_to_delete['id']}").status_code,
            404,
        )
        deleted = self.client.delete(
            f"/api/media/events/{event_to_delete['id']}",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json(), {"ok": True})
        self.assertFalse(TrackingEvent.objects.filter(id=event_to_delete["id"]).exists())

    @override_settings(TIME_ZONE="Asia/Seoul")
    def test_stats_activity_groups_user_events_by_local_day(self):
        today = timezone.localdate()

        def create_event_on(target_date, *, entry=self.entry, source="patch"):
            event = TrackingEvent.objects.create(
                entry=entry,
                kind="progress_changed",
                payload={"source": source},
            )
            occurred_at = timezone.make_aware(
                datetime.combine(target_date, datetime.min.time()),
                timezone.get_current_timezone(),
            ) + timedelta(hours=12)
            TrackingEvent.objects.filter(pk=event.pk).update(occurred_at=occurred_at)

        create_event_on(today)
        create_event_on(today)
        create_event_on(today - timedelta(days=1))
        create_event_on(today, source="metadata_sync")
        create_event_on(today - timedelta(days=371))
        other_entry = TrackingEntry.objects.create(user=self.other_user, media=self.media, progress=1)
        create_event_on(today, entry=other_entry)

        response = self.client.get("/api/media/stats/activity")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        counts = {day["date"]: day["count"] for day in payload["days"]}
        self.assertEqual(payload["start_date"], (today - timedelta(days=370)).isoformat())
        self.assertEqual(payload["end_date"], today.isoformat())
        self.assertEqual(len(payload["days"]), 371)
        self.assertEqual(counts[today.isoformat()], 2)
        self.assertEqual(counts[(today - timedelta(days=1)).isoformat()], 1)
        self.assertEqual(payload["total_count"], 3)
        self.assertEqual(payload["active_days"], 2)
        self.assertEqual(payload["max_count"], 2)

    def test_stats_activity_reads_only_fields_needed_for_counts(self):
        today = timezone.localdate()
        self.media.metadata = {"raw": {"payload": "x" * 10_000}}
        self.media.save(update_fields=["metadata", "updated_at"])
        self.entry.notes = "x" * 10_000
        self.entry.save(update_fields=["notes", "updated_at"])
        TrackingEvent.objects.create(
            entry=self.entry,
            kind="progress_changed",
            payload={"from": 11, "to": 12, "source": "patch"},
        )

        with CaptureQueriesContext(connection) as queries:
            counts = activity_counts_by_day(self.user, start_date=today, end_date=today)

        sql = "\n".join(query["sql"] for query in queries)
        self.assertEqual(len(queries), 3)
        self.assertNotIn('"metadata"', sql)
        self.assertNotIn('"notes"', sql)
        self.assertEqual(counts[today], 1)

    @override_settings(TIME_ZONE="Asia/Seoul")
    def test_timeline_combines_episode_watches_tracking_events_and_completion_fallbacks(self):
        today = timezone.localdate()
        watched_at = timezone.make_aware(
            datetime.combine(today, datetime.min.time()),
            timezone.get_current_timezone(),
        ) + timedelta(hours=21)
        tv = MediaItem.objects.create(
            media_type="tv",
            title="Timeline Show",
            primary_provider="tmdb",
            primary_provider_id="88421",
            metadata={"progress_unit": "episode", "duration_minutes": 45},
        )
        parent = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            status="completed",
            finished_on=today,
        )
        season = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            parent_entry=parent,
            season_number=1,
            season_title="Season One",
            status="completed",
            finished_on=today,
            total=2,
            progress=2,
        )
        EpisodeWatch.objects.create(
            entry=season,
            episode_number=2,
            provider_episode_id="episode-2",
            watched_at=watched_at,
        )
        EpisodeWatch.objects.create(
            entry=season,
            episode_number=1,
            watched_at_unknown=True,
        )
        MediaStructureSnapshot.objects.create(
            media=tv,
            group_key="1",
            payload={
                "kind": "episodes",
                "items": [{"id": "episode-2", "number": 2, "title": "The Second Day", "duration_minutes": 52}],
            },
        )
        derived_tv_event = TrackingEvent.objects.create(
            entry=season,
            kind="progress_changed",
            payload={"from": 1, "to": 2, "source": "progress_adjustment"},
        )
        TrackingEvent.objects.filter(pk=derived_tv_event.pk).update(
            occurred_at=watched_at + timedelta(hours=1),
        )

        anime = MediaItem.objects.create(
            media_type="anime",
            title="Timeline Anime",
            primary_provider="anilist",
            primary_provider_id="99214",
            metadata={"progress_unit": "episode"},
        )
        anime_entry = TrackingEntry.objects.create(
            user=self.user,
            media=anime,
            status="in_progress",
            progress=4,
        )
        anime_event = TrackingEvent.objects.create(
            entry=anime_entry,
            kind="progress_changed",
            payload={"from": 3, "to": 4, "source": "progress_adjustment"},
        )
        TrackingEvent.objects.filter(pk=anime_event.pk).update(
            occurred_at=watched_at - timedelta(hours=1),
        )
        self.entry.status = "completed"
        self.entry.finished_on = today - timedelta(days=1)
        self.entry.save(update_fields=["status", "finished_on"])

        other_tv = TrackingEntry.objects.create(user=self.other_user, media=tv, season_number=2)
        EpisodeWatch.objects.create(entry=other_tv, episode_number=1, watched_at=watched_at)

        with CaptureQueriesContext(connection) as queries:
            response = self.client.get("/api/media/timeline")

        self.assertNotIn('"notes"', "\n".join(query["sql"] for query in queries))
        self.assertEqual(response.status_code, 200)
        records = response.json()["records"]
        self.assertEqual([record["kind"] for record in records], ["episode", "progress_changed", "completed"])
        episode = records[0]
        self.assertEqual(episode["entry_id"], season.id)
        self.assertEqual(episode["occurred_on"], today.isoformat())
        self.assertEqual(episode["episode_number"], 2)
        self.assertEqual(episode["episode_title"], "The Second Day")
        self.assertNotIn("duration_minutes", episode)
        anime_progress = records[1]
        self.assertEqual(anime_progress["entry_id"], anime_entry.id)
        self.assertEqual(anime_progress["media_type"], "anime")
        self.assertEqual(anime_progress["progress_unit"], "episode")
        self.assertEqual(anime_progress["episode_number"], 4)
        self.assertEqual(anime_progress["payload"]["to"], 4)
        self.assertEqual(records[2]["entry_id"], self.entry.id)
        self.assertNotIn(f"activity-{derived_tv_event.id}", {record["id"] for record in records})
        self.assertNotIn(parent.id, {record["entry_id"] for record in records})

        activity = self.client.get("/api/media/stats/activity").json()
        counts = {day["date"]: day["count"] for day in activity["days"]}
        self.assertEqual(counts[today.isoformat()], 2)
        self.assertEqual(counts[(today - timedelta(days=1)).isoformat()], 1)

    @override_settings(TIME_ZONE="Asia/Seoul")
    def test_timeline_keeps_completion_date_for_normally_created_tracking(self):
        finished_on = timezone.localdate() - timedelta(days=30)
        media = MediaItem.objects.create(media_type="movie", title="Completed on another day")
        entry = create_tracking_entry(
            self.user,
            media,
            TrackingEntryCreateIn(status="completed", finished_on=finished_on),
        )

        response = self.client.get("/api/media/timeline")

        self.assertEqual(response.status_code, 200)
        records = [record for record in response.json()["records"] if record["entry_id"] == entry.id]
        self.assertEqual({record["kind"] for record in records}, {"created", "completed"})
        completion = next(record for record in records if record["kind"] == "completed")
        self.assertEqual(completion["occurred_on"], finished_on.isoformat())
        self.assertIsNone(completion["occurred_at"])

        entry.status = TrackingEntry.Status.IN_PROGRESS
        entry.save(update_fields=["status"])
        records = self.client.get("/api/media/timeline").json()["records"]
        self.assertIn(f"completion-{entry.id}", {record["id"] for record in records})

    def test_timeline_preserves_note_change_summary_without_loading_entry_notes(self):
        self.entry.notes = "x" * 10_000
        self.entry.save(update_fields=["notes"])
        event = TrackingEvent.objects.create(
            entry=self.entry,
            kind="notes_changed",
            payload={"from": "", "to": self.entry.notes, "source": "patch"},
        )

        with CaptureQueriesContext(connection) as queries:
            response = self.client.get("/api/media/timeline")

        self.assertEqual(response.status_code, 200)
        self.assertNotIn('"notes"', "\n".join(query["sql"] for query in queries))
        record = next(record for record in response.json()["records"] if record["id"] == f"activity-{event.id}")
        self.assertEqual(record["payload"], {"from": False, "to": True})

    def test_timeline_returns_all_records_without_pagination(self):
        events = TrackingEvent.objects.bulk_create([
            TrackingEvent(
                entry=self.entry,
                kind="progress_changed",
                payload={"from": offset, "to": offset + 1, "source": "patch"},
            )
            for offset in range(205)
        ])

        response = self.client.get("/api/media/timeline")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        returned_ids = {record["id"] for record in payload["records"]}
        self.assertTrue({f"activity-{event.id}" for event in events}.issubset(returned_ids))
        self.assertNotIn("next_cursor", payload)

    def test_progress_adjustment_is_bounded_and_records_effective_delta(self):
        incremented = self.post_json(f"/api/media/library/{self.entry.id}/progress", {"delta": 1})
        self.assertEqual(incremented.status_code, 200)
        self.assertEqual(incremented.json()["progress"], 13)
        event = TrackingEvent.objects.get(entry=self.entry, kind="progress_changed")
        self.assertEqual(event.payload["source"], "progress_adjustment")
        self.assertEqual(event.payload["requested_delta"], 1)
        self.assertEqual(event.payload["applied_delta"], 1)

        decremented = self.post_json(f"/api/media/library/{self.entry.id}/progress", {"delta": -1})
        self.assertEqual(decremented.status_code, 200)
        self.assertEqual(decremented.json()["progress"], 12)
        self.assertEqual(
            TrackingEvent.objects.filter(entry=self.entry, kind="progress_changed").count(),
            2,
        )
        self.assertEqual(
            self.post_json(f"/api/media/library/{self.entry.id}/progress", {"delta": 2}).status_code,
            400,
        )

        self.entry.progress = 0
        self.entry.save(update_fields=["progress"])
        event_count = TrackingEvent.objects.filter(entry=self.entry).count()
        bounded = self.post_json(f"/api/media/library/{self.entry.id}/progress", {"delta": -1})
        self.assertEqual(bounded.status_code, 200)
        self.assertEqual(bounded.json()["progress"], 0)
        self.assertEqual(TrackingEvent.objects.filter(entry=self.entry).count(), event_count)

    def test_game_playtime_accepts_one_decimal_place(self):
        game = MediaItem.objects.create(media_type="game", title="A Game")
        entry = TrackingEntry.objects.create(user=self.user, media=game, status="in_progress", progress=0)
        response = self.client.patch(
            f"/api/media/library/{entry.id}",
            data=json.dumps({"progress": 12.5}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["progress"], 12.5)
        entry.refresh_from_db()
        self.assertEqual(str(entry.progress), "12.5")

    @override_settings(PLOT_SEARCH_REQUESTS_PER_MINUTE=1)
    def test_search_is_rate_limited_per_user(self):
        with patch("apps.providers.search.search_enabled_providers", return_value=(ProviderSearchResults([]), [], False)):
            first = self.client.get("/api/media/search", {"query": "first", "media_type": "book"})
            second = self.client.get("/api/media/search", {"query": "second", "media_type": "book"})
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 429)

    def test_unsafe_request_requires_csrf(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.user)
        response = client.patch(
            f"/api/media/library/{self.entry.id}",
            data=json.dumps({"progress": 2}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)


class TrackingPlaythroughMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0006_trackingentry_unknown_dates")
    migrate_to = ("media", "0007_tracking_playthrough_and_activity")

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        old_apps = executor.loader.project_state([self.migrate_from]).apps
        User = old_apps.get_model("auth", "User")
        MediaItem = old_apps.get_model("media", "MediaItem")
        TrackingEntry = old_apps.get_model("media", "TrackingEntry")

        user = User.objects.create(username="migration-user")
        media = MediaItem.objects.create(media_type="anime", title="Migration title")
        first_created = TrackingEntry.objects.create(user=user, media=media, repeats=2)
        second_created = TrackingEntry.objects.create(user=user, media=media, repeats=2)
        now = timezone.now()
        TrackingEntry.objects.filter(id=first_created.id).update(created_at=now)
        TrackingEntry.objects.filter(id=second_created.id).update(created_at=now - timedelta(days=1))
        self.expected_ids = [second_created.id, first_created.id]
        self.expected_created_at = {
            first_created.id: now,
            second_created.id: now - timedelta(days=1),
        }

        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_to])
        self.apps = executor.loader.project_state([self.migrate_to]).apps

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def test_existing_entries_receive_chronological_playthroughs_and_created_events(self):
        TrackingEntry = self.apps.get_model("media", "TrackingEntry")
        TrackingEvent = self.apps.get_model("media", "TrackingEvent")
        entries = list(TrackingEntry.objects.order_by("playthrough"))
        self.assertEqual([entry.id for entry in entries], self.expected_ids)
        self.assertEqual([entry.playthrough for entry in entries], [1, 2])

        events = list(TrackingEvent.objects.filter(kind="created").order_by("entry_id"))
        self.assertEqual(len(events), 2)
        for event in events:
            self.assertEqual(event.payload["source"], "migration")
            self.assertEqual(event.payload["to"]["playthrough"], event.entry.playthrough)
            self.assertEqual(event.occurred_at, self.expected_created_at[event.entry_id])


class TVParentPlaythroughMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0015_generalize_release_events")
    migrate_to = ("media", "0018_trackingentry_unique_parent")

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        old_apps = executor.loader.project_state([self.migrate_from]).apps
        User = old_apps.get_model("auth", "User")
        MediaItem = old_apps.get_model("media", "MediaItem")
        TrackingEntry = old_apps.get_model("media", "TrackingEntry")

        user = User.objects.create(username="tv-parent-migration-user")
        media = MediaItem.objects.create(media_type="tv", title="Migration TV", slug="migration-tv")
        TrackingEntry.objects.create(
            user=user,
            media=media,
            playthrough=1,
            status="completed",
            progress=8,
            total=8,
            score=8,
        )
        TrackingEntry.objects.create(
            user=user,
            media=media,
            season_number=1,
            playthrough=1,
            status="completed",
            progress=8,
            total=8,
        )
        TrackingEntry.objects.create(
            user=user,
            media=media,
            season_number=1,
            playthrough=2,
            status="completed",
            progress=8,
            total=8,
            started_on="2026-07-27",
            finished_on="2026-07-31",
        )
        TrackingEntry.objects.create(
            user=user,
            media=media,
            season_number=2,
            playthrough=1,
            status="paused",
            progress=3,
            total=10,
            score=7,
        )
        self.user_id = user.id
        self.media_id = media.id

        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_to])
        self.apps = executor.loader.project_state([self.migrate_to]).apps

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def test_missing_parent_playthrough_is_backfilled_from_season(self):
        TrackingEntry = self.apps.get_model("media", "TrackingEntry")
        parents = list(
            TrackingEntry.objects.filter(
                user_id=self.user_id,
                media_id=self.media_id,
                season_number__isnull=True,
            ).order_by("playthrough")
        )

        self.assertEqual([entry.playthrough for entry in parents], [1, 2, 3])
        self.assertEqual(parents[1].status, "completed")
        self.assertEqual(float(parents[1].progress), 8)
        self.assertIsNone(parents[1].score)
        self.assertEqual(parents[1].started_on.isoformat(), "2026-07-27")
        self.assertEqual(parents[1].finished_on.isoformat(), "2026-07-31")
        seasons = list(
            TrackingEntry.objects.filter(
                user_id=self.user_id,
                media_id=self.media_id,
                season_number__isnull=False,
            ).order_by("season_number", "playthrough")
        )
        self.assertEqual(len({entry.parent_entry_id for entry in seasons}), 3)
        self.assertEqual(seasons[0].parent_entry_id, parents[0].id)
        self.assertEqual(seasons[1].parent_entry_id, parents[1].id)
        self.assertEqual(seasons[2].parent_entry_id, parents[2].id)
        self.assertEqual(parents[2].status, "paused")
        self.assertEqual(float(parents[2].progress), 3)
        self.assertEqual(float(parents[2].score), 7)


class MediaStructureSnapshotMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0012_episodewatch_unknown_date")
    migrate_to = ("media", "0013_mediastructuresnapshot")

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        old_apps = executor.loader.project_state([self.migrate_from]).apps
        MediaItem = old_apps.get_model("media", "MediaItem")
        self.media_id = MediaItem.objects.create(
            media_type="tv",
            title="Legacy TV",
            slug="legacy-tv",
            primary_provider="tmdb",
            primary_provider_id="700",
            metadata={
                "raw": {
                    "seasons": [
                        {
                            "season_number": 1,
                            "name": "시즌 1",
                            "episode_count": 8,
                            "air_date": "2020-01-01",
                            "poster_path": "/season.jpg",
                        }
                    ]
                }
            },
        ).id

        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_to])
        self.apps = executor.loader.project_state([self.migrate_to]).apps

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def test_existing_tv_metadata_backfills_a_base_structure_snapshot(self):
        MediaStructureSnapshot = self.apps.get_model("media", "MediaStructureSnapshot")
        snapshot = MediaStructureSnapshot.objects.get(media_id=self.media_id, group_key="")

        self.assertEqual(snapshot.revision, "legacy-groups-only")
        self.assertEqual(snapshot.payload["selected_group"], "1")
        self.assertEqual(snapshot.payload["groups"][0]["item_count"], 8)
        self.assertEqual(
            snapshot.payload["groups"][0]["poster_url"],
            "https://image.tmdb.org/t/p/w342/season.jpg",
        )


class DueDetailRefreshTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="due-refresh")
        for key in ["anilist", "tmdb"]:
            ProviderConfig.objects.update_or_create(provider_key=key, defaults={
                "display_name": key, "enabled": True, "capabilities": ["search", "details"],
            })

    def media(self, provider_id, *, provider="anilist", status=TrackingEntry.Status.PLANNED, refreshed_hours_ago=None):
        metadata = {"raw": {"status": "RELEASING"}}
        if refreshed_hours_ago is not None:
            metadata["detail_refreshed_at"] = (timezone.now() - timedelta(hours=refreshed_hours_ago)).isoformat()
        media = MediaItem.objects.create(
            media_type="anime", title=f"Due {provider_id}", primary_provider=provider,
            primary_provider_id=provider_id, metadata=metadata,
        )
        if status:
            TrackingEntry.objects.create(user=self.user, media=media, status=status)
        return media

    @patch("apps.media.metadata.enrich_media_for_detail")
    def test_refreshes_due_library_works_most_overdue_first(self, enrich):
        never = self.media("1")
        stale = self.media("2", refreshed_hours_ago=48)
        self.media("3", refreshed_hours_ago=1)
        self.media("4", status=TrackingEntry.Status.DROPPED)
        self.media("5", status=None)
        ProviderConfig.objects.filter(provider_key="tmdb").update(enabled=False)
        self.media("6", provider="tmdb")

        self.assertEqual(refresh_due_media_details(limit=5), 2)
        self.assertEqual([call.args[0].pk for call in enrich.call_args_list], [never.pk, stale.pk])
        enrich.reset_mock()
        self.assertEqual(refresh_due_media_details(limit=1), 1)
        self.assertEqual(enrich.call_args.args[0].pk, never.pk)

    @patch("apps.media.metadata.provider_search.fetch_provider_detail", return_value={"status": "RELEASING"})
    def test_fetches_fresh_details_even_when_the_stored_due_time_is_outdated(self, fetch):
        media = self.media("1", refreshed_hours_ago=1)
        # A due time computed earlier (e.g. while a grace period applied) that a fresh check would not give.
        MediaItem._base_manager.filter(pk=media.pk).update(detail_refresh_due_at=timezone.now() - timedelta(hours=1))

        self.assertEqual(refresh_due_media_details(limit=5), 1)
        fetch.assert_called_once_with("anilist", "1", "anime", force=True)
        media.refresh_from_db()
        self.assertGreater(media.detail_refresh_due_at, timezone.now() + timedelta(hours=23))
        self.assertEqual(refresh_due_media_details(limit=5), 0)

    @patch("apps.media.metadata.provider_search.fetch_provider_detail")
    def test_repeated_failures_back_off_until_a_fetch_succeeds(self, fetch):
        media = self.media("1")
        fetch.return_value = {}
        for failures in (1, 2):
            MediaItem._base_manager.filter(pk=media.pk).update(detail_refresh_due_at=timezone.now())
            refresh_due_media_details(limit=5)
            media.refresh_from_db()
            self.assertEqual(media.metadata["detail_refresh_failures"], failures)
        failed_at = datetime.fromisoformat(media.metadata["detail_refresh_failed_at"])
        self.assertEqual(media.detail_refresh_due_at, failed_at + timedelta(minutes=10))
        fetch.return_value = {"status": "RELEASING"}
        MediaItem._base_manager.filter(pk=media.pk).update(detail_refresh_due_at=timezone.now())
        refresh_due_media_details(limit=5)
        media.refresh_from_db()
        self.assertNotIn("detail_refresh_failures", media.metadata)

    @patch("apps.media.metadata.provider_search.fetch_provider_detail", return_value={"status": "RELEASING", "episodes": 24})
    def test_background_refresh_moves_totals_that_followed_the_provider(self, fetch):
        media = self.media("1")
        media.metadata = {"raw": {"status": "RELEASING", "episodes": 12}}
        media.save()
        following = TrackingEntry.objects.get(media=media)
        following.total = 12
        following.progress = 5
        following.save()
        other = get_user_model().objects.create_user(username="due-refresh-other")
        custom = TrackingEntry.objects.create(user=other, media=media, total=10, progress=3)
        empty = TrackingEntry.objects.create(user=other, media=media, playthrough=2)

        refresh_due_media_details(limit=5)

        for entry in (following, custom, empty):
            entry.refresh_from_db()
        # Totals that tracked the provider move to the new count; one the user set is kept.
        self.assertEqual((following.total, custom.total, empty.total), (24, 10, 24))
        self.assertEqual(following.progress, 5)
        self.assertTrue(TrackingEvent.objects.filter(entry=following, payload__source="metadata_refresh").exists())

    def test_a_media_saved_during_the_fetch_keeps_that_version(self):
        for detail in ({"status": "FINISHED"}, {}):
            with self.subTest(detail=detail):
                media = self.media(f"saved-{bool(detail)}")

                def save_meanwhile(*args, **kwargs):
                    concurrent = MediaItem.objects.get(pk=media.pk)
                    concurrent.title = "Saved meanwhile"
                    concurrent.save(update_fields=["title", "updated_at"])
                    return detail

                with patch("apps.media.metadata.provider_search.fetch_provider_detail", side_effect=save_meanwhile):
                    refresh_due_media_details(limit=1)
                media.refresh_from_db()
                self.assertEqual(media.title, "Saved meanwhile")
                self.assertEqual(media.metadata, {"raw": {"status": "RELEASING"}})

    @patch("apps.media.metadata.enrich_media_for_detail", side_effect=RuntimeError("unexpected"))
    def test_an_unexpected_failure_waits_for_the_retry_delay(self, enrich):
        media = self.media("1")

        with self.assertLogs("apps.media.metadata", level="ERROR"):
            self.assertEqual(refresh_due_media_details(limit=5), 1)
        media.refresh_from_db()
        self.assertIn("detail_refresh_failed_at", media.metadata)
        self.assertGreater(media.detail_refresh_due_at, timezone.now())
        self.assertEqual(refresh_due_media_details(limit=5), 0)
