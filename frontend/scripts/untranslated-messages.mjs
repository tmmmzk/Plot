import { createServer } from "vite";

// Lists the Korean messages a language has no text for yet, one "key<TAB>Korean" line each, to hand to a translator.
const language = process.argv[2] ?? "en";
const server = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true } });
try {
  const { ko } = await server.ssrLoadModule("/src/i18n/ko/index.ts");
  const { [language]: translation } = await server.ssrLoadModule(`/src/i18n/${language}/index.ts`);
  const missing = [];
  const walk = (source, target, prefix) => {
    for (const [key, value] of Object.entries(source)) {
      if (typeof value === "string") {
        if (typeof target?.[key] !== "string") missing.push(`${prefix}${key}\t${value}`);
      } else walk(value, target?.[key], `${prefix}${key}.`);
    }
  };
  walk(ko, translation, "");
  console.log(missing.join("\n"));
  console.error(`${missing.length} untranslated`);
} finally {
  await server.close();
}
