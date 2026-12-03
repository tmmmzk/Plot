from django.db import transaction
from django.http import Http404

from apps.core.api_errors import ApiError
from apps.core.csrf import require_csrf
from apps.media.contract import catalog_auth
from apps.media.api_schemas import ItemChangeOut
from apps.media.artwork_service import ensure_entry_artwork_point_color
from apps.media.image_sources import ImageSourceError
from apps.media.image_errors import custom_image_error
from apps.media.image_focus import validate_focus_coordinate
from apps.media.image_storage import prune_custom_artwork, store_custom_artworks
from apps.media.models import UserMediaArtwork
from apps.media.serializers import item_change_payload

from . import router
from .items import lock_item_entry

MAX_ARTWORK_BYTES = 15_728_640
ARTWORK_ACTIONS = {"poster": {"keep", "remove", "replace"}, "backdrop": {"keep", "remove", "replace", "focus"}}


def _artwork_content(file) -> bytes:
    if file.size and file.size > MAX_ARTWORK_BYTES:
        raise ApiError(400, "image_too_large", max_mb=15)
    try:
        content = file.read(MAX_ARTWORK_BYTES + 1)
    except OSError as exc:
        raise ApiError(400, "image_unreadable") from exc
    if len(content) > MAX_ARTWORK_BYTES:
        raise ApiError(400, "image_too_large", max_mb=15)
    return content


@router.post("/items/{media_id}/artwork", response=ItemChangeOut, auth=catalog_auth)
@transaction.atomic
def save_item_artwork(request, media_id: int):
    """Saves the work's poster and backdrop together or not at all. `poster` keeps, removes or replaces (with
    `poster_file`) the poster; `backdrop` does the same with `backdrop_file`, or moves it (`focus_x`/`focus_y`)."""
    require_csrf(request)
    actions = {kind: request.POST.get(kind, "keep") for kind in ARTWORK_ACTIONS}
    files = {kind: request.FILES.get(f"{kind}_file") for kind in ARTWORK_ACTIONS}
    if any(
        actions[kind] not in allowed or (actions[kind] == "replace") != (files[kind] is not None)
        for kind, allowed in ARTWORK_ACTIONS.items()
    ):
        raise ApiError(400, "invalid_request")
    focus = None
    if actions["backdrop"] in {"replace", "focus"}:
        focus = (
            validate_focus_coordinate(request.POST.get("focus_x"), "가로"),
            validate_focus_coordinate(request.POST.get("focus_y"), "세로"),
        )
    contents = {kind: _artwork_content(file) for kind, file in files.items() if file is not None}
    entry = lock_item_entry(request.user, media_id)
    artwork = UserMediaArtwork.objects.select_for_update().filter(user=request.user, media=entry.media).first()
    if actions["backdrop"] == "focus" and (artwork is None or not artwork.backdrop_revision):
        raise Http404
    try:
        stored = store_custom_artworks(request.user.id, entry.media_id, contents)
    except ImageSourceError as exc:
        raise custom_image_error(exc) from exc
    if artwork is None and stored:
        artwork = UserMediaArtwork(user=request.user, media=entry.media)

    if artwork is not None:
        for kind, action in actions.items():
            if action in {"replace", "remove"}:
                revision, point_color = stored.get(kind, ("", ""))
                setattr(artwork, f"{kind}_revision", revision)
                setattr(artwork, f"{kind}_point_color", point_color)
        if actions["backdrop"] == "remove":
            focus = (0.5, 0.5)
        if focus is not None:
            artwork.backdrop_focus_x, artwork.backdrop_focus_y = focus
        if artwork.poster_revision or artwork.backdrop_revision:
            artwork.save()
        else:
            if artwork.pk is not None:
                artwork.delete()
            artwork = None

    for kind, action in actions.items():
        if action in {"replace", "remove"}:
            keep_revision = stored[kind][0] if kind in stored else ""
            transaction.on_commit(
                lambda kind=kind, keep_revision=keep_revision: prune_custom_artwork(
                    request.user.id, entry.media_id, kind, keep_revision=keep_revision,
                )
            )
    artwork = ensure_entry_artwork_point_color(entry, artwork)
    return item_change_payload(entry, artwork)
