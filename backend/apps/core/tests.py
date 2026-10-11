import base64
import io
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone as datetime_timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

import pyotp
from PIL import Image
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import DatabaseError, IntegrityError, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import Client, RequestFactory, TestCase, TransactionTestCase, override_settings
from plot.test_client import CatalogClient as Client
from django.utils import timezone
from ninja.errors import HttpError

from apps.media.models import EpisodeWatch, MediaItem, MediaList, MediaListItem, TrackingEntry, TrackingEvent

from .login_service import client_address, reserve_login_attempt
from apps.media.tracking import create_tv_season_tracking
from apps.media.tracking_schemas import TrackingEntryCreateIn

from .data_transfer import export_user_data, import_user_data
from .data_transfer_validation import validate_backup_document
from .models import PasskeyCredential, UserPreferences, UserSecurity, get_user_preferences
from .security import (
    SECURITY_SUDO_SESSION_KEY,
    TotpVerificationResult,
    encrypt_secret,
    matching_totp_timecode,
    verify_totp_for_security,
)


def make_image_bytes(image_format: str = "PNG", size: tuple[int, int] = (480, 320)) -> bytes:
    output = io.BytesIO()
    Image.new("RGB", size, (37, 112, 186)).save(output, format=image_format)
    return output.getvalue()


class HealthApiTests(TestCase):
    def test_health_reflects_database_availability(self):
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})

        with patch("plot.api.connection.cursor", side_effect=DatabaseError("unavailable")):
            response = self.client.get("/api/health")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json(), {"status": "unavailable"})


class UserSettingsApiTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="settings-user",
            email="settings@example.com",
            password="Initial-pass-123",
        )
        self.client = Client(enforce_csrf_checks=True)
        self.client.force_login(self.user)
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value

    def patch(self, path: str, payload: dict):
        return self.client.patch(
            path,
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def post(self, path: str, payload: dict):
        return self.client.post(
            path,
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_theme_preference_is_validated_saved_and_exported(self):
        self.assertEqual(self.client.get("/api/auth/preferences").json()["theme"], "system")
        for theme in ("dark", "light", "system"):
            response = self.patch("/api/auth/preferences", {"theme": theme})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["theme"], theme)
            self.assertEqual(self.client.get("/api/bootstrap").json()["preferences"]["theme"], theme)
        self.assertEqual(self.patch("/api/auth/preferences", {"theme": "invalid"}).status_code, 400)
        self.patch("/api/auth/preferences", {"theme": "dark"})
        payload = json.loads(self.client.get("/api/auth/data/export").content)
        self.assertEqual(payload["preferences"]["theme"], "dark")
        self.patch("/api/auth/preferences", {"theme": "light"})
        response = self.client.post(
            "/api/auth/data/import",
            {"file": SimpleUploadedFile("backup.json", json.dumps(payload).encode(), content_type="application/json")},
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(get_user_preferences(self.user).theme, "dark")
        del payload["preferences"]["theme"]
        response = self.client.post(
            "/api/auth/data/import",
            {"file": SimpleUploadedFile("backup.json", json.dumps(payload).encode(), content_type="application/json")},
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(get_user_preferences(self.user).theme, "dark")

    def test_voice_actor_visibility_is_saved_and_restored(self):
        self.assertTrue(self.client.get("/api/auth/preferences").json()["show_voice_actor_info"])
        response = self.patch("/api/auth/preferences", {"show_voice_actor_info": False})
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["show_voice_actor_info"])
        self.assertFalse(self.client.get("/api/bootstrap").json()["preferences"]["show_voice_actor_info"])

        exported = self.client.get("/api/auth/data/export")
        self.assertFalse(json.loads(exported.content)["preferences"]["show_voice_actor_info"])
        self.patch("/api/auth/preferences", {"show_voice_actor_info": True})
        imported = self.client.post(
            "/api/auth/data/import",
            {"file": SimpleUploadedFile("backup.json", exported.content, content_type="application/json")},
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(imported.status_code, 200)
        self.assertFalse(get_user_preferences(self.user).show_voice_actor_info)

    def test_bootstrap_combines_user_preferences_and_compact_library(self):
        preferences = get_user_preferences(self.user)
        preferences.locale = "ja-JP"
        preferences.save(update_fields=["locale", "updated_at"])
        media = MediaItem.objects.create(
            media_type="book",
            title="Bootstrap Book",
            primary_provider="open-library",
            primary_provider_id="/works/bootstrap",
            metadata={
                "normalized": {
                    "description": "This detail is not needed by a list response",
                    "characters": [{"name": "Unused"}],
                    "media_status": "RELEASED",
                    "release_date": "2024-01-02",
                    "progress_unit": "page",
                }
            },
        )
        entry = TrackingEntry.objects.create(user=self.user, media=media, status="in_progress", progress=12)

        response = self.client.get("/api/bootstrap")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["user"]["id"], self.user.id)
        self.assertEqual(payload["preferences"]["locale"], "ja-JP")
        self.assertEqual(payload["library"][0]["id"], entry.id)
        self.assertEqual(payload["library"][0]["progress"]["unit"], "page")
        self.assertNotIn("description", payload["library"][0])
        self.assertNotIn("characters", payload["library"][0])
        self.assertNotIn("notes", payload["library"][0])

    def test_preferences_profile_and_password_are_persisted(self):
        response = self.client.get("/api/auth/preferences")
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["setup_completed"])
        self.assertEqual(response.json()["date_format"], "yyyy-mm-dd")
        self.assertEqual(response.json()["library_grouping"], "status")
        self.assertEqual(response.json()["duplicate_display"], "latest")
        self.assertEqual(response.json()["library_sort"], "recent")
        self.assertEqual(response.json()["related_link_behavior"], "internal")
        self.assertFalse(response.json()["complete_all_tv_seasons"])
        self.assertEqual(response.json()["avatar_data_url"], "")
        self.assertEqual(response.json()["home_background_url"], "")
        self.assertEqual(response.json()["home_sections"][0]["key"], "in_progress")

        png_data_url = f"data:image/png;base64,{base64.b64encode(make_image_bytes()).decode('ascii')}"
        response = self.patch(
            "/api/auth/preferences",
            {
                "setup_completed": True,
                "date_format": "yyyy.mm.dd",
                "time_format": "12h",
                "week_starts_on": "sunday",
                "locale": "ja-JP",
                "set_finished_on_complete": False,
                "complete_all_tv_seasons": True,
                "library_grouping": "none",
                "duplicate_display": "all",
                "library_sort": "progress",
                "related_link_behavior": "external",
                "avatar_data_url": png_data_url,
                "home_sections": [{"key": "recent", "limit": 8}, {"key": "book", "limit": 6}],
            },
        )
        self.assertEqual(response.status_code, 200)
        preferences = UserPreferences.objects.get(user=self.user)
        self.assertTrue(preferences.setup_completed)
        self.assertEqual(preferences.date_format, "yyyy.mm.dd")
        self.assertFalse(preferences.set_finished_on_complete)
        self.assertTrue(preferences.complete_all_tv_seasons)
        self.assertEqual(preferences.library_grouping, "none")
        self.assertEqual(preferences.duplicate_display, "all")
        self.assertEqual(preferences.library_sort, "progress")
        self.assertEqual(preferences.related_link_behavior, "external")
        self.assertTrue(preferences.avatar_data_url.startswith("data:image/webp;base64,"))
        self.assertEqual(preferences.home_sections, [{"key": "recent", "limit": 8}, {"key": "book", "limit": 6}])

        invalid = self.patch("/api/auth/preferences", {"home_sections": [{"key": "recent", "limit": 50}]})
        self.assertEqual(invalid.status_code, 400)
        invalid_avatar = self.patch("/api/auth/preferences", {"avatar_data_url": "data:image/svg+xml;base64,PHN2Zz4="})
        self.assertEqual(invalid_avatar.status_code, 400)
        undecodable_avatar = self.patch("/api/auth/preferences", {"avatar_data_url": "data:image/png;base64,aGVsbG8="})
        self.assertEqual(undecodable_avatar.status_code, 400)
        invalid_behavior = self.patch("/api/auth/preferences", {"related_link_behavior": "new-tab"})
        self.assertEqual(invalid_behavior.status_code, 400)
        invalid_sort = self.patch("/api/auth/preferences", {"library_sort": "random"})
        self.assertEqual(invalid_sort.status_code, 400)

        response = self.patch(
            "/api/auth/profile",
            {"username": "renamed-user", "email": "settings@example.com"},
        )
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.username, "renamed-user")

        response = self.patch("/api/auth/profile", {"email": "  Renamed@Example.COM  "})
        self.assertEqual(response.status_code, 403)
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "settings@example.com")

        response = self.post(
            "/api/auth/security/sudo",
            {"current_password": "Initial-pass-123"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertIsNotNone(response.json()["sudo_mode_expires_at"])

        response = self.patch("/api/auth/profile", {"email": "  Renamed@Example.COM  "})
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "renamed@example.com")

        response = self.post(
            "/api/auth/change-password",
            {"current_password": "Initial-pass-123", "new_password": "Changed-pass-456"},
        )
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("Changed-pass-456"))
        self.assertIsNone(self.client.get("/api/auth/security").json()["sudo_mode_expires_at"])

    def test_user_data_can_be_exported_imported_and_reimported(self):
        preferences = get_user_preferences(self.user)
        preferences.locale = "ja-JP"
        preferences.library_sort = "progress"
        preferences.home_sections = [{"key": "recent", "limit": 8}]
        preferences.save(update_fields=["locale", "library_sort", "home_sections", "updated_at"])
        media = MediaItem.objects.create(
            media_type="tv",
            title="Backup TV",
            primary_provider="tmdb",
            primary_provider_id="backup-tv",
            metadata={"overview": "backup"},
        )
        parent = TrackingEntry.objects.create(
            user=self.user,
            media=media,
            status="in_progress",
            progress=2,
            total=8,
        )
        entry = TrackingEntry.objects.create(
            user=self.user,
            media=media,
            parent_entry=parent,
            season_number=1,
            season_title="시즌 1",
            status="in_progress",
            progress=2,
            total=8,
            notes="keep this",
        )
        watched_at = timezone.now() - timedelta(days=2)
        EpisodeWatch.objects.create(
            entry=entry,
            episode_number=2,
            provider_episode_id="episode-2",
            watched_at=watched_at,
        )
        event = TrackingEvent.objects.create(entry=entry, kind="progress_changed", payload={"from": 1, "to": 2})
        occurred_at = timezone.now() - timedelta(days=1)
        TrackingEvent.objects.filter(pk=event.pk).update(occurred_at=occurred_at)
        media_list = MediaList.objects.create(
            user=self.user,
            title="다시 볼 작품",
            description="백업할 리스트",
        )
        MediaListItem.objects.create(media_list=media_list, media=media, position=0)

        exported = self.client.get("/api/auth/data/export")

        self.assertEqual(exported.status_code, 200)
        self.assertIn("attachment;", exported["Content-Disposition"])
        payload = json.loads(exported.content)
        self.assertEqual(payload["format"], "plot-data-export")
        self.assertEqual(payload["version"], 2)
        self.assertEqual(payload["preferences"]["locale"], "ja-JP")
        self.assertEqual(payload["preferences"]["library_sort"], "progress")
        self.assertEqual(len(payload["media"]), 1)
        self.assertEqual(len(payload["trackings"]), 2)
        self.assertEqual(payload["lists"][0]["title"], "다시 볼 작품")
        self.assertEqual(payload["lists"][0]["items"], [{"media_ref": "media-1"}])
        self.assertNotIn("email", payload)
        self.assertNotIn("password", exported.content.decode("utf-8"))

        imported_user = get_user_model().objects.create_user(
            username="import-user",
            email="import@example.com",
            password="Strong-pass-123",
        )
        imported_client = Client(enforce_csrf_checks=True)
        imported_client.force_login(imported_user)
        imported_client.get("/api/auth/csrf")
        csrf = imported_client.cookies["csrftoken"].value
        untouched_media = MediaItem.objects.create(media_type="movie", title="Untouched movie")
        untouched_entry = TrackingEntry.objects.create(
            user=imported_user,
            media=untouched_media,
            status="planned",
        )
        same_title_list = MediaList.objects.create(
            user=imported_user,
            title="다시 볼 작품",
            description="기존 사용자의 리스트",
        )
        MediaListItem.objects.create(media_list=same_title_list, media=untouched_media, position=0)

        def upload_export():
            return imported_client.post(
                "/api/auth/data/import",
                data={
                    "file": SimpleUploadedFile(
                        "plot-backup.json",
                        exported.content,
                        content_type="application/json",
                    )
                },
                HTTP_X_CSRFTOKEN=csrf,
            )

        imported = upload_export()

        self.assertEqual(imported.status_code, 200)
        self.assertEqual(
            imported.json(),
            {"media_count": 1, "tracking_count": 2, "episode_watch_count": 1, "event_count": 1},
        )
        imported_entry = TrackingEntry.objects.get(user=imported_user, media=media, season_number=1)
        self.assertEqual(imported_entry.status, "in_progress")
        self.assertEqual(imported_entry.notes, "keep this")
        self.assertIsNotNone(imported_entry.parent_entry_id)
        imported_watch = imported_entry.episode_watches.get()
        self.assertEqual(imported_watch.episode_number, 2)
        self.assertEqual(imported_watch.watched_at, watched_at)
        imported_event = imported_entry.events.get()
        self.assertEqual(imported_event.payload, {"from": 1, "to": 2})
        self.assertEqual(imported_event.occurred_at, occurred_at)
        imported_preferences = get_user_preferences(imported_user)
        self.assertEqual(imported_preferences.locale, "ja-JP")
        self.assertEqual(imported_preferences.library_sort, "progress")
        self.assertEqual(imported_preferences.home_sections, [{"key": "recent", "limit": 8}])
        self.assertTrue(TrackingEntry.objects.filter(pk=untouched_entry.pk, status="planned").exists())
        imported_list = MediaList.objects.get(user=imported_user, backup_id=media_list.backup_id)
        self.assertEqual(imported_list.description, "백업할 리스트")
        self.assertEqual(imported_list.items.get().media, imported_entry.media)
        same_title_list.refresh_from_db()
        self.assertEqual(same_title_list.description, "기존 사용자의 리스트")
        self.assertEqual(same_title_list.items.get().media, untouched_media)

        reimported = upload_export()
        self.assertEqual(reimported.status_code, 200)
        self.assertEqual(TrackingEntry.objects.filter(user=imported_user, media=media).count(), 2)
        imported_entry.refresh_from_db()
        self.assertEqual(imported_entry.episode_watches.count(), 1)
        self.assertEqual(imported_entry.events.count(), 1)
        self.assertEqual(MediaList.objects.filter(user=imported_user, title="다시 볼 작품").count(), 2)
        self.assertEqual(MediaList.objects.filter(user=imported_user, backup_id=media_list.backup_id).count(), 1)

    def test_user_data_import_rejects_invalid_or_untrusted_files(self):
        # Not JSON, and JSON Python reads but cannot store or read: NaN, Infinity and an integer too long to read.
        for name, content in [("invalid", b"not-json"), ("nan", b'{"a": NaN}'), ("infinity", b'{"a": -Infinity}'),
                              ("long-integer", b'{"a": ' + b"9" * 5000 + b"}"), ("deep", b"[" * 100_000 + b"]" * 100_000),
                              # A NUL character, which PostgreSQL cannot store, anywhere in the file.
                              ("nul", b'{"format": "plot-data-export", "media": [{"title": "a\\u0000b"}]}')]:
            invalid = SimpleUploadedFile(f"{name}.json", content, content_type="application/json")
            response = self.client.post(
                "/api/auth/data/import",
                data={"file": invalid},
                HTTP_X_CSRFTOKEN=self.csrf,
            )
            self.assertEqual(response.status_code, 400, name)
            self.assertEqual(response.json()["detail"], "올바른 JSON 백업 파일이 아닙니다", name)

        wrong_format = SimpleUploadedFile(
            "wrong.json",
            json.dumps({"format": "other", "version": 1, "preferences": {}, "media": [], "trackings": []}).encode(),
            content_type="application/json",
        )
        response = self.client.post(
            "/api/auth/data/import",
            data={"file": wrong_format},
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(response.status_code, 400)

        invalid_value = SimpleUploadedFile(
            "invalid-value.json",
            json.dumps(
                {
                    "format": "plot-data-export",
                    "version": 1,
                    "preferences": {},
                    "media": [
                        {
                            "ref": "media-1",
                            "media_type": "movie",
                            "title": "Invalid value",
                            "external_ids": [],
                        }
                    ],
                    "trackings": [
                        {
                            "media_ref": "media-1",
                            "status": "planned",
                            "playthrough": 1,
                            "started_on": [],
                        }
                    ],
                }
            ).encode(),
            content_type="application/json",
        )
        response = self.client.post(
            "/api/auth/data/import",
            data={"file": invalid_value},
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(response.status_code, 400)

    def test_backup_validation_reports_duplicate_references_and_invalid_dates_before_apply(self):
        duplicate = {
            "format": "plot-data-export",
            "version": 1,
            "preferences": {},
            "media": [
                {"ref": "same", "media_type": "movie", "title": "First"},
                {"ref": "same", "media_type": "movie", "title": "Second"},
            ],
            "trackings": [],
        }
        with self.assertRaisesMessage(HttpError, "작품 참조가 중복되었습니다"):
            validate_backup_document(duplicate)

        invalid_date = {
            "format": "plot-data-export",
            "version": 1,
            "preferences": {},
            "media": [{"ref": "media-1", "media_type": "movie", "title": "Movie"}],
            "trackings": [{
                "media_ref": "media-1",
                "status": "planned",
                "playthrough": 1,
                "started_on": "2026-02-30",
            }],
        }
        with self.assertRaisesMessage(HttpError, "시작 날짜 값이 올바르지 않습니다"):
            validate_backup_document(invalid_date)

    def backup_with_tracking(self, **tracking):
        return {
            "format": "plot-data-export",
            "version": 1,
            "preferences": {},
            "media": [{"ref": "media-1", "media_type": "movie", "title": "복원할 영화", "slug": "restore-movie"}],
            "trackings": [{"media_ref": "media-1", "status": "completed", "playthrough": 1, **tracking}],
        }

    def import_backup(self, user, document):
        return import_user_data(user, document, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)

    def test_backup_activity_changes_hold_plain_values(self):
        created = {"kind": "created", "payload": {"from": None, "to": {"status": "completed", "playthrough": 1}}}
        scored = {"kind": "score_changed", "payload": {"from": 7, "to": 8.5}}
        validate_backup_document(self.backup_with_tracking(events=[created, scored]))
        # A change holding a structure could not be given as the change's before and after values.
        for value in ({"score": 8}, [8]):
            with self.subTest(value=value), self.assertRaisesMessage(HttpError, "활동 기록의 변경 값이 올바르지 않습니다"):
                validate_backup_document(self.backup_with_tracking(events=[{"kind": "score_changed", "payload": {"from": 7, "to": value}}]))

    def test_restored_activity_events_keep_the_shape_the_app_saves(self):
        events = [
            {"kind": "created", "payload": {"field": "tracking", "from": None, "source": "create",
                                            "to": {"status": "planned", "progress": 0.0, "score": None, "playthrough": 1, "cover": "x"}}},
            {"kind": "progress_changed", "payload": {"field": "progress", "from": 3.0, "to": 4.0, "source": "progress_adjustment",
                                                     "requested_delta": 1, "applied_delta": 1, "note": "dropped"}},
            {"kind": "status_changed", "payload": {"from": "planned", "to": "completed", "source": "patch"}},
            {"kind": "started_on_changed", "payload": {"field": "started_on", "from": None, "to": "2026-10-01", "source": "patch"}},
        ]
        self.import_backup(self.user, self.backup_with_tracking(events=events))
        # Events the app could have saved come back as they were, other plain keys included.
        self.assertEqual(
            list(TrackingEvent.objects.filter(entry__user=self.user).order_by("id").values_list("kind", "payload")),
            [(event["kind"], event["payload"]) for event in events],
        )

    def test_restored_progress_changes_hold_values_activity_can_compare(self):
        values = [("10", 12), (" 7.5 ", 3), (True, -1), (10**309, 5), ("많이", 10_000_001), (None, 2)]
        events = [{"kind": "progress_changed", "payload": {"from": before, "to": after, "source": "patch"}} for before, after in values]
        self.import_backup(self.user, self.backup_with_tracking(events=events))
        # Text holding a progress value becomes that number; anything outside the range is none.
        self.assertEqual(
            list(TrackingEvent.objects.filter(entry__user=self.user).order_by("id").values_list("payload", flat=True)),
            [{"from": before, "to": after, "source": "patch"}
             for before, after in [(10.0, 12), (7.5, 3), (None, None), (None, 5), (None, None), (None, 2)]],
        )

    def test_backup_activity_changes_must_be_plain_values_while_other_keys_stay(self):
        kept = [
            # Kinds the app no longer writes, and whatever a creation recorded, come back as they were.
            {"kind": "rating_changed", "payload": {"from": 1, "to": "2", "source": "legacy"}},
            {"kind": "created", "payload": {"from": None, "to": {"status": "planned", "tags": ["a"], "repeats": 0}}},
            {"kind": "status_changed", "payload": {"from": "planned", "to": "watching", "context": {"device": "tv"}}},
        ]
        self.import_backup(self.user, self.backup_with_tracking(events=kept))
        self.assertEqual(
            list(TrackingEvent.objects.filter(entry__user=self.user).order_by("id").values_list("kind", "payload")),
            [(event["kind"], event["payload"]) for event in kept],
        )
        for value in ([8], {"score": 8}, float("nan")):
            event = {"kind": "score_changed", "payload": {"from": 7, "to": value}}
            with self.subTest(value=value), self.assertRaisesMessage(HttpError, "활동 기록의 변경 값이 올바르지 않습니다"):
                validate_backup_document(self.backup_with_tracking(events=[event]))

    def test_backup_records_restore_any_repeat_count_the_database_holds(self):
        # Nothing reads the old repeat count any more, so a record holding 0 still restores.
        self.import_backup(self.user, self.backup_with_tracking(repeats=0))
        self.assertEqual(TrackingEntry.objects.get(user=self.user, media__title="복원할 영화").repeats, 0)

    def test_restored_tmdb_titles_are_stored_clean(self):
        document = {
            "format": "plot-data-export", "version": 2, "preferences": {},
            # A backup of the current release names the title contract its original title follows.
            "media": [{"ref": "media-1", "media_type": "movie", "title": "밤의 항구 - Night Harbor", "original_title": "Night Harbor",
                       "primary_provider": "tmdb", "primary_provider_id": "75", "metadata": {"contract_versions": {"titles": 2}}}],
            "trackings": [{"media_ref": "media-1", "status": "planned", "playthrough": 1}],
        }
        self.import_backup(self.user, document)
        self.assertEqual(MediaItem.objects.get(primary_provider="tmdb", primary_provider_id="75").title, "밤의 항구")

    def test_backup_tracking_values_follow_the_app_rules(self):
        # Values the app refuses when saving are refused on restore too.
        for tracking, message in [
            ({"score": 99}, "평점 값이 올바르지 않습니다"),
            ({"started_on": "2026-09-28", "finished_on": "2026-09-01"}, "시작 날짜와 종료 날짜 값이 올바르지 않습니다"),
            ({"total": 10_000_001}, "전체 분량 값이 올바르지 않습니다"),
            # Beyond what the database's integer columns hold.
            ({"repeats": 2**31}, "반복 횟수 값이 올바르지 않습니다"),
            ({"playthrough": 2**40}, "회차 값이 올바르지 않습니다"),
            ({"notes": "x" * 20_001}, "메모 값이 올바르지 않습니다"),
            # Nothing done is dated ahead of now.
            ({"finished_on": (timezone.localdate() + timedelta(days=3)).isoformat()}, "시작 날짜와 종료 날짜 값이 올바르지 않습니다"),
            (
                {"episode_watches": [{"episode_number": 1, "watched_at": (timezone.now() + timedelta(hours=1)).isoformat()}]},
                "시청 시각 값이 올바르지 않습니다",
            ),
        ]:
            with self.subTest(fields=sorted(tracking)), self.assertRaisesMessage(HttpError, message):
                validate_backup_document(self.backup_with_tracking(**tracking))

        # Progress beyond the total is trimmed, as when saving in the app.
        self.import_backup(self.user, self.backup_with_tracking(status="in_progress", progress=12, total=2, score=8.5))
        restored = TrackingEntry.objects.get(user=self.user, media__title="복원할 영화")
        self.assertEqual((restored.progress, restored.total, restored.score), (Decimal("2.0"), 2, Decimal("8.5")))

        # A completed record covers its whole total, as the app keeps it when saving.
        self.import_backup(self.user, self.backup_with_tracking(progress=5, total=12))
        restored.refresh_from_db()
        self.assertEqual((restored.status, restored.progress), ("completed", Decimal("12.0")))
        self.import_backup(self.user, self.backup_with_tracking(status="in_progress", progress=5, total=12))
        restored.refresh_from_db()
        self.assertEqual(restored.progress, Decimal("5.0"))

        # Progress too large to round is capped instead of failing with a server error.
        self.import_backup(self.user, self.backup_with_tracking(progress=1e27))
        restored.refresh_from_db()
        self.assertEqual(restored.progress, Decimal(10_000_000))

        # A date marked unknown holds no date, as when saving in the app; its order is not checked either.
        self.import_backup(self.user, self.backup_with_tracking(
            started_on="2026-09-28", started_on_unknown=True, finished_on="2026-09-01", finished_on_unknown=False,
        ))
        restored.refresh_from_db()
        self.assertEqual(
            (restored.started_on, restored.started_on_unknown, restored.finished_on), (None, True, date(2026, 9, 1)),
        )

    def test_tv_specials_created_in_the_app_survive_a_backup_round_trip(self):
        media = MediaItem.objects.create(
            media_type="tv", title="특별편이 있는 드라마", primary_provider="tmdb", primary_provider_id="specials-tv",
        )
        parent = TrackingEntry.objects.create(user=self.user, media=media, status="in_progress")
        with patch("apps.media.tracking.get_or_refresh_structure", return_value={
            "groups": [{"id": "0", "number": 0, "title": "Specials", "item_count": 2}],
        }):
            specials = create_tv_season_tracking(self.user, parent.pk, 0, TrackingEntryCreateIn())
        self.assertEqual(specials.season_number, 0)

        restored_user = get_user_model().objects.create_user(username="specials-restore")
        self.import_backup(restored_user, export_user_data(self.user))
        restored = TrackingEntry.objects.get(user=restored_user, season_number=0)
        self.assertEqual(restored.parent_entry.season_number, None)
        self.assertEqual(restored.season_title, specials.season_title)

    def test_restore_does_not_attach_a_provider_work_to_another_work_with_its_address(self):
        theatrical = MediaItem.objects.create(
            media_type="movie", title="두 개의 결말", primary_provider="tmdb", primary_provider_id="theatrical-cut",
        )
        self.import_backup(self.user, {
            "format": "plot-data-export",
            "version": 2,
            "media": [{
                "ref": "media-1",
                "media_type": "movie",
                "title": "두 개의 결말",
                "slug": theatrical.slug,
                "primary_provider": "tmdb",
                "primary_provider_id": "directors-cut",
                "external_ids": [{"provider": "tmdb", "provider_id": "directors-cut", "media_type": "movie"}],
            }],
            "trackings": [{"media_ref": "media-1", "status": "completed", "playthrough": 1}],
        })

        directors_cut = MediaItem.objects.get(primary_provider="tmdb", primary_provider_id="directors-cut")
        self.assertNotEqual(directors_cut.pk, theatrical.pk)
        self.assertNotEqual(directors_cut.slug, theatrical.slug)
        self.assertEqual(TrackingEntry.objects.get(user=self.user).media, directors_cut)
        self.assertFalse(theatrical.external_ids.exists())
        self.assertEqual(list(directors_cut.external_ids.values_list("provider_id", flat=True)), ["directors-cut"])

    def test_restore_finds_a_work_without_provider_id_by_its_address_only(self):
        handwritten = MediaItem.objects.create(media_type="book", title="손으로 적은 목록")
        same_title = MediaItem.objects.create(
            media_type="book", title="서점의 책", primary_provider="kakao-books", primary_provider_id="9788900000001",
        )
        self.import_backup(self.user, {
            "format": "plot-data-export",
            "version": 2,
            "media": [
                {"ref": "handwritten", "media_type": "book", "title": "손으로 적은 목록", "slug": handwritten.slug},
                {"ref": "unlisted", "media_type": "book", "title": "서점의 책", "slug": same_title.slug},
            ],
            "trackings": [
                {"media_ref": "handwritten", "status": "planned", "playthrough": 1},
                {"media_ref": "unlisted", "status": "planned", "playthrough": 1},
            ],
        })

        restored = {entry.media_id for entry in TrackingEntry.objects.filter(user=self.user)}
        self.assertIn(handwritten.pk, restored)
        self.assertNotIn(same_title.pk, restored)
        self.assertEqual(MediaItem.objects.filter(media_type="book").count(), 3)

    def test_restore_keeps_handwritten_works_apart_when_a_provider_work_has_their_address(self):
        provider_work = MediaItem.objects.create(
            media_type="book", title="같은 제목", primary_provider="kakao-books", primary_provider_id="9788936434595",
        )
        self.assertEqual(provider_work.slug, "같은-제목")
        document = {
            "format": "plot-data-export",
            "version": 2,
            "media": [
                {"ref": "first", "media_type": "book", "title": "같은 제목", "slug": "같은-제목"},
                {"ref": "second", "media_type": "book", "title": "같은 제목", "slug": "같은-제목-2"},
            ],
            "trackings": [
                {"media_ref": "first", "status": "planned", "playthrough": 1},
                {"media_ref": "second", "status": "completed", "playthrough": 1},
            ],
        }
        self.import_backup(self.user, document)

        entries = TrackingEntry.objects.filter(user=self.user).select_related("media")
        by_status = {entry.status: entry.media for entry in entries}
        self.assertEqual(len(entries), 2)
        self.assertNotEqual(by_status["planned"].pk, by_status["completed"].pk)
        self.assertNotIn(provider_work.pk, {by_status["planned"].pk, by_status["completed"].pk})
        # The second work keeps its own address; only the one a provider work holds moves.
        self.assertEqual(by_status["completed"].slug, "같은-제목-2")

        # Restoring the same file again finds the moved work instead of making another.
        self.import_backup(self.user, document)
        self.assertEqual(MediaItem.objects.filter(media_type="book").count(), 3)
        self.assertEqual(TrackingEntry.objects.filter(user=self.user).count(), 2)

    def test_backup_apply_rolls_back_preferences_media_and_tracking_after_late_failure(self):
        payload = {
            "format": "plot-data-export",
            "version": 1,
            "preferences": {"theme": "dark"},
            "media": [{
                "ref": "media-1",
                "media_type": "movie",
                "title": "Rollback Movie",
                "slug": "rollback-movie",
                "external_ids": [],
            }],
            "trackings": [{
                "media_ref": "media-1",
                "status": "planned",
                "playthrough": 1,
            }],
            "lists": [{
                "title": "Rollback List",
                "description": "",
                "items": [{"media_ref": "media-1"}],
            }],
        }
        with patch(
            "apps.media.smart_lists.MediaListItem.objects.bulk_create",
            side_effect=RuntimeError("late apply failure"),
        ):
            with self.assertRaisesMessage(RuntimeError, "late apply failure"):
                import_user_data(
                    self.user,
                    payload,
                    validate_home_sections=lambda value: value,
                    validate_avatar=lambda value: value,
                )

        self.assertEqual(get_user_preferences(self.user).theme, "system")
        self.assertFalse(MediaItem.objects.filter(title="Rollback Movie").exists())
        self.assertFalse(TrackingEntry.objects.filter(user=self.user).exists())
        self.assertFalse(MediaList.objects.filter(user=self.user, title="Rollback List").exists())

    def test_profile_email_is_required_when_changed_and_unique_case_insensitively(self):
        get_user_model().objects.create_user(
            username="email-owner",
            email="owner@example.com",
            password="Strong-pass-123",
        )

        self.assertEqual(self.patch("/api/auth/profile", {"email": ""}).status_code, 400)
        self.assertEqual(
            self.post("/api/auth/security/sudo", {"current_password": "Initial-pass-123"}).status_code,
            200,
        )
        self.assertEqual(self.patch("/api/auth/profile", {"email": "OWNER@EXAMPLE.COM"}).status_code, 409)
        overlong_email = f"{'a' * 64}@{'b' * 63}.{'c' * 63}.{'d' * 62}"
        self.assertEqual(len(overlong_email), 255)
        self.assertEqual(self.patch("/api/auth/profile", {"email": overlong_email}).status_code, 400)
        self.assertEqual(self.patch("/api/auth/profile", {}).status_code, 400)
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "settings@example.com")

    def test_avatar_upload_is_verified_resized_to_webp_and_can_be_deleted(self):
        upload = SimpleUploadedFile(
            "portrait.jpg",
            make_image_bytes("JPEG", (600, 300)),
            content_type="application/octet-stream",
        )
        response = self.client.post(
            "/api/auth/avatar",
            data={"file": upload},
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(response.status_code, 200)
        avatar_data_url = response.json()["avatar_data_url"]
        self.assertTrue(avatar_data_url.startswith("data:image/webp;base64,"))

        encoded = avatar_data_url.split(",", 1)[1]
        with Image.open(io.BytesIO(base64.b64decode(encoded))) as avatar:
            self.assertEqual(avatar.format, "WEBP")
            self.assertEqual(avatar.size, (256, 256))

        preferences = UserPreferences.objects.get(user=self.user)
        self.assertEqual(preferences.avatar_data_url, avatar_data_url)

        corrupted = SimpleUploadedFile("broken.png", b"not an image", content_type="image/png")
        invalid = self.client.post(
            "/api/auth/avatar",
            data={"file": corrupted},
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(invalid.status_code, 400)
        preferences.refresh_from_db()
        self.assertEqual(preferences.avatar_data_url, avatar_data_url)

        gif = SimpleUploadedFile("animated.gif", make_image_bytes("GIF"), content_type="image/gif")
        unsupported = self.client.post(
            "/api/auth/avatar",
            data={"file": gif},
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(unsupported.status_code, 400)

        deleted = self.client.delete("/api/auth/avatar", HTTP_X_CSRFTOKEN=self.csrf)
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json()["avatar_data_url"], "")
        preferences.refresh_from_db()
        self.assertEqual(preferences.avatar_data_url, "")

    def test_nonblank_emails_are_database_unique_but_legacy_blanks_are_allowed(self):
        get_user_model().objects.create_user(username="blank-one", email="", password="Strong-pass-123")
        get_user_model().objects.create_user(username="blank-two", email="", password="Strong-pass-123")
        get_user_model().objects.create_user(
            username="unique-email",
            email="unique@example.com",
            password="Strong-pass-123",
        )

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                get_user_model().objects.create_user(
                    username="duplicate-email",
                    email="UNIQUE@EXAMPLE.COM",
                    password="Strong-pass-123",
                )

    def test_status_changes_fill_empty_dates_from_preferences(self):
        media = MediaItem.objects.create(media_type="anime", title="Date automation test")
        entry = TrackingEntry.objects.create(user=self.user, media=media, status=TrackingEntry.Status.PLANNED)

        today = {"date": timezone.localdate().isoformat(), "unknown": False}
        response = self.patch(f"/api/media/trackings/{entry.id}", {"status": "in_progress", "dates": {"started": None}})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["trackings"][0]["dates"]["started"], today)

        response = self.patch(f"/api/media/trackings/{entry.id}", {"status": "completed", "dates": {"finished": None}})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["trackings"][0]["dates"]["finished"], today)


@override_settings(PLOT_LOGIN_ATTEMPTS=2, PLOT_LOGIN_LOCK_SECONDS=60)
class LoginThrottleTests(TestCase):
    def setUp(self):
        cache.clear()
        get_user_model().objects.create_user(
            username="login-user",
            email="login@example.com",
            password="Strong-pass-123",
        )
        self.client = Client(enforce_csrf_checks=True)
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value

    def login(self, password: str):
        return self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "LOGIN@EXAMPLE.COM", "password": password}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_repeated_failed_logins_are_temporarily_limited(self):
        self.assertEqual(self.login("wrong-one").status_code, 401)
        self.assertEqual(self.login("wrong-two").status_code, 401)
        self.assertEqual(self.login("Strong-pass-123").status_code, 429)

    @override_settings(PLOT_LOGIN_ATTEMPTS=100, PLOT_LOGIN_IP_ATTEMPTS=2)
    def test_ip_limit_applies_across_different_identifiers(self):
        for index in range(2):
            response = self.client.post(
                "/api/auth/login",
                data=json.dumps({"email": f"missing-{index}@example.com", "password": "wrong"}),
                content_type="application/json",
                HTTP_X_CSRFTOKEN=self.csrf,
            )
            self.assertEqual(response.status_code, 401)

        limited = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "another@example.com", "password": "wrong"}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(limited.status_code, 429)

    @override_settings(PLOT_LOGIN_ATTEMPTS=100, PLOT_LOGIN_IP_ATTEMPTS=2)
    def test_successful_login_does_not_consume_ip_failure_limit(self):
        self.assertEqual(self.login("Strong-pass-123").status_code, 200)
        self.client.logout()
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value

        for index in range(2):
            response = self.client.post(
                "/api/auth/login",
                data=json.dumps({"email": f"missing-after-success-{index}@example.com", "password": "wrong"}),
                content_type="application/json",
                HTTP_X_CSRFTOKEN=self.csrf,
            )
            self.assertEqual(response.status_code, 401)

        limited = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "limited-after-success@example.com", "password": "wrong"}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(limited.status_code, 429)

    def test_login_input_lengths_are_bounded_before_authentication(self):
        identifier_too_long = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "a" * 255, "password": "wrong"}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(identifier_too_long.status_code, 400)
        self.assertIn("254자 이하", identifier_too_long.json()["detail"])

        password_too_long = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "missing@example.com", "password": "a" * 129}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(password_too_long.status_code, 400)
        self.assertIn("128자 이하", password_too_long.json()["detail"])

    def test_email_login_is_case_insensitive(self):
        response = self.login("Strong-pass-123")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["email"], "login@example.com")

    def test_legacy_username_login_remains_available_for_accounts_without_email(self):
        get_user_model().objects.create_user(
            username="legacy-user",
            email="",
            password="Legacy-pass-123",
        )
        response = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "legacy-user", "password": "Legacy-pass-123"}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["username"], "legacy-user")


