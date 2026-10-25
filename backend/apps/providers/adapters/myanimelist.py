"""MyAnimeList's official API, read with the instance's client ID and no user sign-in."""

from __future__ import annotations

from typing import Any

from apps.providers.types import ProviderSearchError

from .. import http_client
from ..models import ProviderConfig

MAL_API_URL = "https://api.myanimelist.net/v2"
# MAL's path for each kind of work Plot reads from it.
MAL_TYPES = {"anime": "anime", "manga": "manga"}
# MAL tells its users' statuses only for anime; a manga's answer leaves them out.
RATING_FIELDS = "mean,rank,popularity,num_list_users,num_scoring_users,statistics"


def _client_id(provider: ProviderConfig) -> str:
    client_id = str(provider.get_credentials().get("client_id") or "").strip()
    if not client_id:
        raise ProviderSearchError("MyAnimeList client ID is required")
    return client_id


def mal_payload(response: Any) -> dict[str, Any]:
    # MAL answers errors with a status and {"error": ..., "message": ...}; the status says enough.
    response.raise_for_status()
    # A broken answer fails rather than reading as a work MAL does not know.
    payload = response.json()
    if not isinstance(payload, dict):
        raise ValueError("MyAnimeList answered something other than an object")
    return payload


def fetch_myanimelist_rating(provider: ProviderConfig, provider_id: str, media_type: str) -> dict[str, Any]:
    """The work's score as MAL's users gave it: its mean, how many scored it, and its rankings."""
    mal_type = MAL_TYPES.get(media_type)
    if not mal_type or not provider_id.isdigit():
        return {}
    with http_client.client(provider) as http:
        response = http.get(
            f"{MAL_API_URL}/{mal_type}/{provider_id}",
            params={"fields": RATING_FIELDS},
            headers={"X-MAL-CLIENT-ID": _client_id(provider)},
        )
        payload = mal_payload(response)
    # The page is not in the answer, but MAL addresses every work the same way.
    return {**payload, "url": f"https://myanimelist.net/{mal_type}/{provider_id}"} if payload else {}
