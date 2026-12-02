from __future__ import annotations

from typing import Any, Callable

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q
from ninja.errors import HttpError

from .api_errors import ApiError
from apps.media.models import (
    EpisodeWatch, MediaExternalId, MediaItem, MediaList,
    TrackingEntry, TrackingEvent, is_slug_collision,
)
from apps.media.smart_lists import set_list_kind
from apps.media.legacy_tv_records import (
    OldRecord, SettledSeries, series_creation_source, series_values, settle_other_work, settle_tv_work,
)
from apps.media.tracking_events import legacy_event_origin
from apps.media.tv_records import restore_series_counts, series_entry
from apps.providers.search_sources import validate_search_sources

from .data_transfer_validation import (
    MAX_CHILD_RECORDS, MAX_MEDIA_LIST_ITEMS, backup_boolean, backup_datetime,
    backup_integer, backup_list, backup_list_kind_and_rules, backup_mapping, backup_string, backup_uuid, backup_tracking_key,
    backup_event, backup_tracking_values, validate_backup_document,
)
from .home_sections import restored_home_sections
from .models import UserPreferences, get_user_preferences


def _backup_checked(rule, *args):
    """Run a rule meant for the app's own screens on a backup's value, whose failure is the file's."""
    try:
        return rule(*args)
    except HttpError as exc:
        raise ApiError(400, "backup_file_invalid") from exc


def _save_original_timestamps(instance, *, created_at=None, updated_at=None) -> None:
    values = {}
    if created_at is not None:
        values["created_at"] = created_at
    if updated_at is not None:
        values["updated_at"] = updated_at
    if values:
        type(instance).objects.filter(pk=instance.pk).update(**values)


