import { useCallback, useLayoutEffect, useSyncExternalStore } from "react";

import { type Particle, withParticle } from "../lib/korean";
import { en } from "./en";
import { ko, type Messages } from "./ko";

export type Language = "ko" | "en";
/** Each language in its own name, so it can be found whatever language the screen is in. */
export const languageNames: Record<Language, string> = { ko: "한국어", en: "English" };

type Leaves<T, Prefix extends string = ""> = {
  [Key in keyof T & string]: T[Key] extends string ? `${Prefix}${Key}` : Leaves<T[Key], `${Prefix}${Key}.`>
}[keyof T & string];
type At<T, Key extends string> = Key extends `${infer Head}.${infer Rest}`
  ? Head extends keyof T ? At<T[Head], Rest> : never
  : Key extends keyof T ? T[Key] : never;
type PlaceName<Place> = Place extends `${infer Name}:${string}` ? Name : Place;
type Placeholders<Text> = Text extends `${string}{${infer Place}}${infer Rest}` ? PlaceName<Place> | Placeholders<Rest> : never;

export type MessageKey = Leaves<typeof ko>;
type Params<Key extends MessageKey> = Placeholders<At<typeof ko, Key>>;
/** The values a message's `{name}` (or `{name:을}`) places take, read from the Korean text; none for a message without them. */
export type MessageArgs<Key extends MessageKey> = [Params<Key>] extends [never] ? [] : [Record<Params<Key>, string | number>];
/** The keys of messages without `{name}` places, for code that picks one of several and shows it as is. */
export type PlainMessageKey = { [Key in MessageKey]: [Params<Key>] extends [never] ? Key : never }[MessageKey];

const dictionaries: Record<Language, Messages> = { ko, en };
const storageKey = "plot-language";

function isLanguage(value: unknown): value is Language {
  return value === "ko" || value === "en";
}

// The cached language is only for first paint; a signed-in account's preference replaces it.
function startingLanguage(): Language {
  try {
    const cached = localStorage.getItem(storageKey);
    if (isLanguage(cached)) return cached;
  } catch { /* Storage may be unavailable. */ }
  for (const tag of navigator.languages ?? [navigator.language]) {
    const base = tag.split("-")[0].toLowerCase();
    if (isLanguage(base)) return base;
  }
  return "ko";
}

let current = startingLanguage();
document.documentElement.lang = current;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function currentLanguage() {
  return current;
}

export function setLanguage(language: Language) {
  try { localStorage.setItem(storageKey, language); } catch { /* Keep the in-memory language. */ }
  if (language === current) return;
  current = language;
  document.documentElement.lang = language;
  for (const listener of listeners) listener();
}

function lookup(language: Language, key: string) {
  let value: unknown = dictionaries[language];
  for (const part of key.split(".")) value = (value as Record<string, unknown> | undefined)?.[part];
  return typeof value === "string" ? value : undefined;
}

const particles = new Set(["을", "이", "은", "과", "으로"]);
const pluralRules = new Map<string, Intl.PluralRules>();

/** Which of a word's forms a count takes, `title/titles` for English; a word with one form, as Korean words are, as it is.
 * The count is read as shown: "1,234" is a thousand and more, and "1.0" keeps its decimal, so it takes "years". */
function countForm(language: Language, forms: string, count: string | number) {
  const [one, other] = forms.split("/");
  if (other === undefined) return forms;
  const shown = String(count).replace(/,/g, "");
  // Plural rules count at most 100 decimals; a few are enough to tell "1.0" from "1".
  const decimals = Math.min(shown.split(".")[1]?.length ?? 0, 20);
  const key = `${language}:${decimals}`;
  let rules = pluralRules.get(key);
  if (!rules) pluralRules.set(key, rules = new Intl.PluralRules(language, { minimumFractionDigits: decimals }));
  return rules.select(Number(shown)) === "one" ? one : other;
}

/** A unit shown beside a number the screen draws itself, in the form the number takes: " title" or " titles". */
export function countWord(text: string, count: string | number) {
  return countForm(current, text, count);
}

function translate(language: Language, key: string, params?: Record<string, string | number>) {
  const text = lookup(language, key) ?? key;
  // `{name:을}` puts the particle its last sound takes after the value, for Korean text about names it cannot know.
  // `{count:title/titles}` writes the count and the word in the form it takes: "1 title", "2 titles".
  return params ? text.replace(/\{(\w+)(?::([^}]+))?\}/g, (place, name: string, option?: string) => {
    if (!(name in params)) return place;
    const value = params[name];
    if (option?.includes("/")) return `${value} ${countForm(language, option, value)}`;
    return option && particles.has(option) ? withParticle(String(value), option as Particle) : String(value);
  }) : text;
}

/** What a refusal the server named by code says in the current language; undefined for a code this page does not know.
 * The code is the `apiErrors` key as sent, looked up as one word. */
export function apiErrorMessage(code: string, params?: Record<string, string | number>) {
  if (!Object.prototype.hasOwnProperty.call(dictionaries[current].apiErrors, code)) return undefined;
  return translate(current, `apiErrors.${code}`, params);
}

/** A message in the current language. Components use `useT` instead, so they show the new language when it changes. */
export function t<Key extends MessageKey>(key: Key, ...args: MessageArgs<Key>) {
  return translate(current, key, args[0]);
}

export function useLanguage() {
  return useSyncExternalStore(subscribe, currentLanguage);
}

export function useT() {
  const language = useLanguage();
  return useCallback(
    <Key extends MessageKey>(key: Key, ...args: MessageArgs<Key>) => translate(language, key, args[0]),
    [language]
  );
}

export type Translate = ReturnType<typeof useT>;

/** Shows the signed-in account's language, set before paint so the screen does not flash the cached one. */
export function useLanguagePreference(language: Language) {
  useLayoutEffect(() => setLanguage(language), [language]);
}
