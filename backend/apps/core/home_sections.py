"""Home screen sections as stored in ``UserPreferences.home_sections``.

A section is either a built-in shelf, ``{"key": "recent", "limit": 12}``, or one of the user's lists,
``{"key": "list", "list_id": 5, "limit": 12}``. List sections point at rows that can be deleted or, in a
backup, renumbered, so those rules live here with the validation.
"""

from typing import Any, Literal, get_args


from .api_errors import ApiError
from apps.media.models import MediaItem, MediaList

from .data_transfer_validation import backup_uuid
from .models import UserPreferences

# The built-in shelves, then one per stored kind.
HomeSectionKey = Literal[
    "in_progress", "planned", "recent", "completed", "highly_rated", *MediaItem.MediaType.values,
]
HOME_SECTION_KEYS = set(get_args(HomeSectionKey))
LIST_SECTION_KEY = "list"
MAX_HOME_SECTIONS = 12
# How many cards a section may show.
SECTION_LIMITS = range(1, 31)


def _is_list_section(section: Any) -> bool:
    return isinstance(section, dict) and section.get("key") == LIST_SECTION_KEY


def validate_home_sections(value: Any, user) -> list[dict[str, int | str]]:
    """Check sections a user sends. Their lists are locked so a list deleted meanwhile cannot stay on the home."""
    if not isinstance(value, list) or len(value) > MAX_HOME_SECTIONS:
        raise ApiError(400, "invalid_request")
    sections: list[dict[str, int | str]] = []
    seen: set[str] = set()
    list_ids: set[int] = set()
    for item in value:
        if not isinstance(item, dict):
            raise ApiError(400, "invalid_request")
        key = str(item.get("key") or "")
        try:
            limit = int(item.get("limit", 12))
        except (TypeError, ValueError) as exc:
            raise ApiError(400, "invalid_request") from exc
        if limit not in SECTION_LIMITS:
            raise ApiError(400, "invalid_request")
        if key == LIST_SECTION_KEY:
            list_id = item.get("list_id")
            if not isinstance(list_id, int) or isinstance(list_id, bool):
                raise ApiError(400, "invalid_request")
            identity = f"{LIST_SECTION_KEY}:{list_id}"
            section: dict[str, int | str] = {"key": key, "list_id": list_id, "limit": limit}
            list_ids.add(list_id)
        elif key in HOME_SECTION_KEYS:
            identity = key
            section = {"key": key, "limit": limit}
        else:
            raise ApiError(400, "invalid_request")
        if identity in seen:
            raise ApiError(400, "invalid_request")
        seen.add(identity)
        sections.append(section)
    if list_ids:
        owned = set(
            MediaList.objects.select_for_update().filter(user=user, id__in=list_ids).values_list("id", flat=True)
        )
        if owned != list_ids:
            raise ApiError(400, "home_section_list_missing")
    return sections


def requested_home_sections(values: list[str]) -> list[tuple[str, int]]:
    """The built-in sections a home asks cards for, each `key:limit`, in its order. Each comes once, so no more than
    there are built-in sections are read."""
    sections: list[tuple[str, int]] = []
    for value in values:
        key, _, limit = value.partition(":")
        if key not in HOME_SECTION_KEYS or not (limit.isascii() and limit.isdigit()) or int(limit) not in SECTION_LIMITS:
            raise ApiError(422, "invalid_request")
        if any(key == seen for seen, _ in sections):
            raise ApiError(422, "invalid_request")
        sections.append((key, int(limit)))
    return sections


def remove_list_section(user_id: int, list_id: int) -> None:
    """Take a deleted list off its owner's home, in the deleting transaction."""
    preferences = UserPreferences.objects.select_for_update().filter(user_id=user_id).first()
    if preferences is None:
        return
    sections = [
        section for section in preferences.home_sections
        if not (_is_list_section(section) and section.get("list_id") == list_id)
    ]
    if len(sections) != len(preferences.home_sections):
        preferences.home_sections = sections
        preferences.save(update_fields=["home_sections", "updated_at"])


def exported_home_sections(sections: list[dict[str, Any]], backup_ids: dict[int, str]) -> list[dict[str, Any]]:
    """Name lists by backup ID, since a restore gives them new IDs."""
    exported = []
    for section in sections:
        if not _is_list_section(section):
            exported.append(dict(section))
        elif section.get("list_id") in backup_ids:
            exported.append({"key": LIST_SECTION_KEY, "list": backup_ids[section["list_id"]], "limit": section["limit"]})
    return exported


def restored_home_sections(value: Any, user) -> Any:
    """Turn a backup's list sections back into this server's list IDs; the lists must be restored first.

    Anything else passes through unchanged for ``validate_home_sections`` to check.
    """
    if not isinstance(value, list):
        return value
    backup_ids = {
        index: backup_uuid(item.get("list"), "홈 섹션 리스트") for index, item in enumerate(value) if _is_list_section(item)
    }
    list_ids = dict(
        MediaList.objects.filter(user=user, backup_id__in=backup_ids.values()).values_list("backup_id", "id")
    ) if backup_ids else {}
    restored = []
    for index, item in enumerate(value):
        if index not in backup_ids:
            restored.append(item)
            continue
        list_id = list_ids.get(backup_ids[index])
        if list_id is None:
            raise ApiError(400, "backup_file_invalid")
        restored.append({"key": LIST_SECTION_KEY, "list_id": list_id, "limit": item.get("limit", 12)})
    return restored
