from __future__ import annotations

from typing import Any

from django.db import transaction

from apps.providers.structure import empty_structure, fetch_provider_structure

from .models import MediaItem, MediaStructureSnapshot


def structure_revision(media: MediaItem) -> str:
    metadata = media.metadata if isinstance(media.metadata, dict) else {}
    return str(metadata.get("detail_refreshed_at") or "")[:64]


def stored_structure_snapshot(media: MediaItem, group: str = "") -> MediaStructureSnapshot | None:
    return MediaStructureSnapshot.objects.filter(media=media, group_key=group[:40]).first()


@transaction.atomic
def refresh_structure_snapshot(
    media: MediaItem,
    group: str = "",
    *,
    clear_group_snapshots: bool = False,
) -> dict[str, Any]:
    group_key = group[:40]
    revision = structure_revision(media)
    structure = fetch_provider_structure(
        media.primary_provider,
        media.primary_provider_id,
        media.media_type,
        group=group_key,
        cache_revision=revision,
    )
    if not isinstance(structure, dict):
        structure = empty_structure(media.primary_provider)
    MediaStructureSnapshot.objects.update_or_create(
        media=media,
        group_key=group_key,
        defaults={"payload": structure, "revision": revision},
    )
    if clear_group_snapshots and not group_key:
        MediaStructureSnapshot.objects.filter(media=media).exclude(group_key="").delete()
    return structure


def get_or_refresh_structure(media: MediaItem, group: str = "") -> dict[str, Any]:
    group_key = group[:40]
    snapshot = stored_structure_snapshot(media, group_key)
    revision = structure_revision(media)
    if snapshot is not None and isinstance(snapshot.payload, dict) and snapshot.revision == revision:
        return snapshot.payload
    return refresh_structure_snapshot(
        media,
        group_key,
        clear_group_snapshots=not group_key,
    )
