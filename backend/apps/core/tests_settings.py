"""Exercise a user's preferences, profile and avatar through the API."""

import base64
import io
import json

from PIL import Image
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.media.models import MediaItem, TrackingEntry

from .models import UserPreferences, get_user_preferences
from .test_support import SettingsApiTestCase, make_image_bytes, refused_field
from apps.media.test_support import library_list


class PreferencesApiTests(SettingsApiTestCase):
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

    def test_bootstrap_gives_user_and_preferences_and_the_list_gives_compact_rows(self):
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
        # The library is read by the screens that show it, so the first request stays the same size however large it is.
        self.assertNotIn("library", payload)
        rows = library_list(self.client, self.user)
        self.assertEqual(rows[0]["id"], entry.id)
        self.assertEqual(rows[0]["progress"]["unit"], "page")
        self.assertNotIn("description", rows[0])
        self.assertNotIn("characters", rows[0])
        self.assertNotIn("notes", rows[0])

    def test_preferences_start_from_their_defaults(self):
        response = self.client.get("/api/auth/preferences")
        self.assertEqual(response.status_code, 200)
        preferences = response.json()
        self.assertFalse(preferences["setup_completed"])
        self.assertEqual(preferences["date_format"], "yyyy-mm-dd")
        self.assertEqual(preferences["language"], "ko")
        self.assertEqual(preferences["library_grouping"], "status")
        self.assertEqual(preferences["duplicate_display"], "latest")
        self.assertEqual(preferences["library_sort"], "recent")
        self.assertEqual(preferences["related_link_behavior"], "internal")
        self.assertFalse(preferences["complete_all_tv_seasons"])
        self.assertEqual(preferences["avatar_data_url"], "")
        self.assertEqual(preferences["home_background_url"], "")
        self.assertEqual(preferences["home_sections"][0]["key"], "in_progress")

    def test_preferences_are_saved(self):
        png_data_url = f"data:image/png;base64,{base64.b64encode(make_image_bytes()).decode('ascii')}"
        response = self.patch("/api/auth/preferences", {
            "setup_completed": True,
            "date_format": "yyyy.mm.dd",
            "time_format": "12h",
            "week_starts_on": "sunday",
            "locale": "ja-JP",
            "language": "en",
            "set_finished_on_complete": False,
            "complete_all_tv_seasons": True,
            "library_grouping": "none",
            "duplicate_display": "all",
            "library_sort": "progress",
            "related_link_behavior": "external",
            "avatar_data_url": png_data_url,
            "home_sections": [{"key": "recent", "limit": 8}, {"key": "book", "limit": 6}],
        })
        self.assertEqual(response.status_code, 200)
        preferences = UserPreferences.objects.get(user=self.user)
        self.assertTrue(preferences.setup_completed)
        self.assertEqual(preferences.date_format, "yyyy.mm.dd")
        self.assertEqual(preferences.language, "en")
        self.assertFalse(preferences.set_finished_on_complete)
        self.assertTrue(preferences.complete_all_tv_seasons)
        self.assertEqual(preferences.library_grouping, "none")
        self.assertEqual(preferences.duplicate_display, "all")
        self.assertEqual(preferences.library_sort, "progress")
        self.assertEqual(preferences.related_link_behavior, "external")
        # An avatar is stored as WebP whatever image it came as.
        self.assertTrue(preferences.avatar_data_url.startswith("data:image/webp;base64,"))
        self.assertEqual(preferences.home_sections, [{"key": "recent", "limit": 8}, {"key": "book", "limit": 6}])

    def test_invalid_preferences_are_refused(self):
        for payload in (
            {"home_sections": [{"key": "recent", "limit": 50}]},
            {"avatar_data_url": "data:image/svg+xml;base64,PHN2Zz4="},
            {"avatar_data_url": "data:image/png;base64,aGVsbG8="},
            {"related_link_behavior": "new-tab"},
            {"library_sort": "random"},
            {"language": "ja"},
        ):
            with self.subTest(payload=payload):
                self.assertEqual(self.patch("/api/auth/preferences", payload).status_code, 400)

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


