"""Recheck IGDB short-page continuation; no credentials or full payload output."""
import json
from apps.providers.models import ProviderConfig
from apps.providers.search import search_provider

provider = ProviderConfig.objects.get(provider_key="igdb")
for query in ("Final Fantasy", "Cyberpunk 2077"):
    seen = set()
    for page in (1, 2, 3):
        try:
            items = search_provider(provider, query, ["game"], page=page)
            ids = {item.provider_id for item in items}
            print(json.dumps({"query": query, "page": page, "count": len(items), "new_ids": len(ids - seen),
                              "overlap": sorted(ids & seen), "has_more": items.has_more}, ensure_ascii=False), flush=True)
            seen.update(ids)
            if not items:
                break
        except Exception as exc:
            print(json.dumps({"query": query, "page": page, "failure": type(exc).__name__}), flush=True)
            break
