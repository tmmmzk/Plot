import type { SearchResult } from "./media";

export type MediaListItem = SearchResult & { media_id: number; entry_id: number | null; slug: string };
export type MediaListSummary = { id: number; title: string; description: string; cover_url: string; cover_focus_x: number; cover_focus_y: number; has_custom_cover: boolean; item_count: number };
export type MediaList = MediaListSummary & { share_path: string; items: MediaListItem[]; created_at: string; updated_at: string };
export type MediaListWrite = { title: string; description: string };
