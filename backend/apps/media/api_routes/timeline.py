from __future__ import annotations

from typing import Any

from ..api import (
    AUTOMATED_ACTIVITY_SOURCES,
    EpisodeWatch,
    MediaStructureSnapshot,
    TimelineOut,
    TrackingEntry,
    TrackingEvent,
    django_auth,
    library_summary_payload,
    timezone,
    user_artwork_map,
)
from . import router


TV_EPISODE_SOURCES = {
    "episode_watch",
    "episode_watch_update",
    "episode_watch_delete",
    "progress_adjustment",
    "progress_patch",
}


def _episode_metadata(
    snapshots: dict[tuple[int, str], dict[str, Any]],
    *,
    media_id: int,
    season_number: int,
    provider_episode_id: str,
    episode_number: int,
) -> dict[str, Any]:
    season_key = str(season_number)
    payloads = [snapshots.get((media_id, season_key), {})]
    base_payload = snapshots.get((media_id, ""), {})
    if isinstance(base_payload, dict) and str(base_payload.get("selected_group") or "") == season_key:
        payloads.append(base_payload)

    for payload in payloads:
        items = payload.get("items") if isinstance(payload, dict) else []
        if not isinstance(items, list):
            continue
        for item in items:
            if not isinstance(item, dict):
                continue
            if provider_episode_id and str(item.get("id") or "") == provider_episode_id:
                return item
    for payload in payloads:
        items = payload.get("items") if isinstance(payload, dict) else []
        if not isinstance(items, list):
            continue
        for item in items:
            if not isinstance(item, dict):
                continue
            try:
                if int(item.get("number")) == episode_number:
                    return item
            except (TypeError, ValueError):
                continue
    return {}