def _store_new_work(media: MediaItem) -> None:
    """Stores a work at the file's address, or at a free one that remembers it when another work holds it."""
    try:
        with transaction.atomic():
            media.save()
    except IntegrityError as error:
        if not is_slug_collision(error):
            raise
        media.previous_slugs = [*media.previous_slugs, media.slug]
        media.slug = ""
        media.save()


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
        "language": {value for value, _ in UserPreferences.Language.choices},
        "library_grouping": {value for value, _ in UserPreferences.LibraryGrouping.choices},
        "duplicate_display": {value for value, _ in UserPreferences.DuplicateDisplay.choices},
        "library_sort": {value for value, _ in UserPreferences.LibrarySort.choices},
        "related_link_behavior": {value for value, _ in UserPreferences.RelatedLinkBehavior.choices},
    }
    boolean_fields = {"set_finished_on_complete", "set_started_on_progress", "complete_all_tv_seasons", "show_voice_actor_info"}
    preference_updates: dict[str, Any] = {}
    for field, allowed in choice_fields.items():
        if field in preferences_data:
            value = backup_string(preferences_data[field], field, maximum=20, required=True)
            if value not in allowed:
                raise ApiError(400, "backup_file_invalid")
            preference_updates[field] = value
    for field in boolean_fields:
        if field in preferences_data:
            preference_updates[field] = backup_boolean(preferences_data[field], field)
    if "search_sources" in preferences_data:
        preference_updates["search_sources"] = _backup_checked(validate_search_sources, preferences_data["search_sources"])
    if "avatar_data_url" in preferences_data:
        preference_updates["avatar_data_url"] = _backup_checked(
            validate_avatar, backup_string(preferences_data["avatar_data_url"], "프로필 사진", maximum=15_000_000)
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
        item = backup_mapping(raw_media, "작품")
        ref = backup_string(item.get("ref"), "작품 참조", maximum=80, required=True)
        if ref in refs:
            raise ApiError(400, "backup_file_invalid")
        refs.add(ref)
        media_type = backup_string(item.get("media_type"), "작품 종류", maximum=20, required=True)
        if media_type not in {value for value, _ in MediaItem.MediaType.choices}:
            raise ApiError(400, "backup_file_invalid")
        title = backup_string(item.get("title"), "작품 제목", maximum=255, required=True)
        slug = backup_string(item.get("slug"), "작품 주소", maximum=280)
        provider = backup_string(item.get("primary_provider"), "제공자", maximum=80)
        provider_id = backup_string(item.get("primary_provider_id"), "제공자 ID", maximum=120)
        metadata = item.get("metadata", {})
        if not isinstance(metadata, dict):
            raise ApiError(400, "backup_file_invalid")

        media = None
        if provider and provider_id:
            media = MediaItem.objects.filter(
                primary_provider=provider,
                primary_provider_id=provider_id,
                media_type=media_type,
            ).first()
        elif slug:
            # Only a work without a provider ID is known by its address, or by the one it gave up, which a file
            # from before then still holds. A provider work that shares the address is a different work with
            # the same title.
            known = MediaItem.objects.filter(Q(primary_provider="") | Q(primary_provider_id=""), media_type=media_type)
            media = known.filter(slug=slug).first() or known.filter(previous_slugs__contains=[slug]).first()
        if media is None:
            media = MediaItem(
                media_type=media_type,
                title=title,
                slug=slug,
                previous_slugs=item["previous_slugs"],
                original_title=backup_string(item.get("original_title"), "원제", maximum=255),
                release_year=backup_integer(item.get("release_year"), "출시 연도", minimum=1, optional=True),
                poster_url=backup_string(item.get("poster_url"), "포스터 주소", maximum=2048),
                primary_provider=provider,
                primary_provider_id=provider_id,
                metadata=metadata,
            )
        restored.append((ref, item, media))

    new_works = [(item, media) for _, item, media in restored if media.pk is None]
    in_use = set(MediaItem.objects.filter(
        slug__in={media.slug for _, media in new_works if media.slug},
    ).values_list("slug", flat=True))
    # New works whose address is free keep it before any other new work picks a replacement.
    new_works.sort(key=lambda pair: not pair[1].slug or pair[1].slug in in_use)
    for item, media in new_works:
        try:
            media.full_clean(exclude=None if media.slug else {"slug"}, validate_unique=False, validate_constraints=False)
        except ValidationError as exc:
            raise ApiError(400, "backup_file_invalid") from exc
        _store_new_work(media)
        _save_original_timestamps(
            media,
            created_at=backup_datetime(item.get("created_at"), "작품 생성 시각"),
            updated_at=backup_datetime(item.get("updated_at"), "작품 수정 시각"),
        )

    media_by_ref: dict[str, MediaItem] = {}
    for ref, item, media in restored:
        MediaExternalId.claim_primary(media)
        external_ids = backup_list(item.get("external_ids", []), "외부 ID", maximum=500)
        for raw_external in external_ids:
            external = backup_mapping(raw_external, "외부 ID")
            external_provider = backup_string(external.get("provider"), "외부 제공자", maximum=80, required=True)
            external_provider_id = backup_string(external.get("provider_id"), "외부 제공자 ID", maximum=120, required=True)
            external_type = backup_string(external.get("media_type"), "외부 작품 종류", maximum=20, required=True)
            if external_type not in {value for value, _ in MediaItem.MediaType.choices}:
                raise ApiError(400, "backup_file_invalid")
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
    records = []
    for raw_tracking in tracking_data:
        item = backup_mapping(raw_tracking, "기록")
        media_ref = backup_string(item.get("media_ref"), "작품 참조", maximum=80, required=True)
        media = media_by_ref.get(media_ref)
        if media is None:
            raise ApiError(400, "backup_file_invalid")
        season_number, playthrough = backup_tracking_key(item)
        tracking_key = (media.pk, season_number, playthrough)
        if tracking_key in tracking_keys:
            raise ApiError(400, "backup_file_invalid")
        tracking_keys.add(tracking_key)
        records.append((item, media, season_number, playthrough))
    records = _fitting_records(records)
    tv_works = _settled_tv_works(records)

    series_by_media: dict[int, TrackingEntry] = {}
    series_progress: dict[int, str] = {}
    folded_events: dict[int, list] = {}
    # A work's latest playthrough restored, whose category its records take.
    latest_by_media: dict[int, TrackingEntry] = {}
    # A season is saved under its series, so the series records come first.
    for index, (item, media, season_number, playthrough) in sorted(enumerate(records), key=lambda pair: pair[1][2] is not None):
        is_tv = media.media_type == MediaItem.MediaType.TV
        values = backup_tracking_values(item, counts_its_own_total=not (is_tv and season_number is None))
        events = backup_list(item.get("events", []), "활동 기록", maximum=MAX_CHILD_RECORDS)
        if is_tv and season_number is None and index != tv_works[media.pk].kept:
            folded_events.setdefault(media.pk, []).extend(events)
            continue
        if is_tv and season_number is None:
            entry = series_entry(user, media) or TrackingEntry(user=user, media=media)
        else:
            entry = TrackingEntry.objects.filter(
                user=user,
                media=media,
                season_number=season_number,
                playthrough=playthrough,
            ).first() or TrackingEntry(user=user, media=media, season_number=season_number, playthrough=playthrough)
        for field, value in values.items():
            setattr(entry, field, value)
        if is_tv and season_number is not None:
            if media.pk not in series_by_media:
                series_by_media[media.pk] = _series_for_seasons(user, media, records, tv_works[media.pk])
            entry.parent_entry = series_by_media[media.pk]
        try:
            entry.full_clean(validate_unique=False, validate_constraints=False)
        except ValidationError as exc:
            raise ApiError(400, "backup_file_invalid") from exc
        entry.save()
        if entry.kind == TrackingEntry.Kind.WORK and (
            media.pk not in latest_by_media or entry.playthrough > latest_by_media[media.pk].playthrough
        ):
            latest_by_media[media.pk] = entry
        if is_tv and season_number is None:
            series_by_media[media.pk] = entry
            series_progress[media.pk] = str(item.get("series_progress") or "")
        _save_original_timestamps(
            entry,
            created_at=(
                tv_works[media.pk].added_at if entry.kind == TrackingEntry.Kind.TV_SERIES
                else backup_datetime(item.get("created_at"), "기록 생성 시각")
            ),
            updated_at=backup_datetime(item.get("updated_at"), "기록 수정 시각"),
        )

        # Watches are a TV season's; any a backup holds elsewhere go, as migration 0066 removes stored ones.
        watches = backup_list(item.get("episode_watches", []), "에피소드 기록", maximum=MAX_CHILD_RECORDS)
        if entry.kind != TrackingEntry.Kind.TV_SEASON:
            watches = []
        entry.episode_watches.all().delete()
        entry.events.all().delete()
        for raw_watch in watches:
            watch = backup_mapping(raw_watch, "에피소드 기록")
            watched_at_unknown = backup_boolean(watch.get("watched_at_unknown", False), "시청 날짜 상태")
            watched_at = backup_datetime(watch.get("watched_at"), "시청 시각")
            if watched_at_unknown == (watched_at is not None):
                raise ApiError(400, "backup_file_invalid")
            episode_watch = EpisodeWatch.objects.create(
                entry=entry,
                episode_number=backup_integer(watch.get("episode_number"), "에피소드 번호", minimum=1),
                provider_episode_id=backup_string(watch.get("provider_episode_id"), "에피소드 ID", maximum=120),
                watched_at=watched_at,
                watched_at_unknown=watched_at_unknown,
            )
            _save_original_timestamps(
                episode_watch,
                created_at=backup_datetime(watch.get("created_at"), "시청 기록 생성 시각"),
                updated_at=backup_datetime(watch.get("updated_at"), "시청 기록 수정 시각"),
            )
            watch_count += 1
        event_count += _restore_events(entry, events, document.version.version, season_made=entry.kind == TrackingEntry.Kind.TV_SERIES)

    for media_id, series in series_by_media.items():
        event_count += _restore_events(series, folded_events.get(media_id, []), document.version.version, season_made=True)
        restore_series_counts(series, series_progress=series_progress.get(media_id, ""))
    # A work's records share one category, as changing it in the app sets all of them: a TV work's series record
    # decides, any other work's latest playthrough the backup restored.
    for media_id, entry in {**latest_by_media, **series_by_media}.items():
        TrackingEntry.objects.filter(user=user, media_id=media_id).exclude(library_category=entry.library_category).update(
            library_category=entry.library_category
        )

    for raw_list in media_list_data:
        item = backup_mapping(raw_list, "리스트")
        title = backup_string(item.get("title"), "리스트 제목", maximum=160, required=True)
        description = backup_string(item.get("description"), "리스트 설명", maximum=10_000)
        backup_id = backup_uuid(item.get("backup_id"), "리스트 백업 식별자")
        kind, rules = backup_list_kind_and_rules(item)
        raw_items = backup_list(item.get("items", []), "리스트 작품", maximum=MAX_MEDIA_LIST_ITEMS)
        list_media: list[MediaItem] = []
        list_media_ids: set[int] = set()
        for raw_list_item in raw_items:
            list_item = backup_mapping(raw_list_item, "리스트 작품")
            media_ref = backup_string(list_item.get("media_ref"), "리스트 작품 참조", maximum=80, required=True)
            media = media_by_ref.get(media_ref)
            if media is None:
                raise ApiError(400, "backup_file_invalid")
            if media.id in list_media_ids:
                raise ApiError(400, "backup_file_invalid")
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
            created_at=backup_datetime(item.get("created_at"), "리스트 생성 시각"),
            updated_at=backup_datetime(item.get("updated_at"), "리스트 수정 시각"),
        )

    # List sections name lists by backup ID, so they are read once the lists exist.
    if "home_sections" in preferences_data:
        preferences.home_sections = _backup_checked(
            validate_home_sections, restored_home_sections(preferences_data["home_sections"], user)
        )
        preferences.save(update_fields=["home_sections", "updated_at"])

    return {
        "media_count": len(media_by_ref),
        "tracking_count": len(tracking_data),
        "episode_watch_count": watch_count,
        "event_count": event_count,
    }


