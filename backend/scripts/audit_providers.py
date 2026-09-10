"""Read-only provider sampling; run inside Django shell, never prints credentials."""
import json
import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from unittest.mock import patch

import httpx
from apps.providers.models import ProviderConfig
from apps.providers import search
from apps.providers.adapters.yes24 import fetch_yes24_detail
from apps.providers.normalization import normalize_metadata


CASES = {
    "tmdb": [("기생충", ["movie"]), ("진격의 거인", ["tv"])],
    "anilist": [("One Piece", ["manga"])],
    "igdb": [("Elden Ring", ["game"]), ("Cyberpunk 2077", ["game"])],
    "kakao-books": [("원피스 1", ["book"]), ("채식주의자", ["book"])],
    "yes24": [("원피스 1", ["book"]), ("채식주의자", ["book"])],
    "open-library": [("One Piece", ["book"]), ("The Hobbit", ["book"])],
    "national-library-korea": [("원피스", ["book"]), ("채식주의자", ["book"])],
}


def failure(exc):
    # Exception strings may contain credential-bearing URLs.
    value = {"exception": type(exc).__name__}
    if isinstance(exc, httpx.HTTPStatusError):
        value["status"] = exc.response.status_code
        try:
            payload = exc.response.json()
            value["error"] = {k: payload[k] for k in ("errors", "errorCode", "message") if k in payload}
        except (ValueError, TypeError):
            pass
    elif isinstance(exc, search.ProviderSearchError):
        value["error"] = str(exc)
    return value


def audit(provider):
    provider.settings = {**provider.settings, "max_results": 3, "timeout_seconds": 15}
    report = {"provider": provider.provider_key, "enabled": provider.enabled,
              "types": provider.media_types, "credential_fields": list(provider.get_credentials()), "cases": []}
    if search.missing_required_credentials(provider):
        report["skipped"] = "missing credentials"
        return report
    for query, types in CASES.get(provider.provider_key, []):
        case = {"query": query, "types": types}
        try:
            results = search.search_provider(provider, query, types)
            case["count"] = len(results)
            case["results"] = [{"id": r.provider_id, "title": r.title, "type": r.media_type,
                                "total": r.total, "raw": r.raw,
                                "normalized": normalize_metadata(r.provider_key, r.media_type, r.raw)} for r in results[:3]]
            if results and "details" in provider.capabilities:
                first = results[0]
                try:
                    adapter = {"yes24": fetch_yes24_detail, "tmdb": search.fetch_tmdb_detail,
                               "igdb": search.fetch_igdb_detail, "open-library": search.fetch_open_library_detail,
                               "anilist": search.fetch_anilist_detail}[provider.provider_key]
                    args = [provider, first.provider_id]
                    if provider.provider_key in {"tmdb", "anilist"}:
                        args.append(first.media_type)
                    case["detail"] = adapter(*args)
                    case["detail_normalized"] = normalize_metadata(first.provider_key, first.media_type, case["detail"])
                except Exception as exc:
                    case["detail_failure"] = failure(exc)
        except Exception as exc:
            case["failure"] = failure(exc)
        report["cases"].append(case)
    return report


def compact(value):
    if isinstance(value, dict):
        return {k: compact(v) for k, v in value.items() if k not in {
            "description", "overview", "summary", "storyline", "contentDetail", "contents",
            "characters", "credits", "aggregate_credits", "images", "videos", "translations",
            "BOOK_SUMMARY", "BOOK_INTRODUCTION", "BOOK_TB_CNT", "first_sentence",
        }}
    if isinstance(value, list):
        return [compact(v) for v in value[:8]]
    if isinstance(value, str):
        return value[:240]
    return value


providers = list(ProviderConfig.objects.all())
if os.environ.get("AUDIT_PROVIDER"):
    providers = [p for p in providers if p.provider_key == os.environ["AUDIT_PROVIDER"]]
# Avoid writing token/data caches during the audit.
with patch.object(search, "_cache_set", return_value=None):
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = [pool.submit(audit, p) for p in providers]
        for future in as_completed(futures):
            print(json.dumps(compact(future.result()), ensure_ascii=False), flush=True)
