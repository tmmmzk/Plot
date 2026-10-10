from __future__ import annotations

from typing import Any, Callable

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Max, Q
from ninja.errors import HttpError

from apps.media.models import (
    EpisodeWatch, MediaExternalId, MediaItem, MediaList,
    TrackingEntry, TrackingEvent, next_media_slug,
)
from apps.media.smart_lists import set_list_kind
from apps.media.tracking_state import progress_number
from apps.providers.search_sources import validate_search_sources

from .data_transfer_validation import (
    MAX_CHILD_RECORDS, MAX_MEDIA_LIST_ITEMS, _boolean, _datetime,
    _integer, _list, _list_kind_and_rules, _mapping, _string, _uuid, backup_tracking_key,
    backup_tracking_values, validate_backup_document,
)
from .home_sections import restored_home_sections
from .models import UserPreferences, get_user_preferences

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
    document = validate_backup_document(payload)
    media_data = document.media
    tracking_data = document.trackings
    media_list_data = document.media_lists
    preferences_data = document.preferences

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
    boolean_fields = {"set_finished_on_complete", "set_started_on_progress", "complete_all_tv_seasons", "show_voice_actor_info"}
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

    # Match every work in the file before creating any, so a new work's address cannot take one that a
    # later entry is found by.
    restored = []
    refs: set[str] = set()
    for raw_media in media_data:
        item = _mapping(raw_media, "작품")
        ref = _string(item.get("ref"), "작품 참조", maximum=80, required=True)
        if ref in refs:
            raise HttpError(400, "작품 참조가 중복되었습니다")
        refs.add(ref)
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
        elif slug:
            # Only a work without a provider ID is known by its address, or by the address it had in a
            # file when a provider work already used it. A provider work that shares the address is a
            # different work with the same title.
            media = MediaItem.objects.filter(
                Q(slug=slug) | Q(metadata__restored_from_slug=slug),
                Q(primary_provider="") | Q(primary_provider_id=""),
                media_type=media_type,
            ).first()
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
        restored.append((ref, item, media))

    new_works = [(item, media) for _, item, media in restored if media.pk is None]
    in_use = set(MediaItem.objects.filter(
        media_type__in={media.media_type for _, media in new_works},
        slug__in={media.slug for _, media in new_works if media.slug},
    ).values_list("media_type", "slug"))
    # New works whose address is free keep it before any other new work picks a replacement.
    new_works.sort(key=lambda pair: not pair[1].slug or (pair[1].media_type, pair[1].slug) in in_use)
    for item, media in new_works:
        if media.slug and MediaItem.objects.filter(media_type=media.media_type, slug=media.slug).exists():
            if not (media.primary_provider and media.primary_provider_id):
                media.metadata = {**media.metadata, "restored_from_slug": media.slug}
            media.slug = next_media_slug(media)
        elif not media.slug:
            media.slug = next_media_slug(media)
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

    media_by_ref: dict[str, MediaItem] = {}
    for ref, item, media in restored:
        MediaExternalId.claim_primary(media)
        external_ids = _list(item.get("external_ids", []), "외부 ID", maximum=500)
        for raw_external in external_ids:
            external = _mapping(raw_external, "외부 ID")
            external_provider = _string(external.get("provider"), "외부 제공자", maximum=80, required=True)
            external_provider_id = _string(external.get("provider_id"), "외부 제공자 ID", maximum=120, required=True)
            external_type = _string(external.get("media_type"), "외부 작품 종류", maximum=20, required=True)
            if external_type not in {value for value, _ in MediaItem.MediaType.choices}:
                raise HttpError(400, "외부 작품 종류가 올바르지 않습니다")
            # Another work's own ID stays with it; claim_primary() moves it when that work is restored.
            MediaExternalId.objects.get_or_create(
                provider=external_provider,
                provider_id=external_provider_id,
                media_type=external_type,
                defaults={"media": media},
            )
        media_by_ref[ref] = media

    watch_count = 0
    event_count = 0
    tracking_keys: set[tuple[int, int | None, int]] = set()
    pending_parent_links: list[tuple[int, int, int]] = []
    for raw_tracking in tracking_data:
        item = _mapping(raw_tracking, "기록")
        media_ref = _string(item.get("media_ref"), "작품 참조", maximum=80, required=True)
        media = media_by_ref.get(media_ref)
        if media is None:
            raise HttpError(400, "기록이 존재하지 않는 작품을 참조합니다")
        season_number, playthrough = backup_tracking_key(item)
        tracking_key = (media.pk, season_number, playthrough)
        if tracking_key in tracking_keys:
            raise HttpError(400, "같은 작품과 회차 기록이 중복되었습니다")
        tracking_keys.add(tracking_key)
        values = backup_tracking_values(item)

        entry = TrackingEntry.objects.filter(
            user=user,
            media=media,
            season_number=season_number,
            playthrough=playthrough,
        ).first() or TrackingEntry(user=user, media=media, season_number=season_number, playthrough=playthrough)
        entry.parent_entry = None
        for field, value in values.items():
            setattr(entry, field, value)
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
            kind = _string(event.get("kind"), "활동 종류", maximum=80, required=True)
            if kind == "progress_changed":
                # Progress changes are compared as numbers, so they are stored as the numbers they hold.
                event_payload = {**event_payload, **{key: progress_number(event_payload[key]) for key in ("from", "to") if key in event_payload}}
            tracking_event = TrackingEvent.objects.create(entry=entry, kind=kind, payload=event_payload)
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
                    "started_on",
                    "finished_on",
                    "started_on_unknown",
                    "finished_on_unknown",
                    "notes",
                ]
            )
        entry.parent_entry = parent
        # Restoring a relationship is not a new user edit; keep the backup's timestamps.
        entry.save(update_fields=["parent_entry"])
        claimed_parent_ids.add(parent.id)

    for raw_list in media_list_data:
        item = _mapping(raw_list, "리스트")
        title = _string(item.get("title"), "리스트 제목", maximum=160, required=True)
        description = _string(item.get("description"), "리스트 설명", maximum=10_000)
        backup_id = _uuid(item.get("backup_id"), "리스트 백업 식별자")
        kind, rules = _list_kind_and_rules(item)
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
        media_list = (
            MediaList.objects.select_for_update().filter(user=user, backup_id=backup_id).first() if backup_id else None
        )
        if media_list is None:
            media_list = MediaList.objects.create(
                user=user,
                title=title,
                description=description,
                **({"backup_id": backup_id} if backup_id else {}),
            )
        media_list.title = title
        media_list.description = description
        set_list_kind(
            media_list,
            kind,
            rules=rules,
            media_ids=[media.id for media in list_media],
            also_save=["title", "description", "updated_at"],
        )
        _save_original_timestamps(
            media_list,
            created_at=_datetime(item.get("created_at"), "리스트 생성 시각"),
            updated_at=_datetime(item.get("updated_at"), "리스트 수정 시각"),
        )

    # List sections name lists by backup ID, so they are read once the lists exist.
    if "home_sections" in preferences_data:
        preferences.home_sections = validate_home_sections(
            restored_home_sections(preferences_data["home_sections"], user)
        )
        preferences.save(update_fields=["home_sections", "updated_at"])

    return {
        "media_count": len(media_by_ref),
        "tracking_count": len(tracking_data),
        "episode_watch_count": watch_count,
        "event_count": event_count,
    }
