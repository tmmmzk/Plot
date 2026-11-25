"""The server's own words for notifications and the calendar feed: every language has every key and place."""

from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase

from .messages import MESSAGES, PLACE, message, user_language
from .models import UserPreferences, get_user_preferences


def places(text: str) -> set[str]:
    return {match.group(1) for match in PLACE.finditer(text)}


class MessageDictionaryTests(SimpleTestCase):
    def test_every_language_has_the_korean_keys_and_places(self):
        korean = MESSAGES["ko"]
        for language, messages in MESSAGES.items():
            with self.subTest(language=language):
                self.assertEqual(set(messages), set(korean))
                for key, text in messages.items():
                    self.assertEqual(places(text), places(korean[key]), key)

    def test_places_are_filled_with_their_josa(self):
        self.assertEqual(
            message("ko", "notification.episode.body", title="작품", descriptor="에피소드 3", schedule="오늘"),
            "**작품**의 에피소드 3이 오늘 방영될 예정이에요.",
        )
        self.assertEqual(message("ko", "notification.failure.slackRejected"), "Slack이 알림 전송을 거부했습니다")

    def test_a_place_without_a_value_is_left_and_an_unknown_language_reads_korean(self):
        self.assertEqual(message("ko", "calendar.provider"), "제공자: {source}")
        self.assertEqual(message("ja", "calendar.name"), MESSAGES["ko"]["calendar.name"])


class UserLanguageTests(TestCase):
    def test_a_user_reads_their_own_language(self):
        user = get_user_model().objects.create_user("reader", password="unused-password-1")
        self.assertEqual(user_language(user), "ko")
        preferences = get_user_preferences(user)
        preferences.language = UserPreferences.Language.ENGLISH
        preferences.save(update_fields=["language"])
        self.assertEqual(user_language(user), "en")
