import json

from django.contrib.auth import get_user_model
from django.test import Client, TestCase
from django.test import override_settings
from django.core.cache import cache
from django.utils import timezone

from apps.media.models import MediaItem, TrackingEntry

from .models import UserPreferences


class UserSettingsApiTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="settings-user", password="Initial-pass-123")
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
        self.assertEqual(response.json()["avatar_data_url"], "")
        self.assertEqual(response.json()["home_sections"][0]["key"], "in_progress")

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
                "avatar_data_url": "data:image/png;base64,aGVsbG8=",
                "home_sections": [{"key": "recent", "limit": 8}, {"key": "book", "limit": 6}],
            },
        )
        self.assertEqual(response.status_code, 200)
        preferences = UserPreferences.objects.get(user=self.user)
        self.assertEqual(preferences.date_format, "yyyy.mm.dd")
        self.assertFalse(preferences.set_finished_on_complete)
        self.assertEqual(preferences.library_grouping, "none")
        self.assertEqual(preferences.duplicate_display, "all")
        self.assertEqual(preferences.avatar_data_url, "data:image/png;base64,aGVsbG8=")
        self.assertEqual(preferences.home_sections, [{"key": "recent", "limit": 8}, {"key": "book", "limit": 6}])

        invalid = self.patch("/api/auth/preferences", {"home_sections": [{"key": "recent", "limit": 50}]})
        self.assertEqual(invalid.status_code, 400)
        invalid_avatar = self.patch("/api/auth/preferences", {"avatar_data_url": "data:image/svg+xml;base64,PHN2Zz4="})
        self.assertEqual(invalid_avatar.status_code, 400)

        response = self.patch("/api/auth/profile", {"username": "renamed-user"})
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.username, "renamed-user")

        response = self.post(
            "/api/auth/change-password",
            {"current_password": "Initial-pass-123", "new_password": "Changed-pass-456"},
        )
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("Changed-pass-456"))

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
        get_user_model().objects.create_user(username="login-user", password="Strong-pass-123")
        self.client = Client(enforce_csrf_checks=True)
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value

    def login(self, password: str):
        return self.client.post(
            "/api/auth/login",
            data=json.dumps({"username": "login-user", "password": password}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_repeated_failed_logins_are_temporarily_limited(self):
        self.assertEqual(self.login("wrong-one").status_code, 401)
        self.assertEqual(self.login("wrong-two").status_code, 401)
        self.assertEqual(self.login("Strong-pass-123").status_code, 429)
