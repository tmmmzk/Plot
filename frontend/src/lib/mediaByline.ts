import type { Catalog } from "../types/media";

// People who made the work, as the library's creator filter counts them; translators and the like are not.
export const creativeRoles = new Set<string>(["director", "screenplay", "writer", "original_creator", "creator", "author", "artist", "editor", "creative_other"]);

/** The line under a work's title: a film or series' original title, a game's platforms, a book's creators. */
export function getMediaByline(work: { title: string; original_title?: string | null; catalog?: Catalog | null }): string {
  const original = work.original_title?.trim();
  if (original && original !== work.title.trim()) return original;
  const platforms = work.catalog?.game?.platforms ?? [];
  if (platforms.length) return platforms.slice(0, 3).join(", ");
  return (work.catalog?.contributors.people.items ?? [])
    .filter((item) => item.roles.some((role) => creativeRoles.has(role)))
    .slice(0, 3)
    .map((item) => item.person.name)
    .join(", ");
}
