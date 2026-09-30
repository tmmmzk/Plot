from ninja.errors import HttpError
from ninja.security import django_auth

import apps.providers.discover as providers_discover
from apps.media.contract import catalog_contract
from apps.media.api_schemas import DiscoverResponseOut
from apps.media.image_sources import public_image_payload, public_image_url
from apps.media.rate_limits import enforce_search_rate_limit
from apps.providers.classification import classify
from apps.providers.discover import DISCOVER_SECTIONS
from apps.providers.normalization import normalize_metadata

from . import router


@router.get("/discover", response=DiscoverResponseOut, auth=django_auth)
@catalog_contract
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
                "items": [
                    {
                        **result.__dict__,
                        **classify(result.provider_key, result.media_type, result.raw),
                        "poster_url": public_image_url(result.poster_url),
                        "metadata": public_image_payload(
                            normalize_metadata(result.provider_key, result.media_type, result.raw)
                        ),
                    }
                    for result in section.items
                ],
            }
            for section in sections
        ],
        "problems": [problem.__dict__ for problem in problems],
    }
