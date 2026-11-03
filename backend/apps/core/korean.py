"""Korean josa for messages the server writes. Mirrors withParticle in frontend/src/lib/korean.ts; change both together."""

import re

PAIRS = {"을": ("을", "를"), "이": ("이", "가"), "은": ("은", "는"), "과": ("과", "와"), "으로": ("으로", "로")}

# Latin letters and digits as Korean reads them aloud: those ending in a consonant, and those ending in ㄹ ("L" as 엘,
# "7" as 칠). "TV" is 티비, so it ends in a vowel.
CLOSED_LETTERS = re.compile(r"[lmnr013678]$", re.IGNORECASE)
RIEUL_LETTERS = re.compile(r"[lr178]$", re.IGNORECASE)


def josa(word: str, particle: str) -> str:
    """A word with the josa its last sound takes: 을 or 를, 이 or 가, 은 or 는, 과 or 와, 으로 or 로 (로 after ㄹ too).

    Names come from users and providers, so a word ending in Latin letters or digits is read as Korean reads them.
    """
    last = word.strip()[-1:]
    code = ord(last) - 0xAC00 if last else -1
    hangul = 0 <= code < 11_172
    closed = code % 28 != 0 if hangul else bool(CLOSED_LETTERS.search(last))
    rieul = code % 28 == 8 if hangul else bool(RIEUL_LETTERS.search(last))
    after_consonant, after_vowel = PAIRS[particle]
    return f"{word}{after_consonant if closed and not (particle == '으로' and rieul) else after_vowel}"
