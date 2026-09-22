from __future__ import annotations

from collections import defaultdict
from datetime import timedelta

import httpx
from django.utils import timezone

from apps.providers.adapters.igdb import fetch_igdb_token
from apps.providers.http_client import client
from apps.providers.models import ProviderConfig
from apps.providers.types import ProviderSearchError
from ..models import MediaItem
from ..release_schedule.normalizers import igdb_snapshot, positive_int
from ..release_store import persist_release_snapshot
from ..release_types import IGDB_SOURCE, ReleaseScheduleError, ReleaseSyncResult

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
        raise ReleaseScheduleError("IGDB 제공자가 비활성화되어 있습니다")
    credentials = provider.get_credentials()
    client_id = credentials.get("client_id")
    access_token = credentials.get("access_token")
    if not client_id:
        raise ReleaseScheduleError("IGDB Client ID가 필요합니다")
    if not access_token:
        client_secret = credentials.get("client_secret")
        if not client_secret:
            raise ReleaseScheduleError("IGDB 인증 정보가 필요합니다")
        try:
            access_token = fetch_igdb_token(provider, client_id, client_secret)
        except (ProviderSearchError, httpx.HTTPError) as exc:
            raise ReleaseScheduleError("IGDB 인증에 실패했습니다") from exc

    headers = {
        "Client-ID": client_id,
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/json",
    }
    provider_ids = ",".join(str(value) for value in sorted(items_by_provider_id))
    cutoff = int((refreshed_at - timedelta(days=370)).timestamp())
    body = (
        "fields id,game,date,d,m,y,human,date_format,platform.name,release_region.region,status.name; "
        f"where game = ({provider_ids}) & date >= {cutoff}; "
        "sort date asc; limit 500;"
    )
    try:
        with client(provider) as http:
            response = http.post("https://api.igdb.com/v4/release_dates", content=body, headers=headers)
            response.raise_for_status()
            rows = response.json()
            if not isinstance(rows, list):
                raise ValueError("Invalid IGDB release date response")
    except (httpx.HTTPError, ValueError, TypeError) as exc:
        raise ReleaseScheduleError("IGDB 출시 일정을 불러오지 못했습니다") from exc

    rows_by_game: dict[int, list[dict]] = defaultdict(list)
    for row in rows:
        if not isinstance(row, dict):
            continue
        game_id = _reference_id(row.get("game"))
        if game_id in items_by_provider_id:
            rows_by_game[game_id].append(row)

    event_count = 0
    removed_event_count = 0
    for provider_id, item in items_by_provider_id.items():
        snapshot = igdb_snapshot(item, {"release_dates": rows_by_game[provider_id]}, refreshed_at)
        saved, removed = persist_release_snapshot(item, snapshot)
        event_count += saved
        removed_event_count += removed

    return ReleaseSyncResult(len(items_by_provider_id), event_count, removed_event_count, refreshed_at)


def _reference_id(value) -> int | None:
    return positive_int(value.get("id")) if isinstance(value, dict) else positive_int(value)
