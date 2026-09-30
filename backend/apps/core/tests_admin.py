import json

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import Client, TestCase, override_settings
from plot.test_client import CatalogClient as Client
from django.utils import timezone

from .models import PasskeyCredential, UserPreferences, UserSecurity


User = get_user_model()


class AdminUserManagementApiTests(TestCase):
    owner_password = "Owner-pass-123!"
    admin_password = "Admin-pass-123!"

    def setUp(self):
        cache.clear()
        self.owner = User.objects.create_user(
            username="owner",
            email="owner@example.com",
            password=self.owner_password,
            is_staff=True,
            is_superuser=True,
        )
        self.admin = User.objects.create_user(
            username="admin",
            email="admin@example.com",
            password=self.admin_password,
            is_staff=True,
        )
        self.other_admin = User.objects.create_user(
            username="other-admin",
            email="other-admin@example.com",
            password="Other-admin-pass-123!",
            is_staff=True,
        )
        self.user = User.objects.create_user(
            username="user",
            email="user@example.com",
            password="User-pass-123!",
        )
        self.owner_client, self.owner_csrf = self.make_client(self.owner)
        self.admin_client, self.admin_csrf = self.make_client(self.admin)
        self.user_client, self.user_csrf = self.make_client(self.user)

    def tearDown(self):
        cache.clear()

    def make_client(self, user):
        client = Client(enforce_csrf_checks=True)
        client.force_login(user)
        client.get("/api/auth/csrf")
        return client, client.cookies["csrftoken"].value

    def post(self, client, csrf: str, path: str, payload: dict):
        return client.post(
            path,
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=csrf,
        )

    def patch(self, client, csrf: str, path: str, payload: dict):
        return client.patch(
            path,
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=csrf,
        )

    def test_only_staff_can_list_users_and_response_is_minimal(self):
        avatar_data_url = "data:image/webp;base64,dGVzdA=="
        UserPreferences.objects.create(user=self.owner, avatar_data_url=avatar_data_url)
        anonymous = Client().get("/api/admin/users")
        self.assertEqual(anonymous.status_code, 401)
        forbidden = self.user_client.get("/api/admin/users")
        self.assertEqual(forbidden.status_code, 403)

        response = self.admin_client.get("/api/admin/users")
        self.assertEqual(response.status_code, 200)
        users = response.json()
        self.assertEqual([item["role"] for item in users[:3]], ["owner", "admin", "admin"])
        self.assertEqual(
            set(users[0]),
            {"id", "username", "email", "avatar_data_url", "role", "is_active", "last_login"},
        )
        self.assertEqual(users[0]["avatar_data_url"], avatar_data_url)
        self.assertEqual(users[-1]["avatar_data_url"], "")

        forbidden_create = self.post(
            self.user_client,
            self.user_csrf,
            "/api/admin/users",
            {
                "username": "denied",
                "email": "denied@example.com",
                "password": "weak",
                "current_password": "User-pass-123!",
            },
        )
        self.assertEqual(forbidden_create.status_code, 403)
        self.assertFalse(User.objects.filter(username="denied").exists())

    def test_user_creation_requires_csrf_reauthentication_and_owner_for_admin_role(self):
        path = "/api/admin/users"
        payload = {
            "username": "created-user",
            "email": "created@example.com",
            "password": "Created-pass-123!",
            "current_password": self.admin_password,
            "role": "user",
        }
        missing_csrf = self.admin_client.post(path, data=json.dumps(payload), content_type="application/json")
        self.assertEqual(missing_csrf.status_code, 403)

        wrong_password = self.post(
            self.admin_client,
            self.admin_csrf,
            path,
            {**payload, "current_password": "wrong-password"},
        )
        self.assertEqual(wrong_password.status_code, 400)
        self.assertFalse(User.objects.filter(username="created-user").exists())

        created = self.post(self.admin_client, self.admin_csrf, path, payload)
        self.assertEqual(created.status_code, 200)
        self.assertEqual(created.json()["role"], "user")
        created_user = User.objects.get(username="created-user")
        self.assertTrue(created_user.check_password("Created-pass-123!"))
        self.assertFalse(UserPreferences.objects.get(user=created_user).setup_completed)

        admin_attempt = self.post(
            self.admin_client,
            self.admin_csrf,
            path,
            {
                "username": "created-admin-denied",
                "email": "created-admin-denied@example.com",
                "password": "Complex-Zebra-482!",
                "current_password": self.admin_password,
                "role": "admin",
            },
        )
        self.assertEqual(admin_attempt.status_code, 403)

        owner_created = self.post(
            self.owner_client,
            self.owner_csrf,
            path,
            {
                "username": "created-admin",
                "email": "created-admin@example.com",
                "password": "Complex-Zebra-482!",
                "current_password": self.owner_password,
                "role": "admin",
            },
        )
        self.assertEqual(owner_created.status_code, 200)
        self.assertEqual(owner_created.json()["role"], "admin")
        created_admin = User.objects.get(username="created-admin")
        self.assertFalse(UserPreferences.objects.get(user=created_admin).setup_completed)

        weak_password = self.post(
            self.owner_client,
            self.owner_csrf,
            path,
            {
                "username": "weak-user",
                "email": "weak@example.com",
                "password": "password",
                "current_password": self.owner_password,
                "role": "user",
            },
        )
        self.assertEqual(weak_password.status_code, 400)
        self.assertEqual(
            weak_password.json()["detail"].splitlines(),
            ["최소 10자 이상이어야 합니다.", "너무 흔히 사용되는 비밀번호입니다."],
        )
        self.assertNotIn("이 비밀번호는 너무 짧습니다", weak_password.json()["detail"])

        max_length_password = "Zx-" + ("a" * 123) + "1!"
        self.assertEqual(len(max_length_password), 128)
        max_length_created = self.post(
            self.owner_client,
            self.owner_csrf,
            path,
            {
                "username": "max-length-user",
                "email": "max-length@example.com",
                "password": max_length_password,
                "current_password": self.owner_password,
                "role": "user",
            },
        )
        self.assertEqual(max_length_created.status_code, 200)

        too_long = self.post(
            self.owner_client,
            self.owner_csrf,
            path,
            {
                "username": "too-long-user",
                "email": "too-long@example.com",
                "password": max_length_password + "x",
                "current_password": self.owner_password,
                "role": "user",
            },
        )
        self.assertEqual(too_long.status_code, 400)
        self.assertEqual(too_long.json()["detail"], "최대 128자 이하여야 합니다.")
        self.assertFalse(User.objects.filter(username="too-long-user").exists())

    def test_update_enforces_owner_admin_and_self_protection(self):
        user_path = f"/api/admin/users/{self.user.id}"
        target_client, _ = self.make_client(self.user)
        deactivated = self.patch(
            self.admin_client,
            self.admin_csrf,
            user_path,
            {"current_password": self.admin_password, "is_active": False},
        )
        self.assertEqual(deactivated.status_code, 200)
        self.assertFalse(deactivated.json()["is_active"])
        self.user.refresh_from_db()
        self.assertFalse(self.user.is_active)
        self.assertEqual(target_client.get("/api/auth/me").status_code, 401)

        role_denied = self.patch(
            self.admin_client,
            self.admin_csrf,
            user_path,
            {"current_password": self.admin_password, "role": "admin"},
        )
        self.assertEqual(role_denied.status_code, 403)

        self_denied = self.patch(
            self.admin_client,
            self.admin_csrf,
            f"/api/admin/users/{self.admin.id}",
            {"current_password": self.admin_password, "is_active": False},
        )
        self.assertEqual(self_denied.status_code, 400)
        owner_denied = self.patch(
            self.admin_client,
            self.admin_csrf,
            f"/api/admin/users/{self.owner.id}",
            {"current_password": self.admin_password, "is_active": False},
        )
        self.assertEqual(owner_denied.status_code, 403)
        other_admin_denied = self.patch(
            self.admin_client,
            self.admin_csrf,
            f"/api/admin/users/{self.other_admin.id}",
            {"current_password": self.admin_password, "is_active": False},
        )
        self.assertEqual(other_admin_denied.status_code, 403)

        promoted = self.patch(
            self.owner_client,
            self.owner_csrf,
            user_path,
            {"current_password": self.owner_password, "is_active": True, "role": "admin"},
        )
        self.assertEqual(promoted.status_code, 200)
        self.assertEqual(promoted.json()["role"], "admin")
        self.assertTrue(promoted.json()["is_active"])

        owner_self_denied = self.patch(
            self.owner_client,
            self.owner_csrf,
            f"/api/admin/users/{self.owner.id}",
            {"current_password": self.owner_password, "role": "user"},
        )
        self.assertEqual(owner_self_denied.status_code, 400)
        self.owner.refresh_from_db()
        self.assertTrue(self.owner.is_superuser)
        self.assertTrue(self.owner.is_staff)

    def test_password_reset_revokes_sessions_and_can_clear_all_login_security(self):
        security = UserSecurity.objects.create(
            user=self.user,
            totp_secret_encrypted="encrypted-secret",
            totp_confirmed_at=timezone.now(),
            totp_last_used_timecode=123,
            recovery_code_hashes=["hash"],
        )
        PasskeyCredential.objects.create(
            user=self.user,
            credential_id=b"credential-id",
            public_key=b"public-key",
            name="test passkey",
        )
        target_client, _ = self.make_client(self.user)

        response = self.post(
            self.admin_client,
            self.admin_csrf,
            f"/api/admin/users/{self.user.id}/reset-password",
            {
                "current_password": self.admin_password,
                "new_password": "Reset-user-pass-456!",
                "reset_security": True,
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"ok": True, "security_reset": True})
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("Reset-user-pass-456!"))
        security.refresh_from_db()
        self.assertEqual(security.totp_secret_encrypted, "")
        self.assertIsNone(security.totp_confirmed_at)
        self.assertEqual(security.totp_last_used_timecode, -1)
        self.assertEqual(security.recovery_code_hashes, [])
        self.assertFalse(PasskeyCredential.objects.filter(user=self.user).exists())
        self.assertEqual(target_client.get("/api/auth/me").status_code, 401)

        admin_target_denied = self.post(
            self.admin_client,
            self.admin_csrf,
            f"/api/admin/users/{self.other_admin.id}/reset-password",
            {
                "current_password": self.admin_password,
                "new_password": "Reset-admin-pass-456!",
            },
        )
        self.assertEqual(admin_target_denied.status_code, 403)

    @override_settings(PLOT_LOGIN_ATTEMPTS=2, PLOT_LOGIN_LOCK_SECONDS=60)
    def test_admin_reauthentication_is_rate_limited(self):
        path = f"/api/admin/users/{self.user.id}"
        for _ in range(2):
            response = self.patch(
                self.admin_client,
                self.admin_csrf,
                path,
                {"current_password": "wrong-password", "is_active": False},
            )
            self.assertEqual(response.status_code, 400)

        locked = self.patch(
            self.admin_client,
            self.admin_csrf,
            path,
            {"current_password": self.admin_password, "is_active": False},
        )
        self.assertEqual(locked.status_code, 429)
        self.user.refresh_from_db()
        self.assertTrue(self.user.is_active)
