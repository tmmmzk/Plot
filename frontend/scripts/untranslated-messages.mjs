import { createServer } from "vite";

// Lists the messages a language still has in Korean, the copy every key starts with, one "key<TAB>text" line each.
const language = process.argv[2] ?? "en";
const hangul = /[가-힣]/;
const server = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true } });
try {
  const { [language]: translation } = await server.ssrLoadModule(`/src/i18n/${language}/index.ts`);
  const untranslated = [];
  const walk = (messages, prefix) => {
    for (const [key, value] of Object.entries(messages)) {
      if (typeof value !== "string") walk(value, `${prefix}${key}.`);
      else if (hangul.test(value)) untranslated.push(`${prefix}${key}\t${value}`);
    }
  };
  walk(translation, "");
  console.log(untranslated.join("\n"));
  console.error(`${untranslated.length} untranslated`);
} finally {
  await server.close();
}
