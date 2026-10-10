from __future__ import annotations

import math
import uuid
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any

from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime
from ninja.errors import HttpError
from pydantic import ValidationError

from apps.media.contributors import migrate_contributors
from apps.media.details import migrate_details
from apps.media.credits import migrate_credits
from apps.media.titles import migrate_titles
from apps.media.publication import migrate_publication
from apps.media.models import TrackingEntry
from apps.media.smart_lists import SmartListRuleError, validate_rules
from apps.media.tracking import ACTIVITY_KIND_BY_FIELD
from apps.media.tracking_state import (
    MAX_NOTES_LENGTH,
    MAX_PROGRESS,
    MAX_REPEATS,
    normalize_notes,
    normalize_progress,
    normalize_score,
    normalize_total,
    validate_date_range,
)

DATA_EXPORT_FORMAT = "plot-data-export"
DATA_EXPORT_VERSION = 2
MAX_MEDIA_ITEMS = 50_000
MAX_TRACKING_ENTRIES = 100_000
MAX_CHILD_RECORDS = 250_000
MAX_MEDIA_LISTS = 10_000
MAX_MEDIA_LIST_ITEMS = 500


@dataclass(frozen=True)
class BackupFormatVersion:
    name: str
    version: int


CURRENT_BACKUP_FORMAT = BackupFormatVersion(DATA_EXPORT_FORMAT, DATA_EXPORT_VERSION)


@dataclass(frozen=True)
class BackupDocument:
    version: BackupFormatVersion
    preferences: dict[str, Any]
    media: list[Any]
    trackings: list[Any]
    media_lists: list[Any]


