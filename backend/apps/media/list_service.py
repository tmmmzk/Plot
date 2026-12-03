from django.db.models import Count, Max, OuterRef, Subquery
from django.shortcuts import get_object_or_404
from django.utils import timezone

from apps.core.api_errors import ApiError
from apps.providers.normalization import PROGRESS_UNITS, canonical_total

from .artwork_service import resolved_artwork, user_artwork_map
from .image_sources import list_cover_image_url, media_image_url
from .media_summary import media_summary, normalized_metadata
from .models import MediaItem, MediaList, MediaListItem, TrackingEntry
from .serializers import catalog_backdrop_url, catalog_preview
from .smart_lists import SmartListRuleError, owner_language, public_rules, smart_list_media_ids, validate_rules
from .tracking_contract import classification_payload, stored_item_summary

MAX_LIST_ITEMS = 500
MAX_COVER_BYTES = 15_728_640
LIST_COVER_ACTIONS = {"keep", "remove", "replace", "focus"}


def list_media_ids(media_list: MediaList) -> list[int]:
    if media_list.kind == MediaList.Kind.SMART:
        return smart_list_media_ids(media_list.user_id, media_list.rules, owner_language(media_list.user_id))
    return list(media_list.items.order_by("position", "id").values_list("media_id", flat=True))


def list_item_payloads(user_id: int, media_ids: list[int]) -> list[dict]:
    entry_by_media: dict[int, TrackingEntry] = {}
    for entry in (
        TrackingEntry.objects.filter(
            user_id=user_id,
            media_id__in=media_ids,
            season_number__isnull=True,
        )
        .select_related("media")
        .defer("notes", "media__metadata")
        .order_by("media_id", "-playthrough", "-id")
    ):
        entry_by_media.setdefault(entry.media_id, entry)
    # Library media come with their entries and skip the metadata JSON. Catalog-only items show a card
    # preview read from it, and their catalog screen fetches the details.
    media_by_id = {media_id: entry.media for media_id, entry in entry_by_media.items()}
    media_by_id.update(MediaItem.objects.in_bulk(set(media_ids) - set(entry_by_media)))
    media_items = [media_by_id[media_id] for media_id in media_ids if media_id in media_by_id]

    artworks = user_artwork_map(user_id, entry_by_media)
    payloads = []
    for media in media_items:
        entry = entry_by_media.get(media.id)
        if entry is not None:
            poster_url = resolved_artwork(entry, media_summary(media), artworks.get(media.id))[0]
            facts = {"backdrop_url": "", "total": entry.total, "preview": None}
        else:
            stored = media.metadata if isinstance(media.metadata, dict) else {}
            metadata = normalized_metadata(media.primary_provider, media.media_type, stored)
            poster_url = media_image_url(media.id, "poster", media.poster_url)
            facts = {
                "backdrop_url": catalog_backdrop_url(metadata["catalog"]),
                "total": canonical_total(media.media_type, metadata),
                "preview": catalog_preview(metadata["catalog"]),
            }
        summary = stored_item_summary(media, poster_url)
        payloads.append({
            **summary,
            "id": media.id,
            "slug": media.slug,
            "classification": classification_payload(media, entry.library_category if entry else ""),
            "images": {**summary["images"], "backdrop": {"url": facts["backdrop_url"]}},
            "total": facts["total"],
            "preview": facts["preview"],
            "progress_unit": PROGRESS_UNITS.get(media.media_type, "item"),
        })
    return payloads


def list_payload(media_list: MediaList) -> dict:
    items = list_item_payloads(media_list.user_id, list_media_ids(media_list))
    custom_cover_url = list_cover_image_url(media_list.id, media_list.cover_revision)
    return {
        "id": media_list.id,
        "title": media_list.title,
        "description": media_list.description,
        "cover_url": custom_cover_url or (items[0]["images"]["poster"]["url"] if items else ""),
        "cover_focus_x": media_list.cover_focus_x,
        "cover_focus_y": media_list.cover_focus_y,
        "has_custom_cover": bool(custom_cover_url),
        "kind": media_list.kind,
        "rules": public_rules(media_list.rules) if media_list.kind == MediaList.Kind.SMART else None,
        "share_path": f"/shared/lists/{media_list.share_token}" if media_list.share_token else "",
        "item_count": len(items),
        "items": items,
        "created_at": media_list.created_at,
        "updated_at": media_list.updated_at,
    }


