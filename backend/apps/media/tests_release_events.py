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
                self.assertEqual(release_descriptor(event, compact=True), compact)
                self.assertEqual(release_descriptor(event), full)

    def test_a_release_goes_by_its_label(self):
        self.assertEqual(release_descriptor(ReleaseEvent(kind=ReleaseEvent.Kind.RELEASE, label="한국 극장 개봉")), "한국 극장 개봉")
        self.assertEqual(release_descriptor(ReleaseEvent(kind=ReleaseEvent.Kind.RELEASE, label="")), "공개")
