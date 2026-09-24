from typing import Any

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from ninja.errors import HttpError
from ninja.utils import check_csrf

from apps.media.image_sources import home_background_image_url
from apps.providers.search_sources import resolved_search_sources

from .models import UserPreferences

User = get_user_model()

HOME_SECTION_KEYS = {
    "in_progress", "planned", "recent", "completed", "highly_rated",
    "movie", "tv", "anime", "manga", "game", "book",
}


def validate_home_sections(value: Any) -> list[dict[str, int | str]]:
    if not isinstance(value, list) or len(value) > 12:
        raise HttpError(400, "Invalid home sections")
    sections: list[dict[str, int | str]] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, dict):
            raise HttpError(400, "Invalid home section")
        key = str(item.get("key") or "")
        if key not in HOME_SECTION_KEYS or key in seen:
            raise HttpError(400, "Invalid or duplicate home section")
        try:
            limit = int(item.get("limit", 12))
        except (TypeError, ValueError) as exc:
            raise HttpError(400, "Invalid home section limit") from exc
        if not 1 <= limit <= 30:
            raise HttpError(400, "Home section limit must be between 1 and 30")
        seen.add(key)
        sections.append({"key": key, "limit": limit})
    return sections


def user_payload(user) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "is_staff": user.is_staff,
        "is_superuser": user.is_superuser,
    }


def preferences_payload(preferences: UserPreferences) -> dict:
    return {
        "theme": preferences.theme,
        "setup_completed": preferences.setup_completed,
        "search_sources": resolved_search_sources(preferences.search_sources),
        "date_format": preferences.date_format,
        "time_format": preferences.time_format,
        "week_starts_on": preferences.week_starts_on,
        "locale": preferences.locale,
        "set_finished_on_complete": preferences.set_finished_on_complete,
        "set_started_on_progress": preferences.set_started_on_progress,
        "complete_all_tv_seasons": preferences.complete_all_tv_seasons,
        "library_grouping": preferences.library_grouping,
        "duplicate_display": preferences.duplicate_display,
        "library_sort": preferences.library_sort,
        "related_link_behavior": preferences.related_link_behavior,
        "show_voice_actor_info": preferences.show_voice_actor_info,
        "avatar_data_url": preferences.avatar_data_url,
        "home_background_url": home_background_image_url(preferences.home_background_revision),
        "home_sections": preferences.home_sections,
    }


def normalize_email(value: str | None, *, required: bool = True) -> str:
    email = (value or "").strip().lower()
    if not email:
        if required:
            raise HttpError(400, "이메일을 입력해 주세요")
        return ""
    max_length = User._meta.get_field("email").max_length or 254
    if len(email) > max_length:
        raise HttpError(400, f"이메일은 {max_length}자 이하로 입력해 주세요")
    try:
        validate_email(email)
    except ValidationError as exc:
        raise HttpError(400, " ".join(exc.messages)) from exc
    return email


def email_is_taken(email: str, *, excluding_user_id: int | None = None) -> bool:
    users = User.objects.filter(email__iexact=email)
    if excluding_user_id is not None:
        users = users.exclude(id=excluding_user_id)
    return users.exists()


def require_csrf(request) -> None:
    response = check_csrf(request)
    if response is not None:
        raise HttpError(403, "보안 인증에 실패했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요")
