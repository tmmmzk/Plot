import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const frontendDirectory = path.resolve(scriptDirectory, "..");
const lockPath = path.join(frontendDirectory, "package-lock.json");
const outputDirectory = path.join(frontendDirectory, "public", "licenses");
const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));

function findLicenseFiles(directory, depth = 0) {
  if (depth > 3) return [];

  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...findLicenseFiles(entryPath, depth + 1));
    } else if (/^(licen[sc]e|copying|notice)(\.|$)/i.test(entry.name)) {
      files.push(entryPath);
    }
  }
  return files.sort();
}

function repositoryUrl(packageJson) {
  const repository = packageJson.repository;
  const value = typeof repository === "string" ? repository : repository?.url;
  return value?.replace(/^git\+/, "").replace(/\.git$/, "") || packageJson.homepage || "";
}

const packages = [];
for (const [packagePath, lockEntry] of Object.entries(lock.packages ?? {})) {
  if (!packagePath.startsWith("node_modules/") || lockEntry.dev) continue;

  const directory = path.join(frontendDirectory, packagePath);
  const packageJsonPath = path.join(directory, "package.json");
  if (!fs.existsSync(packageJsonPath)) {
    throw new Error(`Installed package metadata is missing: ${packagePath}`);
  }

  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
  const licenseFiles = findLicenseFiles(directory);
  if (!licenseFiles.length) {
    throw new Error(`No license file found for ${packageJson.name}@${packageJson.version}`);
  }

  packages.push({
    name: packageJson.name,
    version: packageJson.version,
    license: lockEntry.license || packageJson.license || "Not declared",
    repository: repositoryUrl(packageJson),
    directory,
    licenseFiles
  });
}

packages.sort((left, right) =>
  left.name.localeCompare(right.name) || left.version.localeCompare(right.version)
);

const sections = packages.map((item) => {
  const licenseText = item.licenseFiles.map((licensePath) => {
    const relativePath = path.relative(item.directory, licensePath);
    return `[${relativePath}]\n\n${fs.readFileSync(licensePath, "utf8").trim()}`;
  }).join("\n\n");

  return [
    "================================================================================",
    `${item.name}@${item.version}`,
    `Declared license: ${item.license}`,
    item.repository ? `Source: ${item.repository}` : "",
    "",
    licenseText
  ].filter((line) => line !== "").join("\n");
});

const header = `Plot frontend third-party notices

This file is generated from package-lock.json by
scripts/generate-third-party-notices.mjs. Do not edit it manually.

It contains the license files shipped by every installed production dependency
in the frontend dependency graph. Package inclusion does not imply endorsement.

Brand asset provenance
----------------------
- The TMDB mark is an approved asset downloaded from TMDB's official Logos &
  Attribution page and is used only to identify TMDB as a data provider.
- The IGDB mark is based on the official SVG published in the IGDB Press Kit;
  its fill color was adapted for visibility on Plot's light interface.
- The AniList and Font Awesome attribution marks were sourced from the Simple
  Icons project (CC0-1.0). CC0 does not grant trademark rights; all trademarks
  remain the property of their respective owners.
- The Open Library mark is used only to identify Open Library as a data provider.

TMDB official attribution assets:
https://www.themoviedb.org/about/logos-attribution

IGDB official Press Kit:
https://www.igdb.com/press

Simple Icons license and disclaimer:
https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md
https://github.com/simple-icons/simple-icons/blob/develop/DISCLAIMER.md
`;

fs.mkdirSync(outputDirectory, { recursive: true });
fs.writeFileSync(
  path.join(outputDirectory, "THIRD-PARTY-NOTICES.txt"),
  `${header}\n${sections.join("\n\n")}\n`,
  "utf8"
);

fs.copyFileSync(
  path.join(frontendDirectory, "node_modules", "pretendard", "dist", "LICENSE.txt"),
  path.join(outputDirectory, "pretendard-OFL-1.1.txt")
);
fs.copyFileSync(
  path.join(frontendDirectory, "node_modules", "pretendard-jp", "dist", "LICENSE.txt"),
  path.join(outputDirectory, "pretendard-jp-OFL-1.1.txt")
);
fs.copyFileSync(
  path.join(frontendDirectory, "node_modules", "@fortawesome", "free-solid-svg-icons", "LICENSE.txt"),
  path.join(outputDirectory, "font-awesome-free.txt")
);

console.log(`Generated notices for ${packages.length} production packages.`);
