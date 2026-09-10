"""Read-only YES24 two-page smoke test; does not print keys or full responses."""
import json

from apps.providers.models import ProviderConfig
from apps.providers.search import search_yes24_books, max_results

provider = ProviderConfig.objects.get(provider_key="yes24")
seen = set()
for page in (1, 2):
    try:
        results = search_yes24_books(provider, "체인소맨", page=page)
        ids = {item.provider_id for item in results}
        print(json.dumps({"provider": "yes24", "page": page, "page_size": max_results(provider),
                          "count": len(results), "new_ids": len(ids - seen), "has_more": results.has_more,
                          "first_title": results[0].title if results else None}, ensure_ascii=False))
        seen.update(ids)
    except Exception as exc:
        print(json.dumps({"provider": "yes24", "page": page, "failure": type(exc).__name__}))
        break