@override_settings(
    PLOT_LOGIN_ATTEMPTS=5,
    PLOT_LOGIN_IP_ATTEMPTS=100,
    PLOT_LOGIN_LOCK_SECONDS=60,
)
class LoginAttemptReservationTests(TestCase):
    def setUp(self):
        cache.clear()
        self.factory = RequestFactory()

    def request(self, **extra):
        return self.factory.post("/api/auth/login", REMOTE_ADDR="203.0.113.10", **extra)

    def test_parallel_attempts_cannot_exceed_identifier_limit(self):
        request = self.request()

        def reserve(_):
            return reserve_login_attempt(request, "parallel@example.com")

        with ThreadPoolExecutor(max_workers=12) as executor:
            results = list(executor.map(reserve, range(12)))

        limited = [result[2] for result in results]
        self.assertEqual(limited.count(False), 5)
        self.assertEqual(limited.count(True), 7)
        self.assertEqual(cache.get(results[0][0]), 5)
        self.assertEqual(cache.get(results[0][1]), 5)

    @override_settings(PLOT_TRUSTED_PROXY_HOPS=1)
    def test_trusted_proxy_hop_uses_forwarded_client_address(self):
        request = self.request(HTTP_X_FORWARDED_FOR="198.51.100.24")
        self.assertEqual(client_address(request), "198.51.100.24")

    @override_settings(PLOT_TRUSTED_PROXY_HOPS=2)
    def test_multiple_trusted_proxy_hops_select_original_client(self):
        request = self.request(HTTP_X_FORWARDED_FOR="198.51.100.24, 10.0.0.12")
        self.assertEqual(client_address(request), "198.51.100.24")

    @override_settings(PLOT_TRUSTED_PROXY_HOPS=1)
    def test_invalid_forwarded_address_falls_back_to_remote_address(self):
        request = self.request(HTTP_X_FORWARDED_FOR="not-an-address")
        self.assertEqual(client_address(request), "203.0.113.10")


class AccountSecurityApiTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="secure-user",
            email="secure@example.com",
            password="Strong-pass-123",
        )
        self.client = Client(enforce_csrf_checks=True)
        self.client.force_login(self.user)
        cache.clear()
        self.refresh_csrf()

    def refresh_csrf(self):
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value

    def post(self, path: str, payload: dict | None = None):
        return self.client.post(
            path,
            data=json.dumps(payload or {}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def enter_sudo_with_password(self):
        return self.post(
            "/api/auth/security/sudo",
            {"current_password": "Strong-pass-123"},
        )

    def test_sensitive_actions_require_recent_authentication_and_sudo_expires(self):
        status = self.client.get("/api/auth/security")
        self.assertEqual(status.status_code, 200)
        self.assertIsNone(status.json()["sudo_mode_expires_at"])
        self.assertEqual(self.post("/api/auth/security/totp/setup").status_code, 403)

        old_session_key = self.client.session.session_key
        self.assertEqual(
            self.post("/api/auth/security/sudo", {"current_password": "wrong"}).status_code,
            400,
        )
        authenticated = self.enter_sudo_with_password()
        self.assertEqual(authenticated.status_code, 200)
        self.assertIsNotNone(authenticated.json()["sudo_mode_expires_at"])
        self.assertNotEqual(self.client.session.session_key, old_session_key)
        self.assertEqual(self.post("/api/auth/security/totp/setup").status_code, 200)

        session = self.client.session
        sudo_state = session[SECURITY_SUDO_SESSION_KEY]
        sudo_state["issued_at"] -= 301
        session[SECURITY_SUDO_SESSION_KEY] = sudo_state
        session.save()
        self.assertEqual(self.post("/api/auth/security/totp/setup").status_code, 403)
        self.assertIsNone(self.client.get("/api/auth/security").json()["sudo_mode_expires_at"])

    def test_enabled_totp_requires_password_and_second_factor_and_cannot_reuse_totp(self):
        secret = pyotp.random_base32()
        security = UserSecurity.objects.create(
            user=self.user,
            totp_secret_encrypted=encrypt_secret(secret),
            totp_confirmed_at=timezone.now(),
        )
        code = pyotp.TOTP(secret).now()
        self.assertEqual(
            self.post(
                "/api/auth/security/sudo",
                {"current_password": "Strong-pass-123"},
            ).status_code,
            400,
        )
        self.assertEqual(
            self.post("/api/auth/security/sudo", {"code": code}).status_code,
            400,
        )
        self.assertEqual(
            self.post(
                "/api/auth/security/sudo",
                {"current_password": "wrong", "code": code},
            ).status_code,
            400,
        )
        authenticated = self.post(
            "/api/auth/security/sudo",
            {"current_password": "Strong-pass-123", "code": code},
        )
        self.assertEqual(authenticated.status_code, 200)

        session = self.client.session
        session.pop(SECURITY_SUDO_SESSION_KEY, None)
        session.save()
        reused = self.post(
            "/api/auth/security/sudo",
            {"current_password": "Strong-pass-123", "code": code},
        )
        self.assertEqual(reused.status_code, 409)
        self.assertIn("이미 사용한 인증 코드", reused.json()["detail"])

        security.refresh_from_db()
        security.recovery_code_hashes = [make_password("ABCDE12345")]
        security.save(update_fields=["recovery_code_hashes", "updated_at"])
        recovered = self.post(
            "/api/auth/security/sudo",
            {"current_password": "Strong-pass-123", "code": "ABCDE-12345"},
        )
        self.assertEqual(recovered.status_code, 200)
        security.refresh_from_db()
        self.assertEqual(security.recovery_code_hashes, [])

    def test_passkey_sudo_can_authorize_its_own_deletion(self):
        passkey = PasskeyCredential.objects.create(
            user=self.user,
            credential_id=b"sudo-credential",
            public_key=b"public-key",
            name="삭제할 패스키",
        )
        encoded = base64.urlsafe_b64encode(bytes(passkey.credential_id)).rstrip(b"=").decode("ascii")

        options = self.post("/api/auth/security/sudo/passkeys/options")
        self.assertEqual(options.status_code, 200)
        self.assertEqual(
            [credential["id"] for credential in options.json()["allowCredentials"]],
            [encoded],
        )
        verification = SimpleNamespace(
            new_sign_count=1,
            credential_device_type=SimpleNamespace(value="multi_device"),
            credential_backed_up=True,
        )
        with patch("apps.core.security_api.verify_authentication_response", return_value=verification):
            authenticated = self.post(
                "/api/auth/security/sudo/passkeys",
                {"credential": {"id": encoded, "rawId": encoded}},
            )
        self.assertEqual(authenticated.status_code, 200)

        deleted = self.client.delete(
            f"/api/auth/security/passkeys/{passkey.id}",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(self.post("/api/auth/security/sudo/passkeys/options").status_code, 400)

    def test_totp_setup_forces_second_factor_and_consumes_recovery_code(self):
        self.assertEqual(self.enter_sudo_with_password().status_code, 200)
        setup = self.post("/api/auth/security/totp/setup")
        self.assertEqual(setup.status_code, 200)
        self.assertTrue(setup.json()["qr_code_data_url"].startswith("data:image/png;base64,"))
        self.assertEqual(self.post("/api/auth/security/totp/confirm", {"code": "000000"}).status_code, 400)

        secret = setup.json()["secret"]
        confirmation_code = pyotp.TOTP(secret).now()
        confirmed = self.post("/api/auth/security/totp/confirm", {"code": confirmation_code})
        self.assertEqual(confirmed.status_code, 200)
        recovery_codes = confirmed.json()["recovery_codes"]
        self.assertEqual(len(recovery_codes), 8)
        self.assertEqual(self.client.get("/api/auth/security").json()["recovery_codes_remaining"], 8)

        self.client.post("/api/auth/logout", HTTP_X_CSRFTOKEN=self.csrf)
        self.refresh_csrf()
        password_login = self.post(
            "/api/auth/login",
            {"email": self.user.email, "password": "Strong-pass-123"},
        )
        self.assertEqual(password_login.status_code, 200)
        self.assertEqual(password_login.json(), {"requires_two_factor": True})
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)

        for _ in range(6):
            reused = self.post("/api/auth/two-factor", {"code": confirmation_code})
            self.assertEqual(reused.status_code, 409)
            self.assertIn("이미 사용한 인증 코드", reused.json()["detail"])

        completed = self.post("/api/auth/two-factor", {"code": recovery_codes[0]})
        self.assertEqual(completed.status_code, 200)
        self.assertTrue(completed.json()["used_recovery_code"])
        self.assertEqual(self.client.get("/api/auth/security").json()["recovery_codes_remaining"], 7)

    def test_passkey_registration_and_passwordless_login_flow(self):
        unauthorized = self.post("/api/auth/security/passkeys/register/options")
        self.assertEqual(unauthorized.status_code, 403)
        self.assertEqual(self.enter_sudo_with_password().status_code, 200)
        options = self.post("/api/auth/security/passkeys/register/options")
        self.assertEqual(options.status_code, 200)
        self.assertEqual(options.json()["authenticatorSelection"]["residentKey"], "required")

        verification = SimpleNamespace(
            credential_id=b"credential-id",
            credential_public_key=b"public-key",
            sign_count=0,
            credential_device_type=SimpleNamespace(value="multi_device"),
            credential_backed_up=True,
        )
        with patch("apps.core.security_api.verify_registration_response", return_value=verification):
            registered = self.post(
                "/api/auth/security/passkeys/register",
                {
                    "name": "테스트 패스키",
                    "credential": {"id": "ignored", "response": {"transports": ["internal"]}},
                },
            )
        self.assertEqual(registered.status_code, 200)
        passkey = PasskeyCredential.objects.get(user=self.user)
        self.assertEqual(passkey.name, "테스트 패스키")

        login_client = Client(enforce_csrf_checks=True)
        login_client.get("/api/auth/csrf")
        csrf = login_client.cookies["csrftoken"].value
        login_options = login_client.post(
            "/api/auth/passkeys/login/options",
            data="{}",
            content_type="application/json",
            HTTP_X_CSRFTOKEN=csrf,
        )
        self.assertEqual(login_options.status_code, 200)
        encoded_id = base64.urlsafe_b64encode(b"credential-id").rstrip(b"=").decode("ascii")
        authentication = SimpleNamespace(
            new_sign_count=1,
            credential_device_type=SimpleNamespace(value="multi_device"),
            credential_backed_up=True,
        )
        with patch("apps.core.security_api.verify_authentication_response", return_value=authentication):
            logged_in = login_client.post(
                "/api/auth/passkeys/login",
                data=json.dumps({"credential": {"id": encoded_id, "rawId": encoded_id}}),
                content_type="application/json",
                HTTP_X_CSRFTOKEN=csrf,
            )
        self.assertEqual(logged_in.status_code, 200)
        self.assertEqual(logged_in.json()["email"], self.user.email)
        passkey.refresh_from_db()
        self.assertEqual(passkey.sign_count, 1)
        self.assertIsNotNone(passkey.last_used_at)

        deleted = self.client.delete(
            f"/api/auth/security/passkeys/{passkey.id}",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json()["passkeys"], [])


class TotpVerificationTests(TestCase):
    def test_previous_window_setup_records_the_matched_window_and_current_code_remains_valid(self):
        user = get_user_model().objects.create_user(
            username="totp-boundary-user",
            email="totp-boundary@example.com",
            password="Strong-pass-123",
        )
        secret = pyotp.random_base32()
        reference = datetime(2026, 1, 1, 0, 0, 1, tzinfo=datetime_timezone.utc)
        totp = pyotp.TOTP(secret)
        current_timecode = totp.timecode(reference)
        previous_code = totp.at(reference - timedelta(seconds=totp.interval))
        matched_timecode = matching_totp_timecode(secret, previous_code, at_time=reference)

        self.assertEqual(matched_timecode, current_timecode - 1)
        security = UserSecurity.objects.create(
            user=user,
            totp_secret_encrypted=encrypt_secret(secret),
            totp_confirmed_at=timezone.now(),
            totp_last_used_timecode=matched_timecode,
        )
        current_code = totp.at(reference)
        self.assertEqual(
            verify_totp_for_security(security, current_code, at_time=reference),
            TotpVerificationResult.VALID,
        )
        self.assertEqual(
            verify_totp_for_security(security, current_code, at_time=reference),
            TotpVerificationResult.REUSED,
        )


@override_settings(PLOT_ALLOW_REGISTRATION=True)
class RegistrationAndLogoutTests(TestCase):
    def setUp(self):
        self.existing = get_user_model().objects.create_user(
            username="existing-user",
            email="existing@example.com",
            password="Existing-pass-123",
        )
        self.client = Client(enforce_csrf_checks=True)
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value

    def post(self, path: str, payload: dict):
        return self.client.post(
            path,
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_registration_requires_a_unique_email(self):
        missing = self.post(
            "/api/auth/register",
            {"username": "missing-email", "password": "Missing-pass-123"},
        )
        self.assertEqual(missing.status_code, 400)

        duplicate = self.post(
            "/api/auth/register",
            {
                "username": "duplicate-email",
                "email": "EXISTING@EXAMPLE.COM",
                "password": "Duplicate-pass-123",
            },
        )
        self.assertEqual(duplicate.status_code, 409)

        created = self.post(
            "/api/auth/register",
            {
                "username": "new-user",
                "email": "  New.User@Example.COM ",
                "password": "New-user-pass-123",
            },
        )
        self.assertEqual(created.status_code, 200)
        self.assertEqual(created.json()["email"], "new.user@example.com")
        self.assertFalse(get_user_preferences(get_user_model().objects.get(username="new-user")).setup_completed)

    def test_first_owner_starts_with_setup_incomplete(self):
        self.existing.delete()

        created = self.post(
            "/api/auth/register",
            {
                "username": "owner",
                "email": "owner@example.com",
                "password": "Owner-pass-123",
            },
        )

        self.assertEqual(created.status_code, 200)
        owner = get_user_model().objects.get(username="owner")
        self.assertTrue(owner.is_superuser)
        self.assertFalse(get_user_preferences(owner).setup_completed)

    def test_logout_flushes_the_authenticated_session(self):
        self.client.force_login(self.existing)
        response = self.post("/api/auth/logout", {})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"ok": True})
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)


