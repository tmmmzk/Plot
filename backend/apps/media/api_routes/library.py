from .. import api as media_api
from ..api import (
    ALLOWED_MEDIA_TYPES,
    AddLibraryItemIn,
    Any,
    Http404,
    HttpError,
    LibraryItemOut,
    LibraryStructuresOut,
    LibrarySummaryOut,
    MediaExternalId,
    MediaItem,
    MediaStructureOut,
    MediaStructureSnapshot,
    ProviderSearchError,
    TrackingEntry,
    canonical_total,
    create_initial_tv_season,
    create_tracking_entry,
    django_auth,
    empty_structure,
    entry_payload,
    get_object_or_404,
    get_or_refresh_structure,
    httpx,
    library_summary_payload,
    metadata_from_media,
    normalize_metadata,
    normalize_progress,
    promote_media_images,
    public_image_payload,
    record_change_events,
    refresh_structure_snapshot,
    structure_payload,
    summary_metadata_from_media,
    sync_entry_total,
    tracking_snapshot,
    transaction,
    update_media_from_detail,
    user_artwork_map,
    validate_add_payload,
)
from . import router


@router.get("/library", response=list[LibrarySummaryOut], auth=django_auth)
def library(request):
    entries = list(
        TrackingEntry.objects.filter(user=request.user)
        .select_related("media")
        .order_by("media__title", "playthrough", "id")
    )
    artworks = user_artwork_map(request.user.id, (entry.media_id for entry in entries))
    metadata_by_media: dict[int, dict[str, Any]] = {}
    payloads = []
    for entry in entries:
        if entry.media_id not in metadata_by_media:
            metadata_by_media[entry.media_id] = summary_metadata_from_media(entry.media)
        source_metadata = metadata_by_media[entry.media_id]
        payloads.append(library_summary_payload(entry, source_metadata, artworks.get(entry.media_id)))
    return payloads


@router.get("/library/structures", response=LibraryStructuresOut, auth=django_auth)
def library_structures(request, entry_ids: str):
    try:
        requested_ids = list(dict.fromkeys(int(value) for value in entry_ids.split(",") if value.strip()))
    except ValueError as exc:
        raise HttpError(400, "Invalid library entry IDs") from exc
    if not requested_ids or len(requested_ids) > 100 or any(entry_id < 1 for entry_id in requested_ids):
        raise HttpError(400, "Between 1 and 100 library entry IDs are required")

    entries = {
        entry.id: entry
        for entry in TrackingEntry.objects.filter(id__in=requested_ids, user=request.user).select_related("media")
    }
    snapshots_by_media_id = {
        snapshot.media_id: snapshot.payload
        for snapshot in MediaStructureSnapshot.objects.filter(
            media_id__in={entry.media_id for entry in entries.values()},
            group_key="",
        )
    }
    results = []
    for entry_id in requested_ids:
        entry = entries.get(entry_id)
        if entry is None:
            results.append({"entry_id": entry_id, "error": "작품을 찾지 못했습니다"})
            continue
        structure = snapshots_by_media_id.get(entry.media_id)
        if not isinstance(structure, dict):
            structure = empty_structure(entry.media.primary_provider)
        summary = {**structure, "items": [], "related": []}
        results.append({"entry_id": entry_id, "structure": public_image_payload(summary)})
    return {"results": results}


@router.get("/library/by-slug/{media_type}/{slug}", response=LibraryItemOut, auth=django_auth)
def library_detail_by_slug(request, media_type: str, slug: str):
    if media_type not in ALLOWED_MEDIA_TYPES:
        raise HttpError(404, "Library item not found")
    entry = (
        TrackingEntry.objects.select_related("media")
        .filter(
            media__media_type=media_type,
            media__slug=slug[:280],
            user=request.user,
            season_number__isnull=True,
        )
        .order_by("-playthrough", "-id")
        .first()
    )
    if entry is None:
        raise Http404("Library item not found")
    media_api.enrich_media_for_detail(entry.media)
    sync_entry_total(entry)
    return entry_payload(entry)


@router.get("/library/{entry_id}", response=LibraryItemOut, auth=django_auth)
def library_detail(request, entry_id: int):
    entry = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=request.user,
    )
    media_api.enrich_media_for_detail(entry.media)
    sync_entry_total(entry)
    return entry_payload(entry)


@router.get("/library/{entry_id}/structure", response=MediaStructureOut, auth=django_auth)
def library_structure(request, entry_id: int, group: str = ""):
    entry = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=request.user,
    )
    try:
        return structure_payload(entry, group)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품의 시리즈 정보를 불러오지 못했습니다") from exc


