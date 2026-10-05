from datetime import date
from decimal import Decimal
from types import SimpleNamespace

from django.test import SimpleTestCase
from django.utils import timezone

from .models import TrackingEntry
from .tracking_state import MAX_PROGRESS, apply_status_invariants, normalize_progress
from .tv_tracking import episode_progress_status, released_season_groups


class TrackingStateRuleTests(SimpleTestCase):
    def test_progress_is_clamped_before_rounding(self):
        # Rounding first used to overflow the Decimal context for huge values.
        for progress in (1e27, 1e100, Decimal("1e27")):
            with self.subTest(progress=progress):
                self.assertEqual(normalize_progress(progress, None), Decimal(MAX_PROGRESS))
                self.assertEqual(normalize_progress(progress, 12), Decimal("12.0"))
        self.assertEqual(normalize_progress(-5, None), Decimal("0.0"))
        self.assertEqual(normalize_progress(12.34, None), Decimal("12.3"))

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
        def on(value, precision="day"):
            return {"value": value, "precision": precision, "basis": "reported"}

        groups = [
            {"number": 1, "released_at": on("2026-01-01"), "item_count": 12},
            # A season TMDB already lists with its episodes still airs later.
            {"number": 2, "released_at": on("2027-01-01"), "item_count": 12},
            {"number": 3, "released_at": None, "item_count": 0},
            {"number": 4, "released_at": None, "item_count": 8},
            # A partial date compares at its precision.
            {"number": 5, "released_at": on("2026-09", "month"), "item_count": 10},
            {"number": 6, "released_at": on("2026-10", "month"), "item_count": 10},
            # A date only in words says nothing, so the episodes decide.
            {"number": 7, "released_at": on("Q4 2026", "text"), "item_count": 0},
        ]

        released = released_season_groups(groups, date(2026, 9, 19))

        self.assertEqual([group["number"] for group in released], [1, 4, 5])
