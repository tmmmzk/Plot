from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.core.validators import validate_email

from .api_errors import ApiError
from apps.media.image_sources import home_background_image_url
from apps.providers.search_sources import resolved_search_sources

from .models import UserPreferences

User = get_user_model()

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
        "language": preferences.language,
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
            raise ApiError(400, "email_required", field="email")
        return ""
    max_length = User._meta.get_field("email").max_length or 254
    if len(email) > max_length:
        raise ApiError(400, "email_too_long", field="email", max_length=max_length)
    try:
        validate_email(email)
    except ValidationError as exc:
        raise ApiError(400, "email_invalid", field="email") from exc
    return email


def email_is_taken(email: str, *, excluding_user_id: int | None = None) -> bool:
    users = User.objects.filter(email__iexact=email)
    if excluding_user_id is not None:
        users = users.exclude(id=excluding_user_id)
    return users.exists()

