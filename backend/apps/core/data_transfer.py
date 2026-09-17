from __future__ import annotations

import uuid
from decimal import Decimal, InvalidOperation
from typing import Any, Callable

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Max, Prefetch
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime
from ninja.errors import HttpError

from apps.media.models import (
    EpisodeWatch,
    MediaExternalId,
    MediaItem,
    MediaList,
    MediaListItem,
    TrackingEntry,
    TrackingEvent,
)
from apps.providers.search_sources import validate_search_sources

from .models import UserPreferences, get_user_preferences


DATA_EXPORT_FORMAT = "plot-data-export"
DATA_EXPORT_VERSION = 1
MAX_MEDIA_ITEMS = 50_000
MAX_TRACKING_ENTRIES = 100_000
MAX_CHILD_RECORDS = 250_000
MAX_MEDIA_LISTS = 10_000
MAX_MEDIA_LIST_ITEMS = 500

PREFERENCE_FIELDS = (
    "theme",
    "search_sources",
    "date_format",
    "time_format",
    "week_starts_on",
    "locale",
    "set_finished_on_complete",
    "set_started_on_progress",
    "complete_all_tv_seasons",
    "library_grouping",
    "duplicate_display",
    "library_sort",
    "related_link_behavior",
    "avatar_data_url",
    "home_sections",
)


def _date_value(value) -> str | None:
    return value.isoformat() if value else None


def _datetime_value(value) -> str | None:
    return value.isoformat() if value else None


def export_user_data(user) -> dict[str, Any]:
    preferences = get_user_preferences(user)
    entries = list(
        TrackingEntry.objects.filter(user=user)
        .select_related("media", "parent_entry")
        .prefetch_related(
            Prefetch("episode_watches", queryset=EpisodeWatch.objects.order_by("id"), to_attr="export_episode_watches"),
            Prefetch("events", queryset=TrackingEvent.objects.order_by("occurred_at", "id"), to_attr="export_events"),
        )
        .order_by("media_id", "season_number", "playthrough", "id")
    )
    media_lists = list(
        MediaList.objects.filter(user=user)
        .prefetch_related(
            Prefetch(
                "items",
                queryset=MediaListItem.objects.order_by("position", "id"),
                to_attr="export_items",
            )
        )
        .order_by("id")
    )
    media_ids = {entry.media_id for entry in entries}
    media_ids.update(item.media_id for media_list in media_lists for item in media_list.export_items)
    media_items = {
        media.id: media
        for media in MediaItem.objects.filter(id__in=media_ids).prefetch_related(
            Prefetch(
                "external_ids",
                queryset=MediaExternalId.objects.order_by("provider", "provider_id"),
                to_attr="export_external_ids",
            )
        )
    }
    media_refs = {media_id: f"media-{index}" for index, media_id in enumerate(sorted(media_items), start=1)}

    media_payload = []
    for media_id in sorted(media_items):
        media = media_items[media_id]
        media_payload.append(
            {
                "ref": media_refs[media_id],
                "media_type": media.media_type,
                "title": media.title,
                "slug": media.slug,
                "original_title": media.original_title,
                "release_year": media.release_year,
                "poster_url": media.poster_url,
                "primary_provider": media.primary_provider,
                "primary_provider_id": media.primary_provider_id,
                "metadata": media.metadata,
                "external_ids": [
                    {
                        "provider": external.provider,
                        "provider_id": external.provider_id,
                        "media_type": external.media_type,
                    }
                    for external in media.export_external_ids
                ],
                "created_at": _datetime_value(media.created_at),
                "updated_at": _datetime_value(media.updated_at),
            }
        )

    tracking_payload = []
    for entry in entries:
        tracking_payload.append(
            {
                "media_ref": media_refs[entry.media_id],
                "library_category": entry.library_category,
                "season_number": entry.season_number,
                "season_title": entry.season_title,
                "season_poster_url": entry.season_poster_url,
                "parent_playthrough": entry.parent_entry.playthrough if entry.parent_entry_id else None,
                "status": entry.status,
                "progress": float(entry.progress),
                "total": entry.total,
                "score": float(entry.score) if entry.score is not None else None,
                "repeats": entry.repeats,
                "playthrough": entry.playthrough,
                "started_on": _date_value(entry.started_on),
                "finished_on": _date_value(entry.finished_on),
                "started_on_unknown": entry.started_on_unknown,
                "finished_on_unknown": entry.finished_on_unknown,
                "notes": entry.notes,
                "created_at": _datetime_value(entry.created_at),
                "updated_at": _datetime_value(entry.updated_at),
                "episode_watches": [
                    {
                        "episode_number": watch.episode_number,
                        "provider_episode_id": watch.provider_episode_id,
                        "watched_at": _datetime_value(watch.watched_at),
                        "watched_at_unknown": watch.watched_at_unknown,
                        "created_at": _datetime_value(watch.created_at),
                        "updated_at": _datetime_value(watch.updated_at),
                    }
                    for watch in entry.export_episode_watches
                ],
                "events": [
                    {
                        "kind": event.kind,
                        "payload": event.payload,
                        "occurred_at": _datetime_value(event.occurred_at),
                    }
                    for event in entry.export_events
                ],
            }
        )

    list_payload = []
    for media_list in media_lists:
        list_payload.append(
            {
                "title": media_list.title,
                "description": media_list.description,
                "backup_id": str(media_list.backup_id),
                "items": [
                    {"media_ref": media_refs[item.media_id]}
                    for item in media_list.export_items
                ],
                "created_at": _datetime_value(media_list.created_at),
                "updated_at": _datetime_value(media_list.updated_at),
            }
        )

    return {
        "format": DATA_EXPORT_FORMAT,
        "version": DATA_EXPORT_VERSION,
        "exported_at": timezone.now().isoformat(),
        "preferences": {field: getattr(preferences, field) for field in PREFERENCE_FIELDS},
        "media": media_payload,
        "trackings": tracking_payload,
        "lists": list_payload,
    }


