from __future__ import annotations

from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

import httpx
from django.utils import timezone

from apps.providers.adapters.igdb import fetch_igdb_token
from apps.providers.http_client import client
from apps.providers.models import ProviderConfig
from apps.providers.types import ProviderSearchError
from ..models import MediaItem, ReleaseEvent
from ..release_dates import _date_only_datetime
from ..release_store import persist_release_definitions
from ..release_types import IGDB_SOURCE, ReleaseDefinition, ReleaseScheduleError, ReleaseSyncResult

IGDB_RELEASE_PAGE_SIZE = 500
IGDB_MAX_RELEASE_PAGES = 10

def sync_igdb_release_events(media: list[MediaItem]) -> ReleaseSyncResult:
    items_by_provider_id = {
        int(item.primary_provider_id): item
        for item in media
        if item.primary_provider == IGDB_SOURCE
        and item.media_type == MediaItem.MediaType.GAME
        and item.primary_provider_id.isdigit()
    }
    refreshed_at = timezone.now()
    if not items_by_provider_id:
        return ReleaseSyncResult(0, 0, 0, refreshed_at)

    provider = ProviderConfig.objects.filter(provider_key=IGDB_SOURCE, enabled=True).first()
    if provider is None:
        raise ReleaseScheduleError("IGDB 제공자가 비활성화되어 있습니다", blocked_sources={IGDB_SOURCE})
    credentials = provider.get_credentials()
    client_id = credentials.get("client_id")
    access_token = credentials.get("access_token")
    if not client_id:
        raise ReleaseScheduleError("IGDB Client ID가 필요합니다", blocked_sources={IGDB_SOURCE})
    if not access_token:
        client_secret = credentials.get("client_secret")
        if not client_secret:
            raise ReleaseScheduleError("IGDB 인증 정보가 필요합니다", blocked_sources={IGDB_SOURCE})
        try:
            access_token = fetch_igdb_token(provider, client_id, client_secret)
        except (ProviderSearchError, httpx.HTTPError) as exc:
            raise ReleaseScheduleError("IGDB 인증에 실패했습니다", blocked_sources={IGDB_SOURCE}) from exc

    headers = {
        "Client-ID": client_id,
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/json",
    }
    provider_ids = ",".join(str(value) for value in sorted(items_by_provider_id))
    # Fetch complete UTC dates; saved date-only events use the server's timezone.
    cutoff_date = (refreshed_at - timedelta(days=370)).date()
    cutoff = int(datetime.combine(cutoff_date, time.min, UTC).timestamp())
    try:
        with client(provider) as http:
            rows = []
            for page_number in range(IGDB_MAX_RELEASE_PAGES):
                body = (
                    "fields id,game,date,d,m,y,human,date_format,platform.name,release_region.region,status.name; "
                    f"where game = ({provider_ids}) & date >= {cutoff}; "
                    f"sort date asc; limit {IGDB_RELEASE_PAGE_SIZE}; offset {page_number * IGDB_RELEASE_PAGE_SIZE};"
                )
                response = http.post("https://api.igdb.com/v4/release_dates", content=body, headers=headers)
                if response.status_code in {401, 403}:
                    raise ReleaseScheduleError("IGDB 인증 정보가 올바르지 않습니다", blocked_sources={IGDB_SOURCE})
                response.raise_for_status()
                page = response.json()
                if not isinstance(page, list):
                    raise ValueError("Invalid IGDB release date response")
                rows.extend(page)
                if len(page) < IGDB_RELEASE_PAGE_SIZE:
                    break
            else:
                # The query has no upper date bound, so a partial list must not remove or refresh anything.
                raise ReleaseScheduleError("IGDB 출시 일정이 너무 많아 모두 불러오지 못했습니다")
    except (httpx.HTTPError, ValueError, TypeError) as exc:
        raise ReleaseScheduleError("IGDB 출시 일정을 불러오지 못했습니다") from exc

    grouped: dict[tuple[int, date], list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        if not isinstance(row, dict) or not _is_exact_igdb_date(row):
            continue
        game_id = _reference_id(row.get("game"))
        timestamp = _positive_int(row.get("date"))
        status = row.get("status") if isinstance(row.get("status"), dict) else {}
        if str(status.get("name") or "").casefold() in {"cancelled", "canceled"}:
            continue
        if game_id not in items_by_provider_id or timestamp is None:
            continue
        release_date = datetime.fromtimestamp(timestamp, tz=UTC).date()
        grouped[(game_id, release_date)].append(row)

    event_count = 0
    removed_event_count = 0
    for provider_id, item in items_by_provider_id.items():
        definitions: list[ReleaseDefinition] = []
        for (game_id, release_date), release_rows in grouped.items():
            if game_id != provider_id:
                continue
            platforms = sorted(
                {
                    str((row.get("platform") or {}).get("name") or "").strip()
                    for row in release_rows
                    if isinstance(row.get("platform"), dict)
                    and str((row.get("platform") or {}).get("name") or "").strip()
                }
            )
            label = "출시"
            if platforms:
                visible = ", ".join(platforms[:3])
                label = f"출시 · {visible}{' 외' if len(platforms) > 3 else ''}"
            definitions.append({
                "source_event_id": f"game:{provider_id}:{release_date.isoformat()}",
                "kind": ReleaseEvent.Kind.RELEASE,
                "season_number": None,
                "episode_number": None,
                "label": label[:160],
                "precision": ReleaseEvent.Precision.DATE,
                "airs_at": _date_only_datetime(release_date),
            })
        saved, removed = persist_release_definitions(
            item, IGDB_SOURCE, definitions, refreshed_at,
            reconcile_since=_date_only_datetime(cutoff_date),
        )
        event_count += saved
        removed_event_count += removed

    return ReleaseSyncResult(len(items_by_provider_id), event_count, removed_event_count, refreshed_at)


def _positive_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


def _reference_id(value: Any) -> int | None:
    return _positive_int(value.get("id")) if isinstance(value, dict) else _positive_int(value)


def _is_exact_igdb_date(value: dict[str, Any]) -> bool:
    if _positive_int(value.get("d")) is not None:
        return True
    try:
        return int(value.get("date_format")) == 0
    except (TypeError, ValueError):
        return False
