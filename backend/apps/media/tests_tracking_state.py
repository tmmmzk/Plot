from datetime import date
from types import SimpleNamespace

from django.test import SimpleTestCase
from django.utils import timezone

from .models import TrackingEntry
from .tracking_state import apply_status_invariants
from .tv_tracking import episode_progress_status, released_season_groups


class TrackingStateRuleTests(SimpleTestCase):
    def test_zero_episode_progress_never_completes_an_empty_season(self):
        for status in TrackingEntry.Status.values:
            for total in (0, None, 12):
                with self.subTest(status=status, total=total):
                    expected = "planned" if status in {"in_progress", "completed"} else status
                    self.assertEqual(episode_progress_status(status, 0, total, resume=True), expected)

    def test_completion_uses_same_dates_and_progress_invariants(self):
        entry = TrackingEntry(
            status=TrackingEntry.Status.COMPLETED,
            progress=3,
            total=12,
        )
        preferences = SimpleNamespace(
            set_started_on_progress=True,
            set_finished_on_complete=True,
        )

        apply_status_invariants(entry, TrackingEntry.Status.IN_PROGRESS, preferences)

        self.assertEqual(entry.progress, 12)
        self.assertEqual(entry.finished_on, timezone.localdate())

    def test_episode_progress_status_handles_clear_complete_and_resume(self):
        self.assertEqual(
            episode_progress_status(TrackingEntry.Status.COMPLETED, 0, 12, resume=False),
            TrackingEntry.Status.PLANNED,
        )
        self.assertEqual(
            episode_progress_status(TrackingEntry.Status.IN_PROGRESS, 12, 12, resume=False),
            TrackingEntry.Status.COMPLETED,
        )
        self.assertEqual(
            episode_progress_status(TrackingEntry.Status.COMPLETED, 4, 12, resume=False),
            TrackingEntry.Status.IN_PROGRESS,
        )

    def test_released_seasons_excludes_future_and_empty_groups(self):
        groups = [
            {"number": 1, "release_date": "2026-01-01", "item_count": 12},
            {"number": 2, "release_date": "2027-01-01", "item_count": 12},
            {"number": 3, "release_date": "", "item_count": 0},
            {"number": 4, "release_date": "", "item_count": 8},
        ]

        released = released_season_groups(groups, date(2026, 9, 19))

        self.assertEqual([group["number"] for group in released], [1, 4])
