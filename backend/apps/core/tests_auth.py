"""Exercise signing in, signing up and the account's security settings."""

import base64
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone as datetime_timezone
from types import SimpleNamespace
from unittest.mock import patch

import pyotp
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password
from django.core.cache import cache
from django.test import RequestFactory, TestCase, override_settings
from plot.test_client import CatalogClient as Client
from django.utils import timezone
from webauthn.helpers import bytes_to_base64url

from .login_service import client_address, reserve_login_attempt
from .models import PasskeyCredential, UserSecurity, get_user_preferences
from .security import (
    SECURITY_SUDO_SESSION_KEY,
    TotpVerificationResult,
    encrypt_secret,
    matching_totp_timecode,
    verify_totp_for_security,
)
from .test_support import refused_field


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
        self.assertEqual(identifier_too_long.json()["code"], "login_identifier_too_long")
        self.assertEqual(identifier_too_long.json()["params"], {"max_length": 254})

        password_too_long = self.client.post(
            "/api/auth/login",
            data=json.dumps({"email": "missing@example.com", "password": "a" * 129}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(password_too_long.status_code, 400)
        self.assertEqual(password_too_long.json()["code"], "password_too_long")
        self.assertEqual(password_too_long.json()["params"], {"max_length": 128})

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


class AccountSecurityApiTestCase(TestCase):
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

    def expire_sudo(self):
        session = self.client.session
        sudo_state = session[SECURITY_SUDO_SESSION_KEY]
        sudo_state["issued_at"] -= 301
        session[SECURITY_SUDO_SESSION_KEY] = sudo_state
        session.save()


class RecentSignInApiTests(AccountSecurityApiTestCase):
    def test_security_changes_need_a_recent_sign_in(self):
        status = self.client.get("/api/auth/security")
        self.assertEqual(status.status_code, 200)
        self.assertIsNone(status.json()["sudo_mode_expires_at"])
        self.assertEqual(self.post("/api/auth/security/totp/setup").status_code, 403)

    def test_signing_in_again_takes_the_right_password_and_a_new_session(self):
        old_session_key = self.client.session.session_key
        self.assertEqual(self.post("/api/auth/security/sudo", {"current_password": "wrong"}).status_code, 400)

        authenticated = self.enter_sudo_with_password()

        self.assertEqual(authenticated.status_code, 200)
        self.assertIsNotNone(authenticated.json()["sudo_mode_expires_at"])
        self.assertNotEqual(self.client.session.session_key, old_session_key)
        self.assertEqual(self.post("/api/auth/security/totp/setup").status_code, 200)

    def test_a_recent_sign_in_runs_out_after_five_minutes(self):
        self.assertEqual(self.enter_sudo_with_password().status_code, 200)
        self.expire_sudo()
        self.assertEqual(self.post("/api/auth/security/totp/setup").status_code, 403)
        self.assertIsNone(self.client.get("/api/auth/security").json()["sudo_mode_expires_at"])

    def test_signing_in_again_with_a_passkey_can_authorize_deleting_it(self):
        passkey = PasskeyCredential.objects.create(user=self.user, credential_id=b"sudo-credential", public_key=b"public-key", name="삭제할 패스키")
        encoded = base64.urlsafe_b64encode(bytes(passkey.credential_id)).rstrip(b"=").decode("ascii")

        options = self.post("/api/auth/security/sudo/passkeys/options")
        self.assertEqual(options.status_code, 200)
        self.assertEqual([credential["id"] for credential in options.json()["allowCredentials"]], [encoded])
        verification = SimpleNamespace(
            new_sign_count=1, credential_device_type=SimpleNamespace(value="multi_device"), credential_backed_up=True,
        )
        with patch("apps.core.api_routes.security.verify_authentication_response", return_value=verification):
            authenticated = self.post("/api/auth/security/sudo/passkeys", {"credential": {"id": encoded, "rawId": encoded}})
        self.assertEqual(authenticated.status_code, 200)

        deleted = self.client.delete(f"/api/auth/security/passkeys/{passkey.id}", HTTP_X_CSRFTOKEN=self.csrf)
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(self.post("/api/auth/security/sudo/passkeys/options").status_code, 400)


class TwoFactorSignInApiTests(AccountSecurityApiTestCase):
    def enable_totp(self):
        self.secret = pyotp.random_base32()
        self.security = UserSecurity.objects.create(
            user=self.user, totp_secret_encrypted=encrypt_secret(self.secret), totp_confirmed_at=timezone.now(),
        )
        return pyotp.TOTP(self.secret).now()

    def sudo(self, **payload):
        return self.post("/api/auth/security/sudo", payload)

    def test_with_two_factor_signing_in_again_takes_the_password_and_a_code(self):
        code = self.enable_totp()
        for payload in ({"current_password": "Strong-pass-123"}, {"code": code}, {"current_password": "wrong", "code": code}):
            with self.subTest(fields=sorted(payload)):
                self.assertEqual(self.sudo(**payload).status_code, 400)
        self.assertEqual(self.sudo(current_password="Strong-pass-123", code=code).status_code, 200)

    def test_a_code_cannot_be_used_twice(self):
        code = self.enable_totp()
        self.assertEqual(self.sudo(current_password="Strong-pass-123", code=code).status_code, 200)
        session = self.client.session
        session.pop(SECURITY_SUDO_SESSION_KEY, None)
        session.save()

        reused = self.sudo(current_password="Strong-pass-123", code=code)

        self.assertEqual(reused.status_code, 409)
        self.assertEqual(reused.json()["code"], "code_already_used")

    def test_a_recovery_code_works_once_in_place_of_a_code(self):
        self.enable_totp()
        self.security.recovery_code_hashes = [make_password("ABCDE12345")]
        self.security.save(update_fields=["recovery_code_hashes", "updated_at"])

        self.assertEqual(self.sudo(current_password="Strong-pass-123", code="ABCDE-12345").status_code, 200)

        self.security.refresh_from_db()
        self.assertEqual(self.security.recovery_code_hashes, [])


class TwoFactorSetupApiTests(AccountSecurityApiTestCase):
    def set_up_totp(self):
        self.assertEqual(self.enter_sudo_with_password().status_code, 200)
        setup = self.post("/api/auth/security/totp/setup")
        self.assertEqual(setup.status_code, 200)
        self.confirmation_code = pyotp.TOTP(setup.json()["secret"]).now()
        confirmed = self.post("/api/auth/security/totp/confirm", {"code": self.confirmation_code})
        self.assertEqual(confirmed.status_code, 200)
        return confirmed.json()["recovery_codes"]

    def sign_in_with_password(self):
        self.client.post("/api/auth/logout", HTTP_X_CSRFTOKEN=self.csrf)
        self.refresh_csrf()
        return self.post("/api/auth/login", {"email": self.user.email, "password": "Strong-pass-123"})

    def test_setup_is_confirmed_with_a_code_and_gives_eight_recovery_codes(self):
        self.assertEqual(self.enter_sudo_with_password().status_code, 200)
        setup = self.post("/api/auth/security/totp/setup")
        self.assertTrue(setup.json()["qr_code_data_url"].startswith("data:image/png;base64,"))
        refused = self.post("/api/auth/security/totp/confirm", {"code": "000000"})
        self.assertEqual(refused_field(refused), (400, "code"))

        confirmed = self.post("/api/auth/security/totp/confirm", {"code": pyotp.TOTP(setup.json()["secret"]).now()})

        self.assertEqual(confirmed.status_code, 200)
        self.assertEqual(len(confirmed.json()["recovery_codes"]), 8)
        self.assertEqual(self.client.get("/api/auth/security").json()["recovery_codes_remaining"], 8)

    def test_after_setup_a_password_alone_does_not_sign_in(self):
        self.set_up_totp()
        password_login = self.sign_in_with_password()
        self.assertEqual(password_login.status_code, 200)
        self.assertEqual(password_login.json(), {"requires_two_factor": True})
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)

    def test_the_setup_code_cannot_finish_a_sign_in_but_a_recovery_code_can(self):
        recovery_codes = self.set_up_totp()
        self.sign_in_with_password()
        # Retried past the sign-in limit, a used code is still reported as used.
        for _ in range(6):
            reused = self.post("/api/auth/two-factor", {"code": self.confirmation_code})
            self.assertEqual(reused.status_code, 409)
            self.assertEqual(reused.json()["code"], "code_already_used")

        completed = self.post("/api/auth/two-factor", {"code": recovery_codes[0]})

        self.assertEqual(completed.status_code, 200)
        self.assertTrue(completed.json()["used_recovery_code"])
        self.assertEqual(self.client.get("/api/auth/security").json()["recovery_codes_remaining"], 7)


class PasskeyApiTests(AccountSecurityApiTestCase):
    encoded_id = base64.urlsafe_b64encode(b"credential-id").rstrip(b"=").decode("ascii")

    def register_passkey(self):
        self.assertEqual(self.enter_sudo_with_password().status_code, 200)
        options = self.post("/api/auth/security/passkeys/register/options")
        self.assertEqual(options.status_code, 200)
        self.assertEqual(options.json()["authenticatorSelection"]["residentKey"], "required")
        verification = SimpleNamespace(
            credential_id=b"credential-id", credential_public_key=b"public-key", sign_count=0,
            credential_device_type=SimpleNamespace(value="multi_device"), credential_backed_up=True,
        )
        with patch("apps.core.api_routes.security.verify_registration_response", return_value=verification):
            registered = self.post(
                "/api/auth/security/passkeys/register",
                {"name": "테스트 패스키", "credential": {"id": "ignored", "response": {"transports": ["internal"]}}},
            )
        self.assertEqual(registered.status_code, 200)
        return PasskeyCredential.objects.get(user=self.user)

    def test_registering_a_passkey_needs_a_recent_sign_in(self):
        self.assertEqual(self.post("/api/auth/security/passkeys/register/options").status_code, 403)

    def test_a_registered_passkey_is_kept_under_its_name(self):
        self.assertEqual(self.register_passkey().name, "테스트 패스키")

    def test_a_passkey_signs_in_without_a_password(self):
        passkey = self.register_passkey()
        login_client = Client(enforce_csrf_checks=True)
        login_client.get("/api/auth/csrf")
        csrf = login_client.cookies["csrftoken"].value
        login_options = login_client.post("/api/auth/passkeys/login/options", data="{}", content_type="application/json", HTTP_X_CSRFTOKEN=csrf)
        self.assertEqual(login_options.status_code, 200)
        authentication = SimpleNamespace(
            new_sign_count=1, credential_device_type=SimpleNamespace(value="multi_device"), credential_backed_up=True,
        )
        with patch("apps.core.api_routes.security_login.verify_authentication_response", return_value=authentication):
            logged_in = login_client.post(
                "/api/auth/passkeys/login",
                data=json.dumps({"credential": {"id": self.encoded_id, "rawId": self.encoded_id}}),
                content_type="application/json",
                HTTP_X_CSRFTOKEN=csrf,
            )

        self.assertEqual(logged_in.status_code, 200)
        self.assertEqual(logged_in.json()["email"], self.user.email)
        passkey.refresh_from_db()
        self.assertEqual(passkey.sign_count, 1)
        self.assertIsNotNone(passkey.last_used_at)

    def test_a_passkey_can_be_deleted(self):
        passkey = self.register_passkey()
        deleted = self.client.delete(f"/api/auth/security/passkeys/{passkey.id}", HTTP_X_CSRFTOKEN=self.csrf)
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json()["passkeys"], [])

    def test_the_security_status_names_what_a_password_manager_needs_to_match_passkeys(self):
        self.register_passkey()
        status = self.client.get("/api/auth/security").json()
        security = UserSecurity.objects.get(user=self.user)

        self.assertEqual(status["passkeys"][0]["credential_id"], self.encoded_id)
        self.assertEqual(status["passkey_rp_id"], "testserver")
        self.assertEqual(status["passkey_user_id"], bytes_to_base64url(bytes.fromhex(security.webauthn_user_handle)))

    def test_signing_in_with_a_deleted_passkey_says_it_is_unknown(self):
        login_client = Client(enforce_csrf_checks=True)
        login_client.get("/api/auth/csrf")
        csrf = login_client.cookies["csrftoken"].value
        login_client.post("/api/auth/passkeys/login/options", data="{}", content_type="application/json", HTTP_X_CSRFTOKEN=csrf)
        refused = login_client.post(
            "/api/auth/passkeys/login",
            data=json.dumps({"credential": {"id": self.encoded_id, "rawId": self.encoded_id}}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=csrf,
        )

        self.assertEqual(refused.status_code, 401)
        self.assertEqual(refused.json()["code"], "unknown_passkey")
        self.assertEqual(refused.json()["params"], {})
        # A page from before error codes, opened ahead of the release, is told to load the new page.
        self.assertTrue(refused.json()["detail"])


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

    def test_registration_needs_an_email(self):
        self.assertEqual(self.post("/api/auth/register", {"username": "missing-email", "password": "Missing-pass-123"}).status_code, 400)

    def test_an_email_already_in_use_is_refused_whatever_its_case(self):
        duplicate = self.post(
            "/api/auth/register", {"username": "duplicate-email", "email": "EXISTING@EXAMPLE.COM", "password": "Duplicate-pass-123"},
        )
        self.assertEqual(duplicate.status_code, 409)
        self.assertEqual(duplicate.json()["code"], "email_taken")

    def test_a_refused_name_or_password_names_its_first_reason_by_code(self):
        for username, password, code, params in (
            ("bad name!", "Refused-pass-123", "username_invalid", {}),
            ("x" * 151, "Refused-pass-123", "username_too_long", {"max_length": 150}),
            # A name unlike the password, as a similar one is refused for that first.
            ("brief-entry", "Short-1", "password_too_short", {"min_length": 10}),
            ("long-password", "a" * 129, "password_too_long", {"max_length": 128}),
            # Common and all digits: the first validator's reason only.
            ("digits-password", "1234567890", "password_too_common", {}),
            ("numeric-password", "8301947265", "password_entirely_numeric", {}),
            ("lighthouse-keeper", "lighthouse-keeper", "password_too_similar", {}),
        ):
            with self.subTest(code=code):
                refused = self.post("/api/auth/register", {"username": username, "email": f"{code}@example.com", "password": password})
                self.assertEqual(refused.status_code, 400)
                self.assertEqual((refused.json()["code"], refused.json()["params"]), (code, params))

    def test_a_new_account_keeps_its_email_tidied_and_has_setup_to_do(self):
        created = self.post(
            "/api/auth/register", {"username": "new-user", "email": "  New.User@Example.COM ", "password": "New-user-pass-123"},
        )
        self.assertEqual(created.status_code, 200)
        self.assertEqual(created.json()["email"], "new.user@example.com")
        self.assertFalse(get_user_preferences(get_user_model().objects.get(username="new-user")).setup_completed)

    def test_a_new_account_starts_in_the_language_it_signed_up_in(self):
        for username, language, expected in (("english-user", "en", "en"), ("unknown-language", "xx", "ko"), ("no-language", None, "ko")):
            with self.subTest(language=language):
                # Each sign-up comes from a new visitor, since signing up signs that visitor in.
                self.client = Client(enforce_csrf_checks=True)
                self.client.get("/api/auth/csrf")
                self.csrf = self.client.cookies["csrftoken"].value
                payload = {"username": username, "email": f"{username}@example.com", "password": "Language-pass-123"}
                if language is not None:
                    payload["language"] = language
                self.assertEqual(self.post("/api/auth/register", payload).status_code, 200)
                self.assertEqual(get_user_preferences(get_user_model().objects.get(username=username)).language, expected)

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
