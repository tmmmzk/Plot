// What a work is shown as: menus, search filters, addresses. A user can change it.
export type MediaCategory = "movie" | "tv" | "anime" | "manga" | "game" | "book";
// How a work is stored: which provider record it is, and how its seasons and progress behave. It holds the same words
// as a category without meaning one, so neither passes for the other; docs/reference/media-category.md has the rule.
export type StoredMediaType = string & { readonly __brand: "StoredMediaType" };
