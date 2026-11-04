"""The josa a server message puts after a word, the same as frontend/tests/korean.test.ts."""

from django.test import SimpleTestCase

from .korean import josa


class JosaTests(SimpleTestCase):
    def test_hangul_takes_the_josa_of_its_last_sound(self):
        for word, particle, expected in (
            ("도서", "을", "도서를"),
            ("애니메이션", "을", "애니메이션을"),
            ("영화", "이", "영화가"),
            ("게임", "은", "게임은"),
            ("만화", "과", "만화와"),
            ("책장", "으로", "책장으로"),
            ("영화", "으로", "영화로"),
            ("서울", "으로", "서울로"),
        ):
            with self.subTest(word=word, particle=particle):
                self.assertEqual(josa(word, particle), expected)

    def test_latin_letters_and_digits_are_read_aloud(self):
        for word, particle, expected in (
            ("TV", "이", "TV가"),
            ("MCU", "을", "MCU를"),
            ("Film", "을", "Film을"),
            ("Mail", "으로", "Mail로"),
            ("2026", "을", "2026을"),
            ("시즌 2", "을", "시즌 2를"),
            ("시즌 3", "을", "시즌 3을"),
            ("에피소드 4", "이", "에피소드 4가"),
            ("에피소드 3", "이", "에피소드 3이"),
            ("7", "으로", "7로"),
            ("10", "으로", "10으로"),
        ):
            with self.subTest(word=word, particle=particle):
                self.assertEqual(josa(word, particle), expected)