class ProfileApiTests(SettingsApiTestCase):
    def enter_sudo(self):
        response = self.post("/api/auth/security/sudo", {"current_password": "Initial-pass-123"})
        self.assertEqual(response.status_code, 200)
        self.assertIsNotNone(response.json()["sudo_mode_expires_at"])

    def test_the_username_can_be_changed_without_signing_in_again(self):
        response = self.patch("/api/auth/profile", {"username": "renamed-user", "email": "settings@example.com"})
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.username, "renamed-user")

    def test_changing_the_email_needs_a_recent_sign_in(self):
        self.assertEqual(self.patch("/api/auth/profile", {"email": "  Renamed@Example.COM  "}).status_code, 403)
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "settings@example.com")

        self.enter_sudo()

        self.assertEqual(self.patch("/api/auth/profile", {"email": "  Renamed@Example.COM  "}).status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "renamed@example.com")

    def test_changing_the_password_ends_the_recent_sign_in(self):
        self.enter_sudo()
        response = self.post("/api/auth/change-password", {"current_password": "Initial-pass-123", "new_password": "Changed-pass-456"})
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("Changed-pass-456"))
        self.assertIsNone(self.client.get("/api/auth/security").json()["sudo_mode_expires_at"])

    def test_a_refused_password_change_names_the_field_to_fix(self):
        wrong = self.post("/api/auth/change-password", {"current_password": "Wrong-pass-123", "new_password": "Changed-pass-456"})
        weak = self.post("/api/auth/change-password", {"current_password": "Initial-pass-123", "new_password": "password"})

        self.assertEqual(refused_field(wrong), (400, "current_password"))
        self.assertEqual(refused_field(weak), (400, "new_password"))
        self.assertEqual(wrong.json()["code"], "current_password_incorrect")
        self.assertEqual(weak.json()["code"], "password_too_short")

    def test_a_password_like_the_account_name_is_refused_by_code(self):
        similar = self.post("/api/auth/change-password", {"current_password": "Initial-pass-123", "new_password": self.user.email})
        self.assertEqual(refused_field(similar), (400, "new_password"))
        self.assertEqual(similar.json()["code"], "password_too_similar")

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
        taken = self.patch("/api/auth/profile", {"email": "OWNER@EXAMPLE.COM"})
        self.assertEqual(refused_field(taken), (409, "email"))
        overlong_email = f"{'a' * 64}@{'b' * 63}.{'c' * 63}.{'d' * 62}"
        self.assertEqual(len(overlong_email), 255)
        self.assertEqual(self.patch("/api/auth/profile", {"email": overlong_email}).status_code, 400)
        self.assertEqual(self.patch("/api/auth/profile", {}).status_code, 400)
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "settings@example.com")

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


class AvatarApiTests(SettingsApiTestCase):
    def upload(self, name, data, content_type):
        return self.client.post(
            "/api/auth/avatar", data={"file": SimpleUploadedFile(name, data, content_type=content_type)}, HTTP_X_CSRFTOKEN=self.csrf,
        )

    def upload_portrait(self):
        response = self.upload("portrait.jpg", make_image_bytes("JPEG", (600, 300)), "application/octet-stream")
        self.assertEqual(response.status_code, 200)
        return response.json()["avatar_data_url"]

    def test_an_avatar_is_cropped_to_a_square_webp(self):
        avatar_data_url = self.upload_portrait()
        self.assertTrue(avatar_data_url.startswith("data:image/webp;base64,"))
        with Image.open(io.BytesIO(base64.b64decode(avatar_data_url.split(",", 1)[1]))) as avatar:
            self.assertEqual((avatar.format, avatar.size), ("WEBP", (256, 256)))
        self.assertEqual(UserPreferences.objects.get(user=self.user).avatar_data_url, avatar_data_url)

    def test_an_unreadable_or_unsupported_image_keeps_the_avatar(self):
        avatar_data_url = self.upload_portrait()
        for name, data, content_type in (
            ("broken.png", b"not an image", "image/png"),
            ("animated.gif", make_image_bytes("GIF"), "image/gif"),
        ):
            with self.subTest(name=name):
                self.assertEqual(self.upload(name, data, content_type).status_code, 400)
                self.assertEqual(UserPreferences.objects.get(user=self.user).avatar_data_url, avatar_data_url)

    def test_an_avatar_can_be_removed(self):
        self.upload_portrait()
        deleted = self.client.delete("/api/auth/avatar", HTTP_X_CSRFTOKEN=self.csrf)
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json()["avatar_data_url"], "")
        self.assertEqual(UserPreferences.objects.get(user=self.user).avatar_data_url, "")
