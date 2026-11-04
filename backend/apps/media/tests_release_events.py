"""How a saved release event is named wherever Plot shows it."""

from django.test import SimpleTestCase

from .models import ReleaseEvent
from .release_events import release_descriptor


class ReleaseDescriptorTests(SimpleTestCase):
    def test_an_episode_names_its_season_and_a_special_as_one(self):
        for season_number, compact, full in (
            (2, "S02E03", "시즌 2 에피소드 3"),
            (0, "스페셜 E03", "스페셜 에피소드 3"),
            (None, "EP 3", "에피소드 3"),
        ):
            with self.subTest(season_number=season_number):
                event = ReleaseEvent(kind=ReleaseEvent.Kind.EPISODE, season_number=season_number, episode_number=3)
                self.assertEqual(release_descriptor([event], compact=True), compact)
                self.assertEqual(release_descriptor([event]), full)

    def test_episodes_released_together_name_their_range(self):
        def batch(season_number, *numbers):
            return [
                ReleaseEvent(kind=ReleaseEvent.Kind.EPISODE, season_number=season_number, episode_number=number)
                for number in numbers
            ]

        for events, compact, full in (
            (batch(2, 3, 1, 2), "S02E01–E03", "시즌 2 에피소드 1–3"),
            (batch(0, 1, 2), "스페셜 E01–E02", "스페셜 에피소드 1–2"),
            (batch(None, 10, 11, 12), "EP 10–12", "에피소드 10–12"),
            (batch(1, 1, 3, 5), "S01E01, E03, E05", "시즌 1 에피소드 1, 3, 5"),
        ):
            with self.subTest(full=full):
                self.assertEqual(release_descriptor(events, compact=True), compact)
                self.assertEqual(release_descriptor(events), full)

    def test_a_release_goes_by_its_label(self):
        self.assertEqual(release_descriptor([ReleaseEvent(kind=ReleaseEvent.Kind.RELEASE, label="한국 극장 개봉")]), "한국 극장 개봉")
        self.assertEqual(release_descriptor([ReleaseEvent(kind=ReleaseEvent.Kind.RELEASE, label="")]), "공개")