def _mapping(value: Any, label: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise HttpError(400, f"{label} 형식이 올바르지 않습니다")
    return value


def _list(value: Any, label: str, *, maximum: int) -> list[Any]:
    if not isinstance(value, list) or len(value) > maximum:
        raise HttpError(400, f"{label} 형식이나 개수가 올바르지 않습니다")
    return value


def _string(value: Any, label: str, *, maximum: int, required: bool = False) -> str:
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise HttpError(400, f"{label} 형식이 올바르지 않습니다")
    value = value.strip() if required else value
    if (required and not value) or len(value) > maximum:
        raise HttpError(400, f"{label} 값이 올바르지 않습니다")
    return value


def _integer(value: Any, label: str, *, minimum: int = 0, optional: bool = False) -> int | None:
    if value is None and optional:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise HttpError(400, f"{label} 값이 올바르지 않습니다")
    if value < minimum:
        raise HttpError(400, f"{label} 값이 올바르지 않습니다")
    return value


def _decimal(value: Any, label: str, *, optional: bool = False) -> Decimal | None:
    if value is None and optional:
        return None
    if isinstance(value, bool):
        raise HttpError(400, f"{label} 값이 올바르지 않습니다")
    try:
        parsed = Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise HttpError(400, f"{label} 값이 올바르지 않습니다") from exc
    if not parsed.is_finite() or parsed < 0:
        raise HttpError(400, f"{label} 값이 올바르지 않습니다")
    return parsed


def _boolean(value: Any, label: str) -> bool:
    if not isinstance(value, bool):
        raise HttpError(400, f"{label} 값이 올바르지 않습니다")
    return value


def _date(value: Any, label: str):
    if value is None or value == "":
        return None
    if not isinstance(value, str) or (parsed := parse_date(value)) is None:
        raise HttpError(400, f"{label} 값이 올바르지 않습니다")
    return parsed


def _datetime(value: Any, label: str):
    if value is None or value == "":
        return None
    if not isinstance(value, str) or (parsed := parse_datetime(value)) is None:
        raise HttpError(400, f"{label} 값이 올바르지 않습니다")
    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed, timezone.get_current_timezone())
    return parsed