@router.post("/library/{entry_id}/refresh", response=LibraryItemOut, auth=django_auth)
@transaction.atomic
def refresh_library_item(request, entry_id: int):
    entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=request.user,
    )
    media = entry.media
    previous_total = canonical_total(media.media_type, metadata_from_media(media))
    try:
        detail = media_api.fetch_provider_detail(
            media.primary_provider,
            media.primary_provider_id,
            media.media_type,
            force=True,
        )
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품 정보를 새로 받아오지 못했습니다") from exc
    if not detail:
        raise HttpError(400, "이 제공자는 작품 정보 새로 고침을 지원하지 않습니다")
    update_media_from_detail(media, detail)
    try:
        refresh_structure_snapshot(media, clear_group_snapshots=True)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품 구조 정보를 새로 받아오지 못했습니다") from exc
    next_total = canonical_total(media.media_type, metadata_from_media(media))
    if next_total is not None:
        user_entries = TrackingEntry.objects.select_for_update().filter(
            user=request.user,
            media=media,
            season_number__isnull=True,
        )
        for user_entry in user_entries:
            if user_entry.total is not None and user_entry.total != previous_total:
                continue
            before = tracking_snapshot(user_entry)
            user_entry.total = next_total
            user_entry.progress = (
                next_total
                if user_entry.status == TrackingEntry.Status.COMPLETED
                else normalize_progress(user_entry.progress, next_total)
            )
            user_entry.save(update_fields=["total", "progress", "updated_at"])
            record_change_events(user_entry, before, source="metadata_refresh")
        entry.refresh_from_db()
    sync_entry_total(entry)
    return entry_payload(entry)


@router.post("/library", response=LibraryItemOut, auth=django_auth)
@transaction.atomic
def add_to_library(request, payload: AddLibraryItemIn):
    _, values = validate_add_payload(payload)
    raw = payload.raw or {}
    normalized = normalize_metadata(payload.provider_key, payload.media_type, raw)
    media, created = MediaItem.objects.get_or_create(
        primary_provider=payload.provider_key,
        primary_provider_id=values["provider_id"],
        media_type=payload.media_type,
        defaults={
            "title": values["title"],
            "original_title": values["subtitle"],
            "release_year": payload.year,
            "poster_url": values["poster_url"],
            "metadata": {
                "external_url": values["external_url"],
                "raw": raw,
                "normalized": normalized,
            },
        },
    )
    existing_metadata = media.metadata or {}
    existing_raw = existing_metadata.get("raw") if isinstance(existing_metadata.get("raw"), dict) else {}
    existing_normalized = (
        existing_metadata.get("normalized") if isinstance(existing_metadata.get("normalized"), dict) else {}
    )
    effective_raw = raw if created or not existing_raw else existing_raw
    normalized = normalize_metadata(payload.provider_key, payload.media_type, effective_raw, existing_normalized)
    next_metadata = {
        **existing_metadata,
        "external_url": existing_metadata.get("external_url") or values["external_url"],
        "raw": effective_raw,
        "normalized": normalized,
    }
    update_fields: list[str] = []
    if media.metadata != next_metadata:
        media.metadata = next_metadata
        update_fields.append("metadata")
    if not media.title:
        media.title = values["title"]
        update_fields.append("title")
    if not media.original_title and values["subtitle"]:
        media.original_title = values["subtitle"]
        update_fields.append("original_title")
    if media.release_year is None and payload.year is not None:
        media.release_year = payload.year
        update_fields.append("release_year")
    if not media.poster_url and values["poster_url"]:
        media.poster_url = values["poster_url"]
        update_fields.append("poster_url")
    if update_fields:
        media.save(update_fields=[*update_fields, "updated_at"])
    MediaExternalId.objects.get_or_create(
        media=media,
        provider=payload.provider_key,
        provider_id=values["provider_id"],
        media_type=payload.media_type,
    )
    initial_tv_groups: list[dict[str, Any]] | None = None
    if media.media_type == MediaItem.MediaType.TV:
        try:
            structure = get_or_refresh_structure(media)
            initial_tv_groups = [item for item in structure.get("groups", []) if isinstance(item, dict)]
        except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError):
            initial_tv_groups = []
    entry = create_tracking_entry(request.user, media, payload)
    sync_entry_total(entry)
    create_initial_tv_season(entry, payload, initial_tv_groups)
    poster_source = media.poster_url
    backdrop_source = str(metadata_from_media(media).get("backdrop_url") or "")
    transaction.on_commit(
        lambda media_id=media.id, poster=poster_source, backdrop=backdrop_source: promote_media_images(
            media_id,
            poster,
            backdrop,
        )
    )
    return entry_payload(entry)
