import json

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from plot.test_client import CatalogClient as Client
from django.utils import timezone

from .models import PasskeyCredential, UserPreferences, UserSecurity
from .test_support import refused_field


User = get_user_model()


class AdminUserApiTestCase(TestCase):
    owner_password = "Owner-pass-123!"
    admin_password = "Admin-pass-123!"

    def setUp(self):
        cache.clear()
        self.owner = User.objects.create_user(
            username="owner", email="owner@example.com", password=self.owner_password, is_staff=True, is_superuser=True,
        )
        self.admin = User.objects.create_user(username="admin", email="admin@example.com", password=self.admin_password, is_staff=True)
        self.other_admin = User.objects.create_user(
            username="other-admin", email="other-admin@example.com", password="Other-admin-pass-123!", is_staff=True,
        )
        self.user = User.objects.create_user(username="user", email="user@example.com", password="User-pass-123!")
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
        return client.post(path, data=json.dumps(payload), content_type="application/json", HTTP_X_CSRFTOKEN=csrf)

    def patch(self, client, csrf: str, path: str, payload: dict):
        return client.patch(path, data=json.dumps(payload), content_type="application/json", HTTP_X_CSRFTOKEN=csrf)


class AdminUserListApiTests(AdminUserApiTestCase):
    def test_only_staff_can_list_users(self):
        self.assertEqual(Client().get("/api/admin/users").status_code, 401)
        self.assertEqual(self.user_client.get("/api/admin/users").status_code, 403)

    def test_the_list_gives_each_users_role_and_nothing_more(self):
        avatar_data_url = "data:image/webp;base64,dGVzdA=="
        UserPreferences.objects.create(user=self.owner, avatar_data_url=avatar_data_url)

        response = self.admin_client.get("/api/admin/users")

        self.assertEqual(response.status_code, 200)
        users = response.json()
        self.assertEqual([item["role"] for item in users[:3]], ["owner", "admin", "admin"])
        self.assertEqual(set(users[0]), {"id", "username", "email", "avatar_data_url", "role", "is_active", "last_login"})
        self.assertEqual(users[0]["avatar_data_url"], avatar_data_url)
        self.assertEqual(users[-1]["avatar_data_url"], "")


class AdminUserCreationApiTests(AdminUserApiTestCase):
    path = "/api/admin/users"

    def new_user(self, username, *, role="user", password="Created-pass-123!", **fields):
        return {"username": username, "email": f"{username}@example.com", "password": password, "role": role, **fields}

    def as_admin(self, payload):
        return self.post(self.admin_client, self.admin_csrf, self.path, {"current_password": self.admin_password, **payload})

    def as_owner(self, payload):
        return self.post(self.owner_client, self.owner_csrf, self.path, {"current_password": self.owner_password, **payload})

    def test_creating_a_user_needs_csrf(self):
        payload = {"current_password": self.admin_password, **self.new_user("created-user")}
        response = self.admin_client.post(self.path, data=json.dumps(payload), content_type="application/json")
        self.assertEqual(response.status_code, 403)

    def test_creating_a_user_needs_the_admins_own_password(self):
        response = self.post(self.admin_client, self.admin_csrf, self.path, {"current_password": "wrong-password", **self.new_user("created-user")})
        self.assertEqual(refused_field(response), (400, "current_password"))
        self.assertFalse(User.objects.filter(username="created-user").exists())

    def test_a_regular_user_cannot_create_users(self):
        response = self.post(self.user_client, self.user_csrf, self.path, {"current_password": "User-pass-123!", **self.new_user("denied")})
        self.assertEqual(response.status_code, 403)
        self.assertFalse(User.objects.filter(username="denied").exists())

    def test_a_created_user_still_has_setup_to_do(self):
        created = self.as_admin(self.new_user("created-user"))
        self.assertEqual(created.status_code, 200)
        self.assertEqual(created.json()["role"], "user")
        created_user = User.objects.get(username="created-user")
        self.assertTrue(created_user.check_password("Created-pass-123!"))
        self.assertFalse(UserPreferences.objects.get(user=created_user).setup_completed)

    def test_only_the_owner_creates_admins(self):
        self.assertEqual(self.as_admin(self.new_user("created-admin-denied", role="admin", password="Complex-Zebra-482!")).status_code, 403)

        created = self.as_owner(self.new_user("created-admin", role="admin", password="Complex-Zebra-482!"))

        self.assertEqual(created.status_code, 200)
        self.assertEqual(created.json()["role"], "admin")
        self.assertFalse(UserPreferences.objects.get(user=User.objects.get(username="created-admin")).setup_completed)

    def test_a_weak_password_is_refused_with_the_policys_own_messages(self):
        response = self.as_owner(self.new_user("weak-user", password="password"))
        self.assertEqual(refused_field(response), (400, "password"))
        message = response.json()["detail"][0]["msg"]
        self.assertEqual(message.splitlines(), ["최소 10자 이상이어야 합니다.", "너무 흔히 사용되는 비밀번호입니다."])
        # Django's own wording for the same rule is replaced, not repeated.
        self.assertNotIn("이 비밀번호는 너무 짧습니다", message)

    def test_a_password_may_be_up_to_128_characters(self):
        longest = "Zx-" + ("a" * 123) + "1!"
        self.assertEqual(len(longest), 128)
        self.assertEqual(self.as_owner(self.new_user("max-length-user", password=longest)).status_code, 200)

        too_long = self.as_owner(self.new_user("too-long-user", password=longest + "x"))

        self.assertEqual(refused_field(too_long), (400, "password"))
        self.assertEqual(too_long.json()["detail"][0]["msg"], "최대 128자 이하여야 합니다.")
        self.assertFalse(User.objects.filter(username="too-long-user").exists())


