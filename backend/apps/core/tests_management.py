from io import StringIO
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import Client, TestCase
from plot.test_client import CatalogClient as Client
from django.utils import timezone

from .models import PasskeyCredential, UserSecurity


User = get_user_model()


class RecoverAccountCommandTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="owner",
            email="owner@example.com",
            password="Old-owner-pass-123!",
            is_active=False,
            is_staff=True,
            is_superuser=True,
        )
        self.security = UserSecurity.objects.create(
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

    @patch("apps.core.management.commands.recover_account.getpass.getpass")
    @patch("builtins.input", return_value="owner")
    def test_recovers_account_by_email_without_changing_account_state(
        self,
        input_mock,
        getpass_mock,
    ):
        getpass_mock.side_effect = ["New-owner-pass-456!", "New-owner-pass-456!"]
        self.user.is_active = True
        self.user.save(update_fields=["is_active"])
        client = Client()
        client.force_login(self.user)
        output = StringIO()

        call_command("recover_account", "OWNER@EXAMPLE.COM", stdout=output)

        self.user.refresh_from_db()
        self.security.refresh_from_db()
        self.assertTrue(self.user.check_password("New-owner-pass-456!"))
        self.assertTrue(self.user.is_active)
        self.assertTrue(self.user.is_staff)
        self.assertTrue(self.user.is_superuser)
        self.assertEqual(self.security.totp_secret_encrypted, "")
        self.assertIsNone(self.security.totp_confirmed_at)
        self.assertEqual(self.security.totp_last_used_timecode, -1)
        self.assertEqual(self.security.recovery_code_hashes, [])
        self.assertFalse(PasskeyCredential.objects.filter(user=self.user).exists())
        self.assertEqual(client.get("/api/auth/me").status_code, 401)
        self.assertIn("계정 복구 완료: owner", output.getvalue())
        input_mock.assert_called_once()

    @patch("apps.core.management.commands.recover_account.getpass.getpass")
    @patch("builtins.input", return_value="owner")
    def test_keeps_inactive_account_disabled(self, input_mock, getpass_mock):
        getpass_mock.side_effect = ["New-owner-pass-456!", "New-owner-pass-456!"]

        call_command("recover_account", "owner", stdout=StringIO())

        self.user.refresh_from_db()
        self.assertFalse(self.user.is_active)
        self.assertTrue(self.user.check_password("New-owner-pass-456!"))
        input_mock.assert_called_once()

    @patch("apps.core.management.commands.recover_account.getpass.getpass")
    @patch("builtins.input", return_value="wrong-user")
    def test_requires_exact_username_confirmation(self, input_mock, getpass_mock):
        with self.assertRaisesMessage(CommandError, "계정 복구를 취소했습니다"):
            call_command("recover_account", "owner")

        self.user.refresh_from_db()
        self.security.refresh_from_db()
        self.assertTrue(self.user.check_password("Old-owner-pass-123!"))
        self.assertFalse(self.user.is_active)
        self.assertNotEqual(self.security.totp_secret_encrypted, "")
        self.assertTrue(PasskeyCredential.objects.filter(user=self.user).exists())
        getpass_mock.assert_not_called()
        input_mock.assert_called_once()

    @patch("apps.core.management.commands.recover_account.getpass.getpass")
    @patch("builtins.input", return_value="owner")
    def test_rejects_password_that_does_not_meet_policy(self, input_mock, getpass_mock):
        getpass_mock.side_effect = ["short", "short"]

        with self.assertRaisesMessage(CommandError, "비밀번호 정책을 충족하지 않습니다"):
            call_command("recover_account", "owner")

        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("Old-owner-pass-123!"))
        self.assertFalse(self.user.is_active)
        input_mock.assert_called_once()
