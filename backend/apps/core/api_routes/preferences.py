from django.db import transaction
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.providers.search_sources import validate_search_sources
from ..api_common import preferences_payload
from ..csrf import require_csrf
from ..home_sections import validate_home_sections
from ..api_schemas import PreferencesOut, PreferencesPatchIn
from ..models import UserPreferences, get_user_preferences
from ..profile_images import validate_avatar_data_url
from .router import router


@router.get("/auth/preferences", response=PreferencesOut, auth=django_auth, operation_id="apps_core_api_preferences")
def preferences(request):
    return preferences_payload(get_user_preferences(request.user))


@router.patch("/auth/preferences", response=PreferencesOut, auth=django_auth, operation_id="apps_core_api_update_preferences")
@transaction.atomic
def update_preferences(request, payload: PreferencesPatchIn):
    require_csrf(request)
    preferences = get_user_preferences(request.user)
    payload_data = payload.dict(exclude_unset=True)
    choices = {
        "theme": {value for value, _ in UserPreferences.Theme.choices},
        "date_format": {value for value, _ in UserPreferences.DateFormat.choices},
        "time_format": {value for value, _ in UserPreferences.TimeFormat.choices},
        "week_starts_on": {value for value, _ in UserPreferences.WeekStartsOn.choices},
        "locale": {value for value, _ in UserPreferences.Locale.choices},
        "language": {value for value, _ in UserPreferences.Language.choices},
        "library_grouping": {value for value, _ in UserPreferences.LibraryGrouping.choices},
        "duplicate_display": {value for value, _ in UserPreferences.DuplicateDisplay.choices},
        "library_sort": {value for value, _ in UserPreferences.LibrarySort.choices},
        "related_link_behavior": {value for value, _ in UserPreferences.RelatedLinkBehavior.choices},
    }
    for field, allowed in choices.items():
        if field in payload_data and payload_data[field] not in allowed:
            raise HttpError(400, f"Invalid {field}")
    if "home_sections" in payload_data:
        payload_data["home_sections"] = validate_home_sections(payload_data["home_sections"], request.user)
    if "search_sources" in payload_data:
        payload_data["search_sources"] = {
            **preferences.search_sources,
            **validate_search_sources(payload_data["search_sources"]),
        }
    if "avatar_data_url" in payload_data:
        payload_data["avatar_data_url"] = validate_avatar_data_url(payload_data["avatar_data_url"] or "")
    for field, value in payload_data.items():
        setattr(preferences, field, value)
    if payload_data:
        preferences.save(update_fields=[*payload_data.keys(), "updated_at"])
    return preferences_payload(preferences)
