"""Read-only live smoke check of exact ISBN detail adapters."""
import json

from apps.providers.models import ProviderConfig
from apps.providers.search import fetch_kakao_detail, fetch_national_library_detail
from apps.providers.normalization import normalize_metadata


for key, fetch in [("kakao-books", fetch_kakao_detail), ("national-library-korea", fetch_national_library_detail)]:
    provider = ProviderConfig.objects.get(provider_key=key)
    try:
        raw = fetch(provider, "8936434594 9788936434595")
        normalized = normalize_metadata(key, "book", raw)
        print(json.dumps({"provider": key, "matched": bool(raw), "title": raw.get("title") or raw.get("TITLE"),
                          "isbn": normalized["isbn"], "pages": normalized["page_count"],
                          "publication_format": normalized["publication_format"], "edition": normalized["edition_statement"]}, ensure_ascii=False))
    except Exception as exc:
        # Never print exception URLs: query parameters can include credentials.
        print(json.dumps({"provider": key, "failure": type(exc).__name__}))