def _uuid(value: Any, label: str) -> uuid.UUID | None:
    if value is None or value == "":
        return None
    if not isinstance(value, str):
        raise HttpError(400, f"{label} 값이 올바르지 않습니다")
    try:
        return uuid.UUID(value)
    except (ValueError, AttributeError) as exc:
        raise HttpError(400, f"{label} 값이 올바르지 않습니다") from exc


def _save_original_timestamps(instance, *, created_at=None, updated_at=None) -> None:
    values = {}
    if created_at is not None:
        values["created_at"] = created_at
    if updated_at is not None:
        values["updated_at"] = updated_at
    if values:
        type(instance).objects.filter(pk=instance.pk).update(**values)


@transaction.atomic
def import_user_data(
    user,
    payload: Any,
    *,
    validate_home_sections: Callable[[Any], list[dict[str, int | str]]],
    validate_avatar: Callable[[str], str],
) -> dict[str, int]:
    root = _mapping(payload, "백업 파일")
    version = root.get("version")
    if (
        root.get("format") != DATA_EXPORT_FORMAT
        or isinstance(version, bool)
        or version != DATA_EXPORT_VERSION
    ):
        raise HttpError(400, "지원하지 않는 백업 파일입니다")

    media_data = _list(root.get("media"), "작품 데이터", maximum=MAX_MEDIA_ITEMS)
    tracking_data = _list(root.get("trackings"), "기록 데이터", maximum=MAX_TRACKING_ENTRIES)
    media_list_data = _list(root.get("lists", []), "리스트 데이터", maximum=MAX_MEDIA_LISTS)
    preferences_data = _mapping(root.get("preferences", {}), "설정 데이터")

    preferences = get_user_preferences(user)
    choice_fields = {
        "theme": {value for value, _ in UserPreferences.Theme.choices},
        "date_format": {value for value, _ in UserPreferences.DateFormat.choices},
        "time_format": {value for value, _ in UserPreferences.TimeFormat.choices},
        "week_starts_on": {value for value, _ in UserPreferences.WeekStartsOn.choices},
        "locale": {value for value, _ in UserPreferences.Locale.choices},
        "library_grouping": {value for value, _ in UserPreferences.LibraryGrouping.choices},
        "duplicate_display": {value for value, _ in UserPreferences.DuplicateDisplay.choices},
        "library_sort": {value for value, _ in UserPreferences.LibrarySort.choices},
        "related_link_behavior": {value for value, _ in UserPreferences.RelatedLinkBehavior.choices},
    }
    boolean_fields = {"set_finished_on_complete", "set_started_on_progress", "complete_all_tv_seasons"}
    preference_updates: dict[str, Any] = {}
    for field, allowed in choice_fields.items():
        if field in preferences_data:
            value = _string(preferences_data[field], field, maximum=20, required=True)
            if value not in allowed:
                raise HttpError(400, f"{field} 값이 올바르지 않습니다")
            preference_updates[field] = value
    for field in boolean_fields:
        if field in preferences_data:
            preference_updates[field] = _boolean(preferences_data[field], field)
    if "home_sections" in preferences_data:
        preference_updates["home_sections"] = validate_home_sections(preferences_data["home_sections"])
    if "search_sources" in preferences_data:
        preference_updates["search_sources"] = validate_search_sources(preferences_data["search_sources"])
    if "avatar_data_url" in preferences_data:
        preference_updates["avatar_data_url"] = validate_avatar(
            _string(preferences_data["avatar_data_url"], "프로필 사진", maximum=15_000_000)
        )
    for field, value in preference_updates.items():
        setattr(preferences, field, value)
    if preference_updates:
        preferences.save(update_fields=[*preference_updates, "updated_at"])

    media_by_ref: dict[str, MediaItem] = {}
    for raw_media in media_data:
        item = _mapping(raw_media, "작품")
        ref = _string(item.get("ref"), "작품 참조", maximum=80, required=True)
        if ref in media_by_ref:
            raise HttpError(400, "작품 참조가 중복되었습니다")
        media_type = _string(item.get("media_type"), "작품 종류", maximum=20, required=True)
        if media_type not in {value for value, _ in MediaItem.MediaType.choices}:
            raise HttpError(400, "작품 종류가 올바르지 않습니다")
        title = _string(item.get("title"), "작품 제목", maximum=255, required=True)
        slug = _string(item.get("slug"), "작품 주소", maximum=280)
        provider = _string(item.get("primary_provider"), "제공자", maximum=80)
        provider_id = _string(item.get("primary_provider_id"), "제공자 ID", maximum=120)
        metadata = item.get("metadata", {})
        if not isinstance(metadata, dict):
            raise HttpError(400, "작품 부가 정보가 올바르지 않습니다")

        media = None
        if provider and provider_id:
            media = MediaItem.objects.filter(
                primary_provider=provider,
                primary_provider_id=provider_id,
                media_type=media_type,
            ).first()
        if media is None and slug:
            media = MediaItem.objects.filter(media_type=media_type, slug=slug).first()
        if media is None:
            media = MediaItem(
                media_type=media_type,
                title=title,
                slug=slug,
                original_title=_string(item.get("original_title"), "원제", maximum=255),
                release_year=_integer(item.get("release_year"), "출시 연도", minimum=1, optional=True),
                poster_url=_string(item.get("poster_url"), "포스터 주소", maximum=2048),
                primary_provider=provider,
                primary_provider_id=provider_id,
                metadata=metadata,
            )
            try:
                media.full_clean(validate_unique=False, validate_constraints=False)
            except ValidationError as exc:
                raise HttpError(400, "작품 데이터가 올바르지 않습니다") from exc
            media.save()
            _save_original_timestamps(
                media,
                created_at=_datetime(item.get("created_at"), "작품 생성 시각"),
                updated_at=_datetime(item.get("updated_at"), "작품 수정 시각"),
            )

        external_ids = _list(item.get("external_ids", []), "외부 ID", maximum=500)
        for raw_external in external_ids:
            external = _mapping(raw_external, "외부 ID")
            external_provider = _string(external.get("provider"), "외부 제공자", maximum=80, required=True)
            external_provider_id = _string(external.get("provider_id"), "외부 제공자 ID", maximum=120, required=True)
            external_type = _string(external.get("media_type"), "외부 작품 종류", maximum=20, required=True)
            if external_type not in {value for value, _ in MediaItem.MediaType.choices}:
                raise HttpError(400, "외부 작품 종류가 올바르지 않습니다")
            MediaExternalId.objects.get_or_create(
                provider=external_provider,
                provider_id=external_provider_id,
                media_type=external_type,
                defaults={"media": media},
            )
        media_by_ref[ref] = media

    watch_count = 0
    event_count = 0
    status_values = {value for value, _ in TrackingEntry.Status.choices}
    tracking_keys: set[tuple[int, int | None, int]] = set()
    pending_parent_links: list[tuple[int, int, int]] = []
    for raw_tracking in tracking_data:
        item = _mapping(raw_tracking, "기록")
        media_ref = _string(item.get("media_ref"), "작품 참조", maximum=80, required=True)
        media = media_by_ref.get(media_ref)
        if media is None:
            raise HttpError(400, "기록이 존재하지 않는 작품을 참조합니다")
        season_number = _integer(item.get("season_number"), "시즌 번호", minimum=1, optional=True)
        playthrough = _integer(item.get("playthrough", 1), "회차", minimum=1)
        tracking_key = (media.pk, season_number, playthrough)
        if tracking_key in tracking_keys:
            raise HttpError(400, "같은 작품과 회차 기록이 중복되었습니다")
        tracking_keys.add(tracking_key)
        status = _string(item.get("status"), "상태", maximum=20, required=True)
        if status not in status_values:
            raise HttpError(400, "기록 상태가 올바르지 않습니다")

        entry = TrackingEntry.objects.filter(
            user=user,
            media=media,
            season_number=season_number,
            playthrough=playthrough,
        ).first() or TrackingEntry(user=user, media=media, season_number=season_number, playthrough=playthrough)
        entry.season_title = _string(item.get("season_title"), "시즌 제목", maximum=255)
        entry.season_poster_url = _string(item.get("season_poster_url"), "시즌 포스터 주소", maximum=2048)
        entry.parent_entry = None
        entry.status = status
        entry.library_category = _string(item.get("library_category"), "보관 분류", maximum=20)
        entry.progress = _decimal(item.get("progress", 0), "진행도")
        entry.total = _integer(item.get("total"), "전체 분량", minimum=0, optional=True)
        entry.score = _decimal(item.get("score"), "평점", optional=True)
        entry.repeats = _integer(item.get("repeats", 1), "반복 횟수", minimum=1)
        entry.started_on = _date(item.get("started_on"), "시작 날짜")
        entry.finished_on = _date(item.get("finished_on"), "종료 날짜")
        entry.started_on_unknown = _boolean(item.get("started_on_unknown", False), "시작 날짜 상태")
        entry.finished_on_unknown = _boolean(item.get("finished_on_unknown", False), "종료 날짜 상태")
        entry.notes = _string(item.get("notes"), "메모", maximum=1_000_000)
        try:
            entry.full_clean(validate_unique=False, validate_constraints=False)
        except ValidationError as exc:
            raise HttpError(400, "기록 데이터가 올바르지 않습니다") from exc
        entry.save()
        if media.media_type == MediaItem.MediaType.TV and season_number is not None:
            parent_playthrough = _integer(
                item.get("parent_playthrough") or playthrough,
                "상위 기록 회차",
                minimum=1,
            )
            pending_parent_links.append((entry.pk, media.pk, parent_playthrough))
        _save_original_timestamps(
            entry,
            created_at=_datetime(item.get("created_at"), "기록 생성 시각"),
            updated_at=_datetime(item.get("updated_at"), "기록 수정 시각"),
        )

        watches = _list(item.get("episode_watches", []), "에피소드 기록", maximum=MAX_CHILD_RECORDS)
        events = _list(item.get("events", []), "활동 기록", maximum=MAX_CHILD_RECORDS)
        entry.episode_watches.all().delete()
        entry.events.all().delete()
        for raw_watch in watches:
            watch = _mapping(raw_watch, "에피소드 기록")
            watched_at_unknown = _boolean(watch.get("watched_at_unknown", False), "시청 날짜 상태")
            watched_at = _datetime(watch.get("watched_at"), "시청 시각")
            if watched_at_unknown == (watched_at is not None):
                raise HttpError(400, "에피소드 시청 날짜 상태가 올바르지 않습니다")
            episode_watch = EpisodeWatch.objects.create(
                entry=entry,
                episode_number=_integer(watch.get("episode_number"), "에피소드 번호", minimum=1),
                provider_episode_id=_string(watch.get("provider_episode_id"), "에피소드 ID", maximum=120),
                watched_at=watched_at,
                watched_at_unknown=watched_at_unknown,
            )
            _save_original_timestamps(
                episode_watch,
                created_at=_datetime(watch.get("created_at"), "시청 기록 생성 시각"),
                updated_at=_datetime(watch.get("updated_at"), "시청 기록 수정 시각"),
            )
            watch_count += 1
        for raw_event in events:
            event = _mapping(raw_event, "활동 기록")
            event_payload = event.get("payload", {})
            if not isinstance(event_payload, dict):
                raise HttpError(400, "활동 기록 내용이 올바르지 않습니다")
            tracking_event = TrackingEvent.objects.create(
                entry=entry,
                kind=_string(event.get("kind"), "활동 종류", maximum=80, required=True),
                payload=event_payload,
            )
            occurred_at = _datetime(event.get("occurred_at"), "활동 시각")
            if occurred_at is not None:
                TrackingEvent.objects.filter(pk=tracking_event.pk).update(occurred_at=occurred_at)
            event_count += 1

    claimed_parent_ids: set[int] = set()
    next_parent_playthroughs: dict[int, int] = {}
    for entry_id, media_id, parent_playthrough in pending_parent_links:
        entry = TrackingEntry.objects.select_related("media").get(pk=entry_id)
        parent = TrackingEntry.objects.filter(
            user=user,
            media_id=media_id,
            season_number__isnull=True,
            playthrough=parent_playthrough,
        ).first()
        if (
            parent is None
            or parent.id in claimed_parent_ids
            or parent.season_entries.exists()
        ):
            parent = (
                TrackingEntry.objects.filter(
                    user=user,
                    media_id=media_id,
                    season_number__isnull=True,
                    season_entries__isnull=True,
                )
                .exclude(id__in=claimed_parent_ids)
                .order_by("playthrough", "id")
                .first()
            )
        if parent is None:
            if media_id not in next_parent_playthroughs:
                next_parent_playthroughs[media_id] = (
                    TrackingEntry.objects.filter(
                        user=user,
                        media_id=media_id,
                        season_number__isnull=True,
                    ).aggregate(value=Max("playthrough"))["value"]
                    or 0
                )
            next_parent_playthroughs[media_id] += 1
            parent = TrackingEntry.objects.create(
                user=user,
                media_id=media_id,
                playthrough=next_parent_playthroughs[media_id],
                status=entry.status,
                progress=entry.progress,
                total=entry.total,
                score=entry.score,
                repeats=entry.repeats,
                started_on=entry.started_on,
                finished_on=entry.finished_on,
                started_on_unknown=entry.started_on_unknown,
                finished_on_unknown=entry.finished_on_unknown,
                notes=entry.notes,
            )
        else:
            parent.status = entry.status
            parent.progress = entry.progress
            parent.total = entry.total
            parent.score = entry.score
            parent.repeats = entry.repeats
            parent.started_on = entry.started_on
            parent.finished_on = entry.finished_on
            parent.started_on_unknown = entry.started_on_unknown
            parent.finished_on_unknown = entry.finished_on_unknown
            parent.notes = entry.notes
            parent.save(
                update_fields=[
                    "status",
                    "progress",
                    "total",
                    "score",
                    "repeats",
                    "started_on",
                    "finished_on",
                    "started_on_unknown",
                    "finished_on_unknown",
                    "notes",
                    "updated_at",
                ]
            )
        entry.parent_entry = parent
        entry.save(update_fields=["parent_entry", "updated_at"])
        claimed_parent_ids.add(parent.id)

    for raw_list in media_list_data:
        item = _mapping(raw_list, "리스트")
        title = _string(item.get("title"), "리스트 제목", maximum=160, required=True)
        description = _string(item.get("description"), "리스트 설명", maximum=10_000)
        backup_id = _uuid(item.get("backup_id"), "리스트 백업 식별자")
        raw_items = _list(item.get("items", []), "리스트 작품", maximum=MAX_MEDIA_LIST_ITEMS)
        list_media: list[MediaItem] = []
        list_media_ids: set[int] = set()
        for raw_list_item in raw_items:
            list_item = _mapping(raw_list_item, "리스트 작품")
            media_ref = _string(list_item.get("media_ref"), "리스트 작품 참조", maximum=80, required=True)
            media = media_by_ref.get(media_ref)
            if media is None:
                raise HttpError(400, "리스트가 존재하지 않는 작품을 참조합니다")
            if media.id in list_media_ids:
                raise HttpError(400, "리스트 작품이 올바르지 않거나 중복되었습니다")
            list_media.append(media)
            list_media_ids.add(media.id)
        media_list = MediaList.objects.filter(user=user, backup_id=backup_id).first() if backup_id else None
        if media_list is not None:
            media_list.title = title
            media_list.description = description
            media_list.save(update_fields=["title", "description", "updated_at"])
        else:
            media_list = MediaList.objects.create(
                user=user,
                title=title,
                description=description,
                **({"backup_id": backup_id} if backup_id else {}),
            )
        media_list.items.all().delete()
        MediaListItem.objects.bulk_create([
            MediaListItem(media_list=media_list, media=media, position=position)
            for position, media in enumerate(list_media)
        ])
        _save_original_timestamps(
            media_list,
            created_at=_datetime(item.get("created_at"), "리스트 생성 시각"),
            updated_at=_datetime(item.get("updated_at"), "리스트 수정 시각"),
        )

    return {
        "media_count": len(media_by_ref),
        "tracking_count": len(tracking_data),
        "episode_watch_count": watch_count,
        "event_count": event_count,
    }