class SetupCompletedMigrationTests(TransactionTestCase):
    migrate_from = [("core", "0014_drop_legacy_search_providers")]
    migrate_to = [("core", "0015_userpreferences_setup_completed")]

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate(self.migrate_from)
        old_apps = executor.loader.project_state(self.migrate_from).apps
        OldUser = old_apps.get_model("auth", "User")
        OldPreferences = old_apps.get_model("core", "UserPreferences")

        user_with_preferences = OldUser.objects.create(username="existing-with-preferences")
        OldPreferences.objects.create(user_id=user_with_preferences.id)
        OldUser.objects.create(username="existing-without-preferences")

        executor = MigrationExecutor(connection)
        executor.migrate(self.migrate_to)
        self.apps = executor.loader.project_state(self.migrate_to).apps

    def test_existing_users_are_complete_and_new_preferences_are_not(self):
        User = self.apps.get_model("auth", "User")
        Preferences = self.apps.get_model("core", "UserPreferences")

        existing_states = dict(
            Preferences.objects.filter(user__username__startswith="existing-")
            .values_list("user__username", "setup_completed")
        )
        self.assertEqual(
            existing_states,
            {
                "existing-with-preferences": True,
                "existing-without-preferences": True,
            },
        )

        new_user = User.objects.create(username="created-after-migration")
        self.assertFalse(Preferences.objects.create(user_id=new_user.id).setup_completed)


class EmailPolicyMigrationTests(TransactionTestCase):
    migrate_from = [("core", "0004_userpreferences_avatar_data_url")]
    migrate_to = [("core", "0005_related_link_behavior_email_policy")]

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate(self.migrate_from)
        old_apps = executor.loader.project_state(self.migrate_from).apps
        OldUser = old_apps.get_model("auth", "User")
        OldUser.objects.create(username="first-owner", email="  Shared@Example.COM  ")
        OldUser.objects.create(username="duplicate-owner", email="shared@example.com")
        OldUser.objects.create(username="legacy-blank", email="   ")

        executor = MigrationExecutor(connection)
        executor.migrate(self.migrate_to)
        self.apps = executor.loader.project_state(self.migrate_to).apps

    def test_legacy_emails_are_normalized_without_breaking_duplicate_accounts(self):
        User = self.apps.get_model("auth", "User")
        self.assertEqual(User.objects.get(username="first-owner").email, "shared@example.com")
        self.assertEqual(User.objects.get(username="duplicate-owner").email, "")
        self.assertEqual(User.objects.get(username="legacy-blank").email, "")

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                User.objects.create(username="new-duplicate", email="SHARED@EXAMPLE.COM")