def _mapping(value: Any, label: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise HttpError(400, f"{label} 형식이 올바르지 않습니다")
    return value

def _list_kind_and_rules(item: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    kind = item.get("kind", "manual")
    if kind == "manual":
        return kind, {}
    if kind != "smart":
        raise HttpError(400, "리스트 종류가 올바르지 않습니다")
    try:
        return kind, validate_rules(item.get("rules"))
    except SmartListRuleError as exc:
        raise HttpError(400, f"스마트 리스트 조건이 올바르지 않습니다: {exc}") from exc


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
    try:
        parsed = parse_date(value) if isinstance(value, str) else None
    except (TypeError, ValueError):
        parsed = None
    if parsed is None:
        raise HttpError(400, f"{label} 값이 올바르지 않습니다")
    return parsed

def _datetime(value: Any, label: str):
    if value is None or value == "":
        return None
    try:
        parsed = parse_datetime(value) if isinstance(value, str) else None
    except (TypeError, ValueError):
        parsed = None
    if parsed is None:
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


def _checked(label: str, rule, *args):
    """Run an app tracking rule and report its failure in the backup's own wording."""
    try:
        return rule(*args)
    except HttpError as exc:
        raise HttpError(400, f"{label} 값이 올바르지 않습니다") from exc


def backup_tracking_key(item: dict[str, Any]) -> tuple[int | None, int]:
    """Season number and playthrough of a backup record. Season 0 holds specials, as in the app."""
    season_number = _integer(item.get("season_number"), "시즌 번호", minimum=0, optional=True)
    playthrough = _integer(item.get("playthrough", 1), "회차", minimum=1)
    return season_number, playthrough


def backup_tracking_values(item: dict[str, Any]) -> dict[str, Any]:
    """Tracking fields of a backup record, held to the rules the app applies when saving.

    Values the app rejects (score range, date order, total, notes length) are rejected; values it
    quietly adjusts (completed progress, progress beyond the total, score precision) are adjusted the
    same way. Automatic dates and activity events are not applied, so a restore keeps the recorded
    history as it was.
    """
    status = _string(item.get("status"), "상태", maximum=20, required=True)
    if status not in TrackingEntry.Status.values:
        raise HttpError(400, "기록 상태가 올바르지 않습니다")
    total = _checked("전체 분량", normalize_total, _integer(item.get("total"), "전체 분량", minimum=0, optional=True))
    score = _decimal(item.get("score"), "평점", optional=True)
    repeats = _integer(item.get("repeats", 1), "반복 횟수", minimum=1)
    if repeats > MAX_REPEATS:
        raise HttpError(400, "반복 횟수 값이 올바르지 않습니다")
    progress = _decimal(item.get("progress", 0), "진행도")
    if status == TrackingEntry.Status.COMPLETED and total is not None:
        # Same as apply_status_invariants: a completed record has covered its whole total.
        progress = Decimal(total)
    started_on = _date(item.get("started_on"), "시작 날짜")
    finished_on = _date(item.get("finished_on"), "종료 날짜")
    _checked("시작 날짜와 종료 날짜", validate_date_range, started_on, finished_on)
    return {
        "status": status,
        "library_category": _string(item.get("library_category"), "보관 분류", maximum=20),
        "season_title": _string(item.get("season_title"), "시즌 제목", maximum=255),
        "season_poster_url": _string(item.get("season_poster_url"), "시즌 포스터 주소", maximum=2048),
        "total": total,
        "progress": _checked("진행도", normalize_progress, progress, total),
        "score": None if score is None else _checked("평점", normalize_score, float(score)),
        "repeats": repeats,
        "started_on": started_on,
        "finished_on": finished_on,
        "started_on_unknown": _boolean(item.get("started_on_unknown", False), "시작 날짜 상태"),
        "finished_on_unknown": _boolean(item.get("finished_on_unknown", False), "종료 날짜 상태"),
        "notes": _checked("메모", normalize_notes, _string(item.get("notes"), "메모", maximum=1_000_000)),
    }


def _event_number(minimum: int, maximum: int, *, whole: bool = False):
    def check(value: Any) -> bool:
        number = isinstance(value, int) or (isinstance(value, float) and not whole and math.isfinite(value))
        return number and not isinstance(value, bool) and minimum <= value <= maximum
    return check


def _event_date(value: Any) -> bool:
    return isinstance(value, str) and parse_date(value) is not None


# The values a record field takes in activity events, as the app saves them; None stands for no value.
EVENT_VALUE_RULES = {
    "status": lambda value: value in TrackingEntry.Status.values,
    "progress": _event_number(0, MAX_PROGRESS),
    "total": _event_number(0, MAX_PROGRESS, whole=True),
    "score": _event_number(0, 10),
    "repeats": _event_number(1, MAX_REPEATS, whole=True),
    "playthrough": _event_number(1, 2**31 - 1, whole=True),
    "started_on": _event_date,
    "finished_on": _event_date,
    "started_on_unknown": lambda value: isinstance(value, bool),
    "finished_on_unknown": lambda value: isinstance(value, bool),
    "notes": lambda value: isinstance(value, str) and len(value) <= MAX_NOTES_LENGTH,
}
FIELD_BY_ACTIVITY_KIND = {kind: field for field, kind in ACTIVITY_KIND_BY_FIELD.items()}


def _event_value(field: str, value: Any) -> Any:
    if value is not None and not EVENT_VALUE_RULES[field](value):
        raise HttpError(400, "활동 기록의 변경 값이 올바르지 않습니다")
    return value


def _plain(value: Any) -> Any:
    plain = value is None or isinstance(value, (str, int, bool)) or (isinstance(value, float) and math.isfinite(value))
    if not plain:
        raise HttpError(400, "활동 기록의 변경 값이 올바르지 않습니다")
    return value


def backup_event(event: Any) -> tuple[str, dict[str, Any]]:
    """A backup activity event's kind and payload, held to the shape the app saves.

    The values the app reads must be what it saves: a field's change holds that field's values before and
    after, and a record's creation holds the record it started with. Other keys are kept as plain values.
    """
    event = _mapping(event, "활동 기록")
    raw = _mapping(event.get("payload", {}), "활동 기록 내용")
    payload = {key: _plain(value) for key, value in raw.items() if key not in {"from", "to"}}
    kind = _string(event.get("kind"), "활동 종류", maximum=80, required=True)
    if kind == "created":
        if raw.get("from") is not None:
            raise HttpError(400, "활동 기록의 변경 값이 올바르지 않습니다")
        if "from" in raw:
            payload["from"] = None
        if "to" in raw:
            record = None if raw["to"] is None else _mapping(raw["to"], "활동 기록 내용")
            payload["to"] = record and {key: _event_value(key, value) if key in EVENT_VALUE_RULES else _plain(value) for key, value in record.items()}
        return kind, payload
    field = FIELD_BY_ACTIVITY_KIND.get(kind)
    if field is None or payload.get("field", field) != field:
        raise HttpError(400, "활동 기록 종류가 올바르지 않습니다")
    for key in ("from", "to"):
        if key in raw:
            payload[key] = _event_value(field, raw[key])
    for key in ("requested_delta", "applied_delta"):
        if key in payload and not _event_number(-MAX_PROGRESS, MAX_PROGRESS)(payload[key]):
            raise HttpError(400, "활동 기록의 변경 값이 올바르지 않습니다")
    return kind, payload


def validate_backup_document(payload: Any) -> BackupDocument:
    """Validate file shape and cross-record references before any database write."""
    root = _mapping(payload, "백업 파일")
    version = root.get("version")
    if (
        root.get("format") != CURRENT_BACKUP_FORMAT.name
        or isinstance(version, bool)
        or type(version) is not int
        or version not in {1, CURRENT_BACKUP_FORMAT.version}
    ):
        raise HttpError(400, "지원하지 않는 백업 파일입니다")

    media = _list(root.get("media"), "작품 데이터", maximum=MAX_MEDIA_ITEMS)
    trackings = _list(root.get("trackings"), "기록 데이터", maximum=MAX_TRACKING_ENTRIES)
    media_lists = _list(root.get("lists", []), "리스트 데이터", maximum=MAX_MEDIA_LISTS)
    preferences = _mapping(root.get("preferences", {}), "설정 데이터")

    converted_media = []
    media_refs: set[str] = set()
    for raw_media in media:
        item = _mapping(raw_media, "작품")
        ref = _string(item.get("ref"), "작품 참조", maximum=80, required=True)
        if ref in media_refs:
            raise HttpError(400, "작품 참조가 중복되었습니다")
        media_refs.add(ref)
        _datetime(item.get("created_at"), "작품 생성 시각")
        _datetime(item.get("updated_at"), "작품 수정 시각")
        _list(item.get("external_ids", []), "외부 ID", maximum=500)
        metadata = _mapping(item.get("metadata", {}), "작품 부가 정보")
        original_title = _string(item.get("original_title"), "원제", maximum=255)
        try:
            metadata = migrate_credits(str(item.get("primary_provider") or ""), str(item.get("media_type") or ""), metadata)
            metadata = migrate_contributors(str(item.get("primary_provider") or ""), str(item.get("media_type") or ""), metadata)
            metadata = migrate_details(str(item.get("primary_provider") or ""), str(item.get("media_type") or ""), metadata)
            original_title, metadata = migrate_titles(str(item.get("primary_provider") or ""), str(item.get("media_type") or ""), original_title, metadata)
            release_year, metadata = migrate_publication(str(item.get("primary_provider") or ""), str(item.get("media_type") or ""), str(item.get("primary_provider_id") or ""), item.get("release_year"), metadata)
        except (ValueError, ValidationError) as exc:
            raise HttpError(400, "지원하지 않는 작품 데이터 계약이거나 작품 정보가 올바르지 않습니다") from exc
        # An older backup's flat fields are facts now, and its rollback copies have no reader; nothing reads
        # either after the conversions above.
        metadata = {key: value for key, value in metadata.items() if key not in {"normalized", "legacy"}}
        converted_media.append({**item, "original_title": original_title, "release_year": release_year, "metadata": metadata})

    tracking_keys: set[tuple[str, int | None, int]] = set()
    for raw_tracking in trackings:
        item = _mapping(raw_tracking, "기록")
        media_ref = _string(item.get("media_ref"), "작품 참조", maximum=80, required=True)
        if media_ref not in media_refs:
            raise HttpError(400, "기록이 존재하지 않는 작품을 참조합니다")
        season, playthrough = backup_tracking_key(item)
        key = (media_ref, season, playthrough)
        if key in tracking_keys:
            raise HttpError(400, "같은 작품과 회차 기록이 중복되었습니다")
        tracking_keys.add(key)
        backup_tracking_values(item)
        _datetime(item.get("created_at"), "기록 생성 시각")
        _datetime(item.get("updated_at"), "기록 수정 시각")
        watches = _list(item.get("episode_watches", []), "에피소드 기록", maximum=MAX_CHILD_RECORDS)
        events = _list(item.get("events", []), "활동 기록", maximum=MAX_CHILD_RECORDS)
        for raw_watch in watches:
            watch = _mapping(raw_watch, "에피소드 기록")
            watched_at_unknown = _boolean(watch.get("watched_at_unknown", False), "시청 날짜 상태")
            watched_at = _datetime(watch.get("watched_at"), "시청 시각")
            if watched_at_unknown == (watched_at is not None):
                raise HttpError(400, "에피소드 시청 날짜 상태가 올바르지 않습니다")
            _datetime(watch.get("created_at"), "시청 기록 생성 시각")
            _datetime(watch.get("updated_at"), "시청 기록 수정 시각")
        for raw_event in events:
            backup_event(raw_event)
            _datetime(raw_event.get("occurred_at"), "활동 시각")

    for raw_list in media_lists:
        item = _mapping(raw_list, "리스트")
        _list_kind_and_rules(item)
        _uuid(item.get("backup_id"), "리스트 백업 식별자")
        _datetime(item.get("created_at"), "리스트 생성 시각")
        _datetime(item.get("updated_at"), "리스트 수정 시각")
        seen: set[str] = set()
        for raw_list_item in _list(item.get("items", []), "리스트 작품", maximum=MAX_MEDIA_LIST_ITEMS):
            list_item = _mapping(raw_list_item, "리스트 작품")
            media_ref = _string(list_item.get("media_ref"), "리스트 작품 참조", maximum=80, required=True)
            if media_ref not in media_refs:
                raise HttpError(400, "리스트가 존재하지 않는 작품을 참조합니다")
            if media_ref in seen:
                raise HttpError(400, "리스트 작품이 올바르지 않거나 중복되었습니다")
            seen.add(media_ref)

    return BackupDocument(BackupFormatVersion(DATA_EXPORT_FORMAT, version), preferences, converted_media, trackings, media_lists)
