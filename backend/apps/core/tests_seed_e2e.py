from io import StringIO

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings

from apps.core.management.commands.seed_e2e import ACCOUNTS, WORKS
from apps.core.models import UserPreferences
from apps.media.models import TrackingEntry
from apps.providers.models import ProviderConfig


class SeedE2ETests(TestCase):
    def test_refuses_outside_the_e2e_stack(self):
        with self.assertRaises(CommandError):
            call_command("seed_e2e", stdout=StringIO())
        self.assertFalse(get_user_model().objects.exists())

    @override_settings(PLOT_E2E=True, PLOT_E2E_PASSWORD="e2e-test-password")
    def test_seeds_signed_up_accounts_with_their_works_and_no_providers_twice_over(self):
        for _ in range(2):
            call_command("seed_e2e", stdout=StringIO())
        users = get_user_model().objects.filter(email__in=ACCOUNTS)
        self.assertEqual(users.count(), len(ACCOUNTS))
        for user in users:
            self.assertTrue(user.check_password("e2e-test-password"))
            self.assertTrue(UserPreferences.objects.get(user=user).setup_completed)
            self.assertEqual(
                sorted(TrackingEntry.objects.filter(user=user).values_list("media__title", flat=True)),
                sorted(work["title"] for work in WORKS[user.email]),
            )
        self.assertFalse(ProviderConfig.objects.filter(enabled=True).exists())