def list_summary_payloads(user) -> list[dict]:
    first_media = (
        MediaListItem.objects.filter(media_list_id=OuterRef("pk"))
        .order_by("position", "id")
        .values("media_id")[:1]
    )
    media_lists = list(
        MediaList.objects.filter(user=user).annotate(
            annotated_item_count=Count("items"),
            cover_media_id=Subquery(first_media),
        )
    )
    smart_lists = [media_list for media_list in media_lists if media_list.kind == MediaList.Kind.SMART]
    language = owner_language(user) if smart_lists else ""
    for media_list in smart_lists:
        # One query gives both the capped count and the first item for the automatic cover.
        media_ids = smart_list_media_ids(user, media_list.rules, language)
        media_list.annotated_item_count = len(media_ids)
        media_list.cover_media_id = media_ids[0] if media_ids else None
    cover_media_ids = {media_list.cover_media_id for media_list in media_lists if media_list.cover_media_id}
    cover_media = {
        media.id: media
        for media in MediaItem.objects.filter(id__in=cover_media_ids).defer("metadata")
    }
    entry_by_media: dict[int, TrackingEntry] = {}
    for entry in (
        TrackingEntry.objects.filter(
            user=user,
            media_id__in=cover_media_ids,
            season_number__isnull=True,
        )
        .select_related("media")
        .defer("notes", "media__metadata")
        .order_by("media_id", "-playthrough", "-id")
    ):
        entry_by_media.setdefault(entry.media_id, entry)
    artworks = user_artwork_map(user.id, entry_by_media)

    payloads = []
    for media_list in media_lists:
        custom_cover_url = list_cover_image_url(media_list.id, media_list.cover_revision)
        automatic_cover_url = ""
        media = cover_media.get(media_list.cover_media_id)
        if media is not None:
            entry = entry_by_media.get(media.id)
            automatic_cover_url = (
                resolved_artwork(entry, media_summary(media), artworks.get(media.id))[0]
                if entry is not None
                else media_image_url(media.id, "poster", media.poster_url)
            )
        payloads.append(
            {
                "id": media_list.id,
                "title": media_list.title,
                "description": media_list.description,
                "cover_url": custom_cover_url or automatic_cover_url,
                "cover_focus_x": media_list.cover_focus_x,
                "cover_focus_y": media_list.cover_focus_y,
                "has_custom_cover": bool(custom_cover_url),
                "item_count": media_list.annotated_item_count,
                "kind": media_list.kind,
            }
        )
    return payloads


def validated_list_metadata(title: str, description: str) -> tuple[str, str]:
    title = title.strip()
    description = description.strip()
    if not title:
        raise ApiError(400, "list_title_required")
    if len(title) > 160:
        raise ApiError(400, "invalid_request")
    if len(description) > 10_000:
        raise ApiError(400, "invalid_request")
    return title, description


def validated_list_rules(rules: dict) -> dict:
    try:
        return validate_rules(rules)
    except SmartListRuleError as exc:
        raise ApiError(400, "invalid_request") from exc


def list_cover_content(file) -> bytes:
    if file.size and file.size > MAX_COVER_BYTES:
        raise ApiError(400, "image_too_large", max_mb=15)
    try:
        content = file.read(MAX_COVER_BYTES + 1)
    except OSError as exc:
        raise ApiError(400, "image_unreadable") from exc
    if len(content) > MAX_COVER_BYTES:
        raise ApiError(400, "image_too_large", max_mb=15)
    return content


def require_manual_list(media_list: MediaList) -> None:
    if media_list.kind == MediaList.Kind.SMART:
        raise ApiError(400, "invalid_request")


def touch_list(media_list: MediaList) -> None:
    media_list.updated_at = timezone.now()
    media_list.save(update_fields=["updated_at"])


def add_media_to_list(media_list: MediaList, media: MediaItem) -> None:
    require_manual_list(media_list)
    if media_list.items.filter(media=media).exists():
        return
    if media_list.items.count() >= MAX_LIST_ITEMS:
        raise ApiError(400, "list_items_full", max_count=MAX_LIST_ITEMS)
    # Taking a title out leaves a gap in the positions, so the next one goes after the last rather than at the count.
    last_position = media_list.items.aggregate(last=Max("position"))["last"]
    MediaListItem.objects.create(media_list=media_list, media=media, position=0 if last_position is None else last_position + 1)
    touch_list(media_list)


def list_items_of_work(user, media_id: int | None, provider_key: str, provider_id: str, media_type: str):
    """The user's list rows holding one work, named by its library ID or, for a search result, its provider
    identity; None when neither is given."""
    items = MediaListItem.objects.filter(media_list__user=user)
    if media_id is not None and media_id > 0:
        return items.filter(media_id=media_id)
    if provider_key and provider_id and media_type:
        return items.filter(
            media__primary_provider=provider_key,
            media__primary_provider_id=provider_id,
            media__media_type=media_type,
        )
    return None


def fresh_list_payload(user, list_id: int) -> dict:
    return list_payload(get_object_or_404(MediaList, user=user, id=list_id))