def _fitting_records(records):
    """The records as kinds fit them: a season number on a work without seasons, which the importer of the time
    kept, makes the playthrough `legacy_tv_records` gives it. It follows from the file alone, so restoring the same
    file again restores onto the same record."""
    works: dict[int, list[OldRecord]] = {}
    for index, (item, media, season_number, playthrough) in enumerate(records):
        if media.media_type != MediaItem.MediaType.TV:
            works.setdefault(media.pk, []).append(OldRecord(index, season_number, playthrough, str(item.get("status"))))
    playthroughs: dict[int, int] = {}
    for work in works.values():
        playthroughs.update(settle_other_work(work))
    return [
        ({**item, "season_title": "", "season_poster_url": ""}, media, None, playthroughs[index])
        if index in playthroughs else (item, media, season_number, playthrough)
        for index, (item, media, season_number, playthrough) in enumerate(records)
    ]


def _settled_tv_works(records) -> dict[int, SettledSeries]:
    """Each TV work's records settled as migration 0066 settles stored ones (`legacy_tv_records`), named by their
    place in `records`. A season was under the series record of its parent playthrough, which a backup from before
    that was written names by the season's own."""
    series: dict[tuple[int, int], int] = {
        (media.pk, playthrough): index
        for index, (_, media, season_number, playthrough) in enumerate(records)
        if media.media_type == MediaItem.MediaType.TV and season_number is None
    }
    works: dict[int, list[OldRecord]] = {}
    for index, (item, media, season_number, playthrough) in enumerate(records):
        if media.media_type != MediaItem.MediaType.TV:
            continue
        parent = None
        if season_number is not None:
            parent_playthrough = backup_integer(item.get("parent_playthrough") or playthrough, "상위 기록 회차", minimum=1)
            parent = series.get((media.pk, parent_playthrough))
        works.setdefault(media.pk, []).append(OldRecord(
            index, season_number, playthrough, str(item.get("status")), parent,
            backup_datetime(item.get("created_at"), "기록 생성 시각"),
            backup_datetime(item.get("updated_at"), "기록 수정 시각"),
        ))
    return {media_pk: settle_tv_work(work) for media_pk, work in works.items()}


