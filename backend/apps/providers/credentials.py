from __future__ import annotations

from apps.providers.models import ProviderConfig


def missing_required_credentials(provider: ProviderConfig) -> str:
    credentials = provider.get_credentials()
    provider_key = provider.provider_key

    if provider_key in {"anilist", "open-library"}:
        return ""
    if provider_key == "tmdb":
        if credentials.get("api_key") or credentials.get("access_token") or credentials.get("bearer_token"):
            return ""
        return "TMDB API key or access token is required"
    if provider_key == "kakao-books":
        if credentials.get("api_key") or credentials.get("rest_api_key"):
            return ""
        return "Kakao REST API key is required"
    if provider_key == "national-library-korea":
        if credentials.get("cert_key"):
            return ""
        return "National Library of Korea certification key is required"
    if provider_key == "yes24":
        if credentials.get("api_key"):
            return ""
        return "YES24 API key is required"
    if provider_key == "igdb":
        if credentials.get("client_id") and (credentials.get("client_secret") or credentials.get("access_token")):
            return ""
        return "IGDB client ID and client secret are required"
    if provider_key == "myanimelist":
        if credentials.get("client_id"):
            return ""
        return "MyAnimeList client ID is required"
    return ""
