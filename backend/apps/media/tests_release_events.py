"""How a saved release event is named wherever Plot shows it."""

from importlib import import_module

from django.test import SimpleTestCase

from .models import MediaItem, ReleaseEvent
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
            (batch(2, 3, 1, 2), "S02E01–E03", "시즌 2 에피소드 1~3"),
            (batch(0, 1, 2), "스페셜 E01–E02", "스페셜 에피소드 1~2"),
            (batch(None, 10, 11, 12), "EP 10–12", "에피소드 10~12"),
            (batch(1, 1, 3, 5), "S01E01, E03, E05", "시즌 1 에피소드 1, 3, 5"),
        ):
            with self.subTest(full=full):
                self.assertEqual(release_descriptor(events, compact=True), compact)
                self.assertEqual(release_descriptor(events), full)

    def test_english_names_one_episode_or_several_with_a_comma_after_the_season(self):
        def batch(season_number, *numbers):
            return [
                ReleaseEvent(kind=ReleaseEvent.Kind.EPISODE, season_number=season_number, episode_number=number)
                for number in numbers
            ]

        for events, full in (
            (batch(2, 3), "Season 2, Episode 3"),
            (batch(2, 3, 4), "Season 2, Episodes 3–4"),
            (batch(0, 1), "Special Episode 1"),
            (batch(0, 1, 2), "Special Episodes 1–2"),
            (batch(None, 7), "Episode 7"),
            (batch(None, 1, 3), "Episodes 1, 3"),
        ):
            with self.subTest(full=full):
                self.assertEqual(release_descriptor(events, language="en"), full)

    def test_a_release_is_named_by_its_fields(self):
        def release(media_type="movie", **fields):
            return [ReleaseEvent(kind=ReleaseEvent.Kind.RELEASE, media=MediaItem(media_type=media_type), **fields)]

        for events, name in (
            (release(), "개봉"),
            (release("game"), "출시"),
            (release("podcast"), "공개"),
            (release(release_type=ReleaseEvent.ReleaseType.THEATRICAL, region="KR"), "한국 극장 개봉"),
            (release(release_type=ReleaseEvent.ReleaseType.DIGITAL), "디지털 공개"),
            (release("game", platforms=["PC", "Switch"]), "출시(PC, Switch)"),
            (release("game", platforms=["PC", "PS5", "Switch", "Xbox"]), "출시(PC, PS5, Switch 외)"),
            # Saved before the fields, in a form the migration could not read back.
            (release(label="특별 상영"), "특별 상영"),
        ):
            with self.subTest(name=name):
                self.assertEqual(release_descriptor(events), name)


class ReleaseNameMigrationTests(SimpleTestCase):
    """0072 reads the Korean names releases were saved with back into the fields that name them now."""

    def test_saved_names_read_back_into_fields(self):
        read_back = import_module("apps.media.migrations.0072_release_event_type_fields").read_back
        for label, fields in (
            ("한국 극장 개봉", {"release_type": "theatrical", "region": "KR", "platforms": []}),
            ("디지털 공개", {"release_type": "digital", "region": "", "platforms": []}),
            ("개봉", {"release_type": "", "region": "", "platforms": []}),
            ("출시", {"release_type": "", "region": "", "platforms": []}),
            ("출시 · PC, Switch", {"release_type": "", "region": "", "platforms": ["PC", "Switch"]}),
            ("출시 · PC, PS5, Switch 외", {"release_type": "", "region": "", "platforms": ["PC", "PS5", "Switch"]}),
            ("방영 시작", {"release_type": "", "region": "", "platforms": []}),
            ("특별 상영", None),
        ):
            with self.subTest(label=label):
                self.assertEqual(read_back(label), fields)