def _series_for_seasons(user, media: MediaItem, records, settled: SettledSeries) -> TrackingEntry:
    """The series record a work's seasons go under when its backup holds none: the one stored, else one made from
    the season `settled` names, as migration 0066 makes one."""
    series = series_entry(user, media)
    if series is not None:
        return series
    season = records[settled.made_from][0]
    series = TrackingEntry.objects.create(
        user=user, media=media, **series_values(backup_tracking_values(season, counts_its_own_total=False)),
    )
    _save_original_timestamps(series, created_at=settled.added_at, updated_at=settled.updated_at)
    return series


def _restore_events(entry: TrackingEntry, events: list, version: int, *, season_made: bool = False) -> int:
    """A record's events with their times and who made them. A backup from before events kept that gives it as
    migration 0068 does for stored ones (`legacy_event_origin`); there, on a TV series record, a creation the user
    did not make was a season's, as when each season started a series record, so it is marked as the season's like
    the changes it copied."""
    for raw_event in events:
        kind, event_payload, origin = backup_event(raw_event, version)
        if origin is None:
            source = str(event_payload.get("source") or "")
            if season_made and kind == "created":
                event_payload = {**event_payload, "source": series_creation_source(source)}
            origin = legacy_event_origin(entry.kind, str(event_payload.get("source") or ""))
        tracking_event = TrackingEvent.objects.create(entry=entry, kind=kind, payload=event_payload, origin=origin)
        occurred_at = backup_datetime(raw_event.get("occurred_at"), "활동 시각")
        if occurred_at is not None:
            TrackingEvent.objects.filter(pk=tracking_event.pk).update(occurred_at=occurred_at)
    return len(events)
