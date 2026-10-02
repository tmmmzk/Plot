from ninja.errors import HttpError

import apps.providers.discover as providers_discover
from apps.media.contract import catalog_auth
from apps.media.serializers import catalog_result_payload
from apps.media.api_schemas import DiscoverResponseOut
from apps.media.rate_limits import enforce_search_rate_limit
from apps.providers.discover import DISCOVER_SECTIONS

from . import router


@router.get("/discover", response=DiscoverResponseOut, auth=catalog_auth, exclude_unset=True)
def discover(request, media_type: str = "movie", limit: int = 20):
    if media_type not in DISCOVER_SECTIONS:
        raise HttpError(400, "Invalid discovery media type")
    if limit < 1 or limit > 20:
        raise HttpError(400, "Limit must be between 1 and 20")

    enforce_search_rate_limit(request.user.id)
    sections, problems = providers_discover.discover_media_type(media_type, limit=limit)
    return {
        "media_type": media_type,
        "sections": [
            {
                "key": section.key,
                "title": section.title,
                "items": [catalog_result_payload(result) for result in section.items],
            }
            for section in sections
        ],
        "problems": [problem.__dict__ for problem in problems],
    }
