"""Targeted read-only probes for classification and edition relationships."""
import json
from unittest.mock import patch
import httpx
from apps.providers.models import ProviderConfig
from apps.providers import search
from apps.providers.adapters.igdb import fetch_igdb_token


def emit(label, response, pick):
    try:
        response.raise_for_status()
        print(json.dumps({"probe": label, "status": response.status_code, "data": pick(response.json())}, ensure_ascii=False), flush=True)
    except Exception as exc:
        print(json.dumps({"probe": label, "status": response.status_code, "error": type(exc).__name__}), flush=True)


provider = ProviderConfig.objects.get(provider_key="yes24")
with httpx.Client(timeout=20) as http:
    for query in ["소드 아트 온라인 1", "원피스 1"]:
        for category in (["BOOK"] if query.startswith("소드") else ["EBOOK"]):
            response = http.get("https://apis.yes24.com/v1/goods/itemList", params={"query": query, "category": category, "detail": "Y", "pageSize": 3}, headers={"X-Api-Key": provider.get_credentials()["api_key"]})
            emit("yes24:" + query + ":" + category, response, lambda p: [{k: i.get(k) for k in ["itemId", "title", "goodsType", "goodsSortNm", "isbn13", "pages", "ebookId", "eBookLink", "series"]} for i in p.get("data", {}).get("items", [])])

provider = ProviderConfig.objects.get(provider_key="national-library-korea")
with httpx.Client(timeout=20) as http:
    response = http.get("https://www.nl.go.kr/seoji/SearchApi.do", params={"cert_key": provider.get_credentials()["cert_key"], "result_style": "json", "page_no": 1, "page_size": 3, "isbn": "9788936434595"})
    emit("nl:isbn:9788936434595", response, lambda p: {"total": p.get("TOTAL_COUNT"), "items": [{k: i.get(k) for k in ["TITLE", "EA_ISBN", "PAGE", "FORM", "FORM_DETAIL", "EA_ADD_CODE", "KDC", "DDC", "SUBJECT", "REAL_PUBLISH_DATE", "PUBLISH_PREDATE"]} for i in p.get("docs", [])]})

provider = ProviderConfig.objects.get(provider_key="igdb")
credentials = provider.get_credentials()
with patch.object(search, "_cache_set", return_value=None):
    token = credentials.get("access_token") or fetch_igdb_token(provider, credentials["client_id"], credentials["client_secret"])
with httpx.Client(timeout=20) as http:
    response = http.post("https://api.igdb.com/v4/games", headers={"Client-ID": credentials["client_id"], "Authorization": "Bearer " + token}, content="fields name,game_type.type,parent_game,version_parent,version_title,dlcs,expansions,standalone_expansions,remakes,remasters,ports,bundles; where id = (1877,277807,119133); limit 3;")
    emit("igdb:relationships", response, lambda p: p)