def _optional_int(value: Any) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _number(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _is_visible_tracking_event(event: TrackingEvent, summary: dict[str, Any]) -> bool:
    source = str(event.payload.get("source") or "")
    if source in AUTOMATED_ACTIVITY_SOURCES or source.startswith("season_"):
        return False
    if summary["media_type"] != "tv" or summary["season_number"] is None:
        return True
    if source in TV_EPISODE_SOURCES:
        if event.kind != "progress_changed":
            return False
        previous = _number(event.payload.get("from"))
        current = _number(event.payload.get("to"))
        return previous is not None and current is not None and current < previous
    if event.kind == "progress_changed":
        previous = _number(event.payload.get("from"))
        current = _number(event.payload.get("to"))
        return previous is not None and current is not None and current < previous
    return True


@router.get("/timeline", response=TimelineOut, auth=django_auth)
def timeline(request):
    entries = list(
        TrackingEntry.objects.filter(user=request.user)
        .select_related("media", "parent_entry")
        .order_by("id")
    )
    if not entries:
        return {"records": []}

    media_ids = {entry.media_id for entry in entries}
    artworks = user_artwork_map(request.user.id, media_ids)
    summaries = {
        entry.id: library_summary_payload(entry, artwork=artworks.get(entry.media_id))
        for entry in entries
    }

    watches = list(
        EpisodeWatch.objects.filter(
            entry__user=request.user,
            watched_at__isnull=False,
            watched_at_unknown=False,
        )
        .select_related("entry__media")
        .order_by("-watched_at", "-id")
    )
    season_keys = {
        (watch.entry.media_id, str(watch.entry.season_number))
        for watch in watches
        if watch.entry.season_number is not None
    }
    snapshots = {
        (snapshot.media_id, snapshot.group_key): snapshot.payload
        for snapshot in MediaStructureSnapshot.objects.filter(
            media_id__in={media_id for media_id, _ in season_keys},
            group_key__in={"", *(group_key for _, group_key in season_keys)},
        )
        if isinstance(snapshot.payload, dict)
    }

    records: list[dict[str, Any]] = []
    entries_with_dated_watches: set[int] = set()
    for watch in watches:
        entry = watch.entry
        if entry.season_number is None or watch.watched_at is None:
            continue
        entries_with_dated_watches.add(entry.id)
        summary = summaries[entry.id]
        metadata = _episode_metadata(
            snapshots,
            media_id=entry.media_id,
            season_number=entry.season_number,
            provider_episode_id=watch.provider_episode_id,
            episode_number=watch.episode_number,
        )
        local_watched_at = timezone.localtime(watch.watched_at)
        records.append({
            "id": f"episode-{watch.id}",
            "kind": "episode",
            "entry_id": entry.id,
            "media_id": entry.media_id,
            "title": summary["title"],
            "media_type": summary["media_type"],
            "library_category": summary["library_category"],
            "poster_url": summary["season_poster_url"] or summary["poster_url"],
            "playthrough": entry.playthrough,
            "season_number": entry.season_number,
            "episode_number": watch.episode_number,
            "episode_title": str(metadata.get("title") or ""),
            "duration_minutes": _optional_int(metadata.get("duration_minutes")) or summary["duration_minutes"],
            "progress_unit": summary["progress_unit"],
            "payload": {},
            "occurred_on": local_watched_at.date(),
            "occurred_at": watch.watched_at,
            "precision": "datetime",
            "score": summary["score"],
        })

    visible_event_entry_ids: set[int] = set()
    events = (
        TrackingEvent.objects.filter(entry__user=request.user)
        .select_related("entry__media")
        .order_by("-occurred_at", "-id")
    )
    for event in events:
        summary = summaries[event.entry_id]
        if not _is_visible_tracking_event(event, summary):
            continue
        visible_event_entry_ids.add(event.entry_id)
        local_occurred_at = timezone.localtime(event.occurred_at)
        episode_number = None
        if event.kind == "progress_changed" and summary["progress_unit"] == "episode":
            episode_number = _optional_int(event.payload.get("to"))
        records.append({
            "id": f"activity-{event.id}",
            "kind": event.kind,
            "entry_id": event.entry_id,
            "media_id": event.entry.media_id,
            "title": summary["title"],
            "media_type": summary["media_type"],
            "library_category": summary["library_category"],
            "poster_url": summary["season_poster_url"] or summary["poster_url"],
            "playthrough": event.entry.playthrough,
            "season_number": event.entry.season_number,
            "episode_number": episode_number,
            "episode_title": "",
            "duration_minutes": None,
            "progress_unit": summary["progress_unit"],
            "payload": event.payload,
            "occurred_on": local_occurred_at.date(),
            "occurred_at": event.occurred_at,
            "precision": "datetime",
            "score": summary["score"],
        })

    parent_ids_with_seasons = {
        entry.parent_entry_id for entry in entries if entry.parent_entry_id is not None
    }
    for entry in entries:
        if entry.status != TrackingEntry.Status.COMPLETED or entry.finished_on is None or entry.finished_on_unknown:
            continue
        if entry.id in parent_ids_with_seasons:
            continue
        if entry.id in entries_with_dated_watches:
            continue
        if entry.id in visible_event_entry_ids:
            continue
        summary = summaries[entry.id]
        records.append({
            "id": f"completion-{entry.id}",
            "kind": "completed",
            "entry_id": entry.id,
            "media_id": entry.media_id,
            "title": summary["title"],
            "media_type": summary["media_type"],
            "library_category": summary["library_category"],
            "poster_url": summary["season_poster_url"] or summary["poster_url"],
            "playthrough": entry.playthrough,
            "season_number": entry.season_number,
            "episode_number": None,
            "episode_title": "",
            "duration_minutes": summary["duration_minutes"],
            "progress_unit": summary["progress_unit"],
            "payload": {},
            "occurred_on": entry.finished_on,
            "occurred_at": None,
            "precision": "date",
            "score": summary["score"],
        })

    records.sort(
        key=lambda record: (
            record["occurred_on"].toordinal(),
            record["occurred_at"].timestamp() if record["occurred_at"] else 0,
            record["id"],
        ),
        reverse=True,
    )
    return {"records": records}
