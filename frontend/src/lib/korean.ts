// backend/apps/core/korean.py follows the same rules for server messages; change both together.
const pairs = { 을: ["을", "를"], 이: ["이", "가"], 은: ["은", "는"], 과: ["과", "와"], 으로: ["으로", "로"] } as const;

// Latin letters and digits as Korean reads them aloud: those ending in a consonant, and those ending in ㄹ ("L" as 엘,
// "7" as 칠). "TV" is 티비, so it ends in a vowel.
const closedLetters = /[lmnr013678]$/i;
const rieulLetters = /[lr178]$/i;

/**
 * A word with the particle its last sound takes: 을 or 를, 이 or 가, 은 or 는, 과 or 와, 으로 or 로 (로 after ㄹ too).
 * Names come from users and providers, so a word ending in Latin letters or digits is read as Korean reads them.
 */
export type Particle = keyof typeof pairs;

export function withParticle(word: string, particle: Particle) {
  const last = word.trim().slice(-1);
  const code = last.charCodeAt(0) - 0xac00;
  const hangul = code >= 0 && code < 11172;
  const closed = hangul ? code % 28 !== 0 : closedLetters.test(last);
  const rieul = hangul ? code % 28 === 8 : rieulLetters.test(last);
  const [afterConsonant, afterVowel] = pairs[particle];
  return `${word}${closed && !(particle === "으로" && rieul) ? afterConsonant : afterVowel}`;
}
