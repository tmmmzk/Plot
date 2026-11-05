import { useCallback, useLayoutEffect, useSyncExternalStore } from "react";

import { en } from "./en";
import { ko, type Translation } from "./ko";

export type Language = "ko" | "en";
/** Each language in its own name, so it can be found whatever language the screen is in. */
export const languageNames: Record<Language, string> = { ko: "한국어", en: "English" };

type Leaves<T, Prefix extends string = ""> = {
  [Key in keyof T & string]: T[Key] extends string ? `${Prefix}${Key}` : Leaves<T[Key], `${Prefix}${Key}.`>
}[keyof T & string];
type At<T, Key extends string> = Key extends `${infer Head}.${infer Rest}`
  ? Head extends keyof T ? At<T[Head], Rest> : never
  : Key extends keyof T ? T[Key] : never;
type Placeholders<Text> = Text extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

export type MessageKey = Leaves<typeof ko>;
type Params<Key extends MessageKey> = Placeholders<At<typeof ko, Key>>;
/** The values a message's `{name}` places take, read from the Korean text; none for a message without them. */
export type MessageArgs<Key extends MessageKey> = [Params<Key>] extends [never] ? [] : [Record<Params<Key>, string | number>];
/** The keys of messages without `{name}` places, for code that picks one of several and shows it as is. */
export type PlainMessageKey = { [Key in MessageKey]: [Params<Key>] extends [never] ? Key : never }[MessageKey];

const dictionaries: Record<Language, Translation> = { ko, en };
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

function lookup(messages: Translation, key: string) {
  let value: unknown = messages;
  for (const part of key.split(".")) value = (value as Record<string, unknown> | undefined)?.[part];
  return typeof value === "string" ? value : undefined;
}

function translate(language: Language, key: string, params?: Record<string, string | number>) {
  // A key not translated yet shows the Korean, the source every key has.
  const text = lookup(dictionaries[language], key) ?? lookup(ko, key) ?? key;
  return params ? text.replace(/\{(\w+)\}/g, (place, name: string) => name in params ? String(params[name]) : place) : text;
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
