"""Live pagination audit. Only allowlisted metadata/IDs; no keys, headers or URLs."""
import json
import math
from unittest.mock import patch

from apps.providers import search
from apps.providers.models import ProviderConfig

cases = [
    ("yes24", "체인소맨", ["book"]),
    ("kakao-books", "원피스", ["book"]),
    ("national-library-korea", "원피스", ["book"]),
    ("open-library", "tolkien", ["book"]),
    ("tmdb", "love", ["movie"]),
    ("tmdb", "love", ["tv"]),
    ("igdb", "Final Fantasy", ["game"]),
    ("anilist", "One Piece", ["manga"]),
]
original_client = search.client

for key, query, types in cases:
    provider = ProviderConfig.objects.get(provider_key=key)
    captured = []
    seen = set()
    size = search.max_results(provider)

    def inspect(response):
        response.read()
        record = {"status": response.status_code}
        # Only record pagination inputs; never capture auth or arbitrary URL parameters.
        record["request"] = {name: response.request.url.params[name] for name in
                             ("page", "page_no", "pageSize", "page_size", "size", "limit")
                             if name in response.request.url.params}
        try:
            payload = response.json()
            if isinstance(payload, dict):
                for source in (payload, payload.get("data"), payload.get("meta")):
                    if isinstance(source, dict):
                        for name in ("totalCount", "currentPage", "pageSize", "TOTAL_COUNT", "PAGE_NO", "page",
                                     "total_pages", "total_results", "numFound", "num_found", "is_end", "pageable_count"):
                            if name in source and isinstance(source[name], (int, str, bool, type(None))):
                                record[name] = source[name]
                errors = payload.get("errors") or []
                record["anilist_outage"] = any("temporarily disabled due to severe stability issues" in str(e.get("message", "")).lower()
                                              for e in errors if isinstance(e, dict))
            if key == "igdb" and response.request.url.path.endswith("/games"):
                import re
                body = response.request.content.decode()
                record["request"] = {name: int(value) for name, value in re.findall(r"\b(limit|offset) (\d+);", body)}
        except (ValueError, TypeError):
            record["invalid_json"] = True
        captured.append(record)

    def client(config):
        http = original_client(config)
        http.event_hooks["response"].append(inspect)
        return http

    pages = [1, 2]
    for page in pages:
        captured.clear()
        try:
            with patch.object(search, "client", side_effect=client):
                results = search.search_provider(provider, query, types, page=page)
            ids = {(item.media_type, item.provider_id) for item in results}
            print(json.dumps({"provider": key, "types": types, "query": query, "page": page, "size": size,
                              "count": len(results), "unique_ids": len(ids), "new_ids": len(ids - seen),
                              "overlap_ids": sorted(ids & seen), "has_more": results.has_more,
                              "sample_ids": sorted(ids)[:3], "pagination": results.pagination, "wire": captured}, ensure_ascii=False), flush=True)
            seen.update(ids)
            # Also sample the advertised last page, without fetching intervening pages.
            if page == 2 and captured:
                info = captured[-1]
                last = info.get("total_pages")
                total = next((info[n] for n in ("totalCount", "TOTAL_COUNT", "numFound", "num_found", "pageable_count") if n in info), None)
                if last is None and total is not None:
                    last = math.ceil(int(total) / size)
                if last is not None and 2 < int(last) <= (50 if key == "kakao-books" else 500):
                    pages.append(int(last))
        except Exception as exc:
            print(json.dumps({"provider": key, "types": types, "query": query, "page": page,
                              "failure": type(exc).__name__, "wire": captured}, ensure_ascii=False), flush=True)
            break