class AdminUserUpdateApiTests(AdminUserApiTestCase):
    def as_admin(self, target, **changes):
        return self.patch(self.admin_client, self.admin_csrf, f"/api/admin/users/{target.id}", {"current_password": self.admin_password, **changes})

    def as_owner(self, target, **changes):
        return self.patch(self.owner_client, self.owner_csrf, f"/api/admin/users/{target.id}", {"current_password": self.owner_password, **changes})

    def test_deactivating_a_user_ends_their_sessions(self):
        target_client, _ = self.make_client(self.user)

        deactivated = self.as_admin(self.user, is_active=False)

        self.assertEqual(deactivated.status_code, 200)
        self.assertFalse(deactivated.json()["is_active"])
        self.user.refresh_from_db()
        self.assertFalse(self.user.is_active)
        self.assertEqual(target_client.get("/api/auth/me").status_code, 401)

    def test_an_admin_cannot_change_roles(self):
        self.assertEqual(self.as_admin(self.user, role="admin").status_code, 403)

    def test_an_admin_cannot_deactivate_themselves_the_owner_or_another_admin(self):
        for target, status in ((self.admin, 400), (self.owner, 403), (self.other_admin, 403)):
            with self.subTest(target=target.username):
                self.assertEqual(self.as_admin(target, is_active=False).status_code, status)
                target.refresh_from_db()
                self.assertTrue(target.is_active)

    def test_the_owner_can_reactivate_a_user_as_an_admin(self):
        User.objects.filter(pk=self.user.pk).update(is_active=False)

        promoted = self.as_owner(self.user, is_active=True, role="admin")

        self.assertEqual(promoted.status_code, 200)
        self.assertEqual((promoted.json()["role"], promoted.json()["is_active"]), ("admin", True))
        self.user.refresh_from_db()
        self.assertEqual((self.user.is_active, self.user.is_staff), (True, True))

    def test_the_owner_cannot_give_up_their_own_role(self):
        self.assertEqual(self.as_owner(self.owner, role="user").status_code, 400)
        self.owner.refresh_from_db()
        self.assertTrue(self.owner.is_superuser)
        self.assertTrue(self.owner.is_staff)

    @override_settings(PLOT_LOGIN_ATTEMPTS=2, PLOT_LOGIN_LOCK_SECONDS=60)
    def test_the_admins_password_check_is_rate_limited(self):
        path = f"/api/admin/users/{self.user.id}"
        for _ in range(2):
            response = self.patch(self.admin_client, self.admin_csrf, path, {"current_password": "wrong-password", "is_active": False})
            self.assertEqual(response.status_code, 400)

        self.assertEqual(self.as_admin(self.user, is_active=False).status_code, 429)
        self.user.refresh_from_db()
        self.assertTrue(self.user.is_active)


class AdminPasswordResetApiTests(AdminUserApiTestCase):
    def reset(self, target, **fields):
        return self.post(
            self.admin_client, self.admin_csrf, f"/api/admin/users/{target.id}/reset-password",
            {"current_password": self.admin_password, "new_password": "Reset-user-pass-456!", **fields},
        )

    def test_a_reset_sets_the_password_ends_sessions_and_can_clear_login_security(self):
        security = UserSecurity.objects.create(
            user=self.user, totp_secret_encrypted="encrypted-secret", totp_confirmed_at=timezone.now(),
            totp_last_used_timecode=123, recovery_code_hashes=["hash"],
        )
        PasskeyCredential.objects.create(user=self.user, credential_id=b"credential-id", public_key=b"public-key", name="test passkey")
        target_client, _ = self.make_client(self.user)

        response = self.reset(self.user, reset_security=True)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"ok": True, "security_reset": True})
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("Reset-user-pass-456!"))
        security.refresh_from_db()
        self.assertEqual(
            (security.totp_secret_encrypted, security.totp_confirmed_at, security.totp_last_used_timecode, security.recovery_code_hashes),
            ("", None, -1, []),
        )
        self.assertFalse(PasskeyCredential.objects.filter(user=self.user).exists())
        self.assertEqual(target_client.get("/api/auth/me").status_code, 401)

    def test_an_admin_cannot_reset_another_admins_password(self):
        self.assertEqual(self.reset(self.other_admin, new_password="Reset-admin-pass-456!").status_code, 403)
