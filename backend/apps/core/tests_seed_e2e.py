from decimal import Decimal
from io import StringIO

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings

from apps.core.management.commands.seed_e2e import ACCOUNTS, WORKS
from apps.core.models import UserPreferences
from apps.media.models import ReleaseEvent, TrackingEntry
from apps.media.releases import latest_schedule_entries, release_schedule_freshness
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
            works = TrackingEntry.objects.filter(user=user, season_number__isnull=True)
            self.assertEqual(
                sorted(works.values_list("media__title", "playthrough")),
                sorted((work["title"], number) for work in WORKS[user.email] for number in range(1, len(work["records"]) + 1)),
            )
        self.assertFalse(ProviderConfig.objects.filter(enabled=True).exists())

        # Each TV work starts on its first season, with the episodes watched so far, like one added in the app.
        season = TrackingEntry.objects.get(media__title="세브란스: 단절", season_number=1)
        self.assertEqual((season.status, season.progress, season.total), ("in_progress", 3, 9))
        self.assertEqual(season.episode_watches.count(), 3)
        self.assertEqual(season.parent_entry.status, "in_progress")
        reread = TrackingEntry.objects.get(media__title="나미야 잡화점의 기적", playthrough=1)
        self.assertEqual(reread.repeats, 3)
        self.assertEqual(
            list(TrackingEntry.objects.filter(media__title="체르노빌").values_list("repeats", flat=True)), [3, 3],
        )
        self.assertEqual(TrackingEntry.objects.get(media__title="젤다의 전설 야생의 숨결").progress, Decimal("12.5"))

        # The scheduled works are on the calendar and fresh, so no screen asks a provider for more.
        entries = latest_schedule_entries(users.get(email="reader@e2e.test"))
        self.assertEqual({entry.media.title for entry in entries.values()}, {"프로젝트 헤일메리", "바이올렛 에버가든"})
        self.assertFalse(release_schedule_freshness(entries)[0])
        self.assertEqual(
            sorted(ReleaseEvent.objects.filter(media__title="바이올렛 에버가든", kind="episode")
                   .values_list("episode_number", "precision")),
            [(10, "datetime"), (11, "datetime"), (12, "date"), (13, "date")],
        )
