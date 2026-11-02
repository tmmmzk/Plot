from __future__ import annotations

from typing import Any

from django.db import transaction

from apps.providers.structure import empty_structure, fetch_provider_structure

from .models import MediaItem, MediaStructureSnapshot, TrackingEntry
from .tracking_state import first_int
from .tv_tracking import season_group_title, season_groups


# The shape of stored structures. A snapshot written in another shape, such as one an older process saved
# while a release rolled out, no longer matches and is fetched again. Raising it invalidates every snapshot,
# so a migration that moves stored structures to a new shape rewrites their revisions too. These shapes have no
# migration on purpose: "season-synopsis-4" a snapshot whose season took the series' synopsis,
# "related-classification-5" one whose related works do not say how they would be filed, and "episode-fallback-6" one
# whose untranslated episodes have no title or synopsis, are fetched again when their work is opened.
STRUCTURE_SHAPE = "|episode-fallback-6"


def structure_revision(media: MediaItem) -> str:
    metadata = media.metadata if isinstance(media.metadata, dict) else {}
    refreshed = str(metadata.get("detail_refreshed_at") or "")
    return refreshed[:64 - len(STRUCTURE_SHAPE)] + STRUCTURE_SHAPE


def stored_structure_snapshot(media: MediaItem, group: str = "") -> MediaStructureSnapshot | None:
    return MediaStructureSnapshot.objects.filter(media=media, group_key=group[:40]).first()


def fetch_structure(
    media: MediaItem,
    group: str = "",
    *,
    force: bool = False,
    cache_revision: str | None = None,
) -> dict[str, Any]:
    group_key = group[:40]
    structure = fetch_provider_structure(
        media.primary_provider,
        media.primary_provider_id,
        media.media_type,
        group=group_key,
        cache_revision=structure_revision(media) if cache_revision is None else cache_revision,
        force=force,
    )
    if not isinstance(structure, dict):
        structure = empty_structure(media.primary_provider)
    return structure


@transaction.atomic
def store_structure_snapshot(
    media: MediaItem,
    structure: dict[str, Any],
    group: str = "",
    *,
    clear_group_snapshots: bool = False,
) -> dict[str, Any]:
    group_key = group[:40]
    MediaStructureSnapshot.objects.update_or_create(
        media=media,
        group_key=group_key,
        defaults={"payload": structure, "revision": structure_revision(media)},
    )
    if clear_group_snapshots and not group_key:
        MediaStructureSnapshot.objects.filter(media=media).exclude(group_key="").delete()
    if not group_key:
        _follow_seasons(media, structure)
    return structure


def _follow_seasons(media: MediaItem, structure: dict[str, Any]) -> None:
    """Season records keep the title and poster their season had when added; a structure fetched again, as after a
    refresh in another metadata language, brings them the current title, and a season added before it had a poster
    the one it has since. Without one the record keeps what it holds."""
    for group in season_groups(structure, specials=True):
        number = first_int(group.get("number"))
        title = season_group_title(group, number)
        seasons = TrackingEntry.objects.filter(media=media, season_number=number)
        seasons.exclude(season_title=title).update(season_title=title)
        if poster := str(group.get("poster_url") or ""):
            seasons.exclude(season_poster_url=poster).update(season_poster_url=poster)


def refresh_structure_snapshot(
    media: MediaItem,
    group: str = "",
    *,
    clear_group_snapshots: bool = False,
    force: bool = False,
) -> dict[str, Any]:
    structure = fetch_structure(media, group, force=force)
    return store_structure_snapshot(
        media,
        structure,
        group,
        clear_group_snapshots=clear_group_snapshots,
    )


def current_structure(media: MediaItem, group: str = "") -> dict[str, Any] | None:
    """The stored structure while it belongs to the work's current details; none once the details moved on."""
    snapshot = stored_structure_snapshot(media, group[:40])
    if snapshot is not None and isinstance(snapshot.payload, dict) and snapshot.revision == structure_revision(media):
        return snapshot.payload
    return None


def get_or_refresh_structure(media: MediaItem, group: str = "") -> dict[str, Any]:
    group_key = group[:40]
    structure = current_structure(media, group_key)
    if structure is not None:
        return structure
    return refresh_structure_snapshot(
        media,
        group_key,
        clear_group_snapshots=not group_key,
    )
