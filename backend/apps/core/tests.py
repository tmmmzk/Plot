import base64
import io
import json

from PIL import Image
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import Client, TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from apps.media.models import MediaItem, TrackingEntry

from .models import UserPreferences


def make_image_bytes(image_format: str = "PNG", size: tuple[int, int] = (480, 320)) -> bytes:
    output = io.BytesIO()
    Image.new("RGB", size, (37, 112, 186)).save(output, format=image_format)
    return output.getvalue()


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

    def test_preferences_profile_and_password_are_persisted(self):
        response = self.client.get("/api/auth/preferences")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["date_format"], "yyyy-mm-dd")
        self.assertEqual(response.json()["library_grouping"], "status")
        self.assertEqual(response.json()["duplicate_display"], "latest")
        self.assertEqual(response.json()["related_link_behavior"], "internal")
        self.assertEqual(response.json()["avatar_data_url"], "")
        self.assertEqual(response.json()["home_sections"][0]["key"], "in_progress")

        png_data_url = f"data:image/png;base64,{base64.b64encode(make_image_bytes()).decode('ascii')}"
        response = self.patch(
            "/api/auth/preferences",
            {
                "date_format": "yyyy.mm.dd",
                "time_format": "12h",
                "week_starts_on": "sunday",
                "locale": "ja-JP",
                "set_finished_on_complete": False,
                "library_grouping": "none",
                "duplicate_display": "all",
                "related_link_behavior": "external",
                "avatar_data_url": png_data_url,
                "home_sections": [{"key": "recent", "limit": 8}, {"key": "book", "limit": 6}],
            },
        )
        self.assertEqual(response.status_code, 200)
        preferences = UserPreferences.objects.get(user=self.user)
        self.assertEqual(preferences.date_format, "yyyy.mm.dd")
        self.assertFalse(preferences.set_finished_on_complete)
        self.assertEqual(preferences.library_grouping, "none")
        self.assertEqual(preferences.duplicate_display, "all")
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

        response = self.patch(
            "/api/auth/profile",
            {"username": "renamed-user", "email": "  Renamed@Example.COM  "},
        )
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.username, "renamed-user")
        self.assertEqual(self.user.email, "renamed@example.com")

        response = self.post(
            "/api/auth/change-password",
            {"current_password": "Initial-pass-123", "new_password": "Changed-pass-456"},
        )
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("Changed-pass-456"))

    def test_profile_email_is_required_when_changed_and_unique_case_insensitively(self):
        get_user_model().objects.create_user(
            username="email-owner",
            email="owner@example.com",
            password="Strong-pass-123",
        )

        self.assertEqual(self.patch("/api/auth/profile", {"email": ""}).status_code, 400)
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

        response = self.patch(f"/api/media/library/{entry.id}", {"status": "in_progress", "started_on": None})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["started_on"], timezone.localdate().isoformat())

        response = self.patch(f"/api/media/library/{entry.id}", {"status": "completed", "finished_on": None})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["finished_on"], timezone.localdate().isoformat())


@override_settings(TRACKIT_LOGIN_ATTEMPTS=2, TRACKIT_LOGIN_LOCK_SECONDS=60)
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


@override_settings(TRACKIT_ALLOW_REGISTRATION=True)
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

    def test_logout_flushes_the_authenticated_session(self):
        self.client.force_login(self.existing)
        response = self.post("/api/auth/logout", {})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"ok": True})
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)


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
