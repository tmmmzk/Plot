from __future__ import annotations

from datetime import datetime, time
from typing import Any

from django.core.cache import cache
from django.db import transaction
from django.utils import timezone
from ninja import Router, Schema
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.core.api_common import require_csrf
from apps.media.models import MediaItem, ReleaseEvent, TrackingEntry

from .config import NotificationConfigurationError, public_channel_settings, validate_channel_config
from .models import NotificationChannel, NotificationRule
from .sender import send_test_notification

router = Router(tags=["notifications"])
MAX_NOTIFICATION_CHANNELS = 10
MAX_NOTIFICATION_RULES = 30
MAX_EXCLUDED_MEDIA = 500
TEST_NOTIFICATION_COOLDOWN_SECONDS = 10
SUPPORTED_MEDIA_TYPES = {"movie", "tv", "anime", "manga", "game", "book"}
SUPPORTED_EVENT_KINDS = {value for value, _label in ReleaseEvent.Kind.choices}
SUPPORTED_TRACKING_STATUSES = {
    TrackingEntry.Status.PLANNED,
    TrackingEntry.Status.IN_PROGRESS,
    TrackingEntry.Status.COMPLETED,
}


class NotificationChannelCreateIn(Schema):
    name: str
    provider: str
    enabled: bool = True
    config: dict[str, Any]


class NotificationChannelPatchIn(Schema):
    name: str | None = None
    provider: str | None = None
    enabled: bool | None = None
    config: dict[str, Any] | None = None


class NotificationChannelOut(Schema):
    id: int
    name: str
    provider: str
    provider_label: str
    enabled: bool
    destination_label: str
    settings: dict[str, Any]
    rule_count: int
    last_tested_at: datetime | None
    last_test_success: bool | None
    last_error: str
    created_at: datetime
    updated_at: datetime


class NotificationRuleCreateIn(Schema):
    name: str
    channel_id: int
    enabled: bool = True
    delivery_mode: str = NotificationRule.DeliveryMode.BEFORE
    lead_minutes: int = 60
    include_date_only: bool = True
    date_only_time: time = time(9, 0)
    digest_time: time = time(9, 0)
    digest_days_ahead: int = 0
    media_types: list[str] = ["movie", "tv", "anime", "manga", "game", "book"]
    event_kinds: list[str] = ["episode", "release"]
    tracking_statuses: list[str] = ["planned", "in_progress"]
    excluded_media_ids: list[int] = []


class NotificationRulePatchIn(Schema):
    name: str | None = None
    channel_id: int | None = None
    enabled: bool | None = None
    delivery_mode: str | None = None
    lead_minutes: int | None = None
    include_date_only: bool | None = None
    date_only_time: time | None = None
    digest_time: time | None = None
    digest_days_ahead: int | None = None
    media_types: list[str] | None = None
    event_kinds: list[str] | None = None
    tracking_statuses: list[str] | None = None
    excluded_media_ids: list[int] | None = None


class NotificationRuleOut(Schema):
    id: int
    name: str
    channel_id: int
    channel_name: str
    enabled: bool
    delivery_mode: str
    delivery_mode_label: str
    lead_minutes: int
    include_date_only: bool
    date_only_time: str
    digest_time: str
    digest_days_ahead: int
    media_types: list[str]
    event_kinds: list[str]
    tracking_statuses: list[str]
    excluded_media_ids: list[int]
    created_at: datetime
    updated_at: datetime


class DeleteOut(Schema):
    ok: bool


def _name(value: Any, *, label: str) -> str:
    if not isinstance(value, str):
        raise HttpError(400, f"{label}이 올바르지 않습니다")
    name = value.strip()
    if not name or len(name) > 80:
        raise HttpError(400, f"{label}은 1~80자로 입력해 주세요")
    return name


def _provider(value: Any) -> str:
    allowed = {choice for choice, _ in NotificationChannel.Provider.choices}
    if value not in allowed:
        raise HttpError(400, "지원하지 않는 알림 제공자입니다")
    return value


def _delivery_mode(value: Any) -> str:
    allowed = {choice for choice, _ in NotificationRule.DeliveryMode.choices}
    if value not in allowed:
        raise HttpError(400, "지원하지 않는 알림 방식입니다")
    return value


def _lead_minutes(value: Any) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= 10_080:
        raise HttpError(400, "사전 알림은 일정 1주 전까지 설정할 수 있습니다")
    return value


def _digest_days_ahead(value: Any) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= 7:
        raise HttpError(400, "요약 대상 날짜는 0~7일 뒤로 설정할 수 있습니다")
    return value


def _choice_list(value: Any, allowed: set[str], *, label: str) -> list[str]:
    if not isinstance(value, list):
        raise HttpError(400, f"{label}이 올바르지 않습니다")
    normalized = list(dict.fromkeys(item for item in value if isinstance(item, str)))
    if not normalized or len(normalized) != len(value) or any(item not in allowed for item in normalized):
        raise HttpError(400, f"{label}을 하나 이상 올바르게 선택해 주세요")
    return normalized


def _excluded_media_ids(user, value: Any) -> list[int]:
    if not isinstance(value, list) or len(value) > MAX_EXCLUDED_MEDIA:
        raise HttpError(400, f"제외 작품은 최대 {MAX_EXCLUDED_MEDIA}개까지 설정할 수 있습니다")
    if any(not isinstance(media_id, int) or isinstance(media_id, bool) or media_id < 1 for media_id in value):
        raise HttpError(400, "제외 작품이 올바르지 않습니다")
    media_ids = list(dict.fromkeys(value))
    if not media_ids:
        return []
    owned_ids = set(
        TrackingEntry.objects.filter(
            user=user,
            season_number__isnull=True,
            media_id__in=media_ids,
            media__media_type__in=SUPPORTED_MEDIA_TYPES,
        ).values_list("media_id", flat=True)
    )
    if owned_ids != set(media_ids):
        raise HttpError(400, "라이브러리에 있는 지원 작품만 제외할 수 있습니다")
    return media_ids


def channel_payload(channel: NotificationChannel) -> dict[str, Any]:
    rule_count = getattr(channel, "rule_count", None)
    if rule_count is None:
        rule_count = channel.rules.count()
    return {
        "id": channel.id,
        "name": channel.name,
        "provider": channel.provider,
        "provider_label": channel.get_provider_display(),
        "enabled": channel.enabled,
        "destination_label": channel.destination_label,
        "settings": public_channel_settings(channel),
        "rule_count": rule_count,
        "last_tested_at": channel.last_tested_at,
        "last_test_success": channel.last_test_success,
        "last_error": channel.last_error,
        "created_at": channel.created_at,
        "updated_at": channel.updated_at,
    }


def rule_payload(rule: NotificationRule) -> dict[str, Any]:
    excluded_ids = getattr(rule, "excluded_media_id_list", None)
    if excluded_ids is None:
        excluded_ids = list(rule.excluded_media.order_by("id").values_list("id", flat=True))
    return {
        "id": rule.id,
        "name": rule.name,
        "channel_id": rule.channel_id,
        "channel_name": rule.channel.name,
        "enabled": rule.enabled,
        "delivery_mode": rule.delivery_mode,
        "delivery_mode_label": rule.get_delivery_mode_display(),
        "lead_minutes": rule.lead_minutes,
        "include_date_only": rule.include_date_only,
        "date_only_time": rule.date_only_time.strftime("%H:%M"),
        "digest_time": rule.digest_time.strftime("%H:%M"),
        "digest_days_ahead": rule.digest_days_ahead,
        "media_types": rule.media_types,
        "event_kinds": rule.event_kinds,
        "tracking_statuses": rule.tracking_statuses,
        "excluded_media_ids": excluded_ids,
        "created_at": rule.created_at,
        "updated_at": rule.updated_at,
    }


class NotificationEnabledIn(Schema):
    enabled: bool
    rule_id: int | None = None
    rule_patch: NotificationRulePatchIn | None = None


class NotificationEnabledOut(Schema):
    channel: NotificationChannelOut
    rule: NotificationRuleOut | None


@router.post("/channels/{channel_id}/enabled", response=NotificationEnabledOut, auth=django_auth)
def set_notification_enabled(request, channel_id: int, payload: NotificationEnabledIn):
    require_csrf(request)
    with transaction.atomic():
        channel = NotificationChannel.objects.select_for_update().filter(id=channel_id, user=request.user).first()
        if channel is None:
            raise HttpError(404, "알림 채널을 찾을 수 없습니다")
        rule = None
        if payload.rule_id is not None:
            rule = NotificationRule.objects.select_for_update().filter(id=payload.rule_id, channel=channel).first()
            if rule is None:
                raise HttpError(404, "알림 규칙을 찾을 수 없습니다")
        if payload.rule_patch is not None and rule is None:
            raise HttpError(400, "수정할 알림 규칙을 선택해 주세요")
        if channel.enabled != payload.enabled:
            channel.enabled = payload.enabled
            channel.save(update_fields=["enabled", "updated_at"])
        if rule is not None:
            values = payload.rule_patch.dict(exclude_unset=True) if payload.rule_patch is not None else {}
            if "channel_id" in values and values["channel_id"] != channel.id:
                raise HttpError(400, "알림 규칙의 채널은 함께 변경할 수 없습니다")
            values.pop("channel_id", None)
            values["enabled"] = payload.enabled
            _update_rule(rule, values, user=request.user)
        return {"channel": channel_payload(channel), "rule": rule_payload(rule) if rule else None}


def user_channel(request, channel_id: int) -> NotificationChannel:
    channel = NotificationChannel.objects.filter(pk=channel_id, user=request.user).first()
    if channel is None:
        raise HttpError(404, "알림 채널을 찾을 수 없습니다")
    return channel


def user_rule(request, rule_id: int) -> NotificationRule:
    rule = NotificationRule.objects.select_related("channel").filter(
        pk=rule_id,
        channel__user=request.user,
    ).first()
    if rule is None:
        raise HttpError(404, "알림 규칙을 찾을 수 없습니다")
    return rule


def create_default_rule(channel: NotificationChannel) -> NotificationRule:
    return NotificationRule.objects.create(
        channel=channel,
        name="기본 일정 알림",
        delivery_mode=NotificationRule.DeliveryMode.BEFORE,
        lead_minutes=60,
    )


@router.get("/channels", response=list[NotificationChannelOut], auth=django_auth)
def list_notification_channels(request):
    channels = NotificationChannel.objects.filter(user=request.user).prefetch_related("rules")
    for channel in channels:
        channel.rule_count = len(channel.rules.all())
    return [channel_payload(channel) for channel in channels]


@router.post("/channels", response=NotificationChannelOut, auth=django_auth)
def create_notification_channel(request, payload: NotificationChannelCreateIn):
    require_csrf(request)
    if NotificationChannel.objects.filter(user=request.user).count() >= MAX_NOTIFICATION_CHANNELS:
        raise HttpError(400, f"알림 채널은 최대 {MAX_NOTIFICATION_CHANNELS}개까지 만들 수 있습니다")
    provider = _provider(payload.provider)
    try:
        config, destination_label = validate_channel_config(provider, payload.config)
    except NotificationConfigurationError as exc:
        raise HttpError(400, str(exc)) from exc
    with transaction.atomic():
        channel = NotificationChannel(
            user=request.user,
            name=_name(payload.name, label="알림 채널 이름"),
            provider=provider,
            enabled=payload.enabled,
            destination_label=destination_label,
        )
        channel.set_config(config)
        channel.save()
        create_default_rule(channel)
    channel.rule_count = 1
    return channel_payload(channel)


@router.patch("/channels/{channel_id}", response=NotificationChannelOut, auth=django_auth)
def update_notification_channel(request, channel_id: int, payload: NotificationChannelPatchIn):
    require_csrf(request)
    channel = user_channel(request, channel_id)
    payload_data = payload.dict(exclude_unset=True)
    update_fields: list[str] = []
    # Only real changes are stored, so saving the same settings leaves `updated_at` (see delivery) alone.
    if "name" in payload_data:
        name = _name(payload_data["name"], label="알림 채널 이름")
        if name != channel.name:
            channel.name = name
            update_fields.append("name")
    if "enabled" in payload_data:
        if not isinstance(payload_data["enabled"], bool):
            raise HttpError(400, "알림 채널 활성화 값이 올바르지 않습니다")
        if payload_data["enabled"] != channel.enabled:
            channel.enabled = payload_data["enabled"]
            update_fields.append("enabled")

    provider = _provider(payload_data.get("provider", channel.provider))
    config_changed = "config" in payload_data or provider != channel.provider
    if config_changed:
        if "config" in payload_data and payload_data["config"] is None:
            raise HttpError(400, "알림 연결 정보가 올바르지 않습니다")
        current_config = channel.get_config() if provider == channel.provider else None
        try:
            config, destination_label = validate_channel_config(
                provider,
                payload_data.get("config") or {},
                current=current_config,
            )
        except NotificationConfigurationError as exc:
            raise HttpError(400, str(exc)) from exc
        # The stored config is encrypted afresh on every save, so compare what it decrypts to.
        config_changed = provider != channel.provider or config != current_config
    if config_changed:
        channel.provider = provider
        channel.destination_label = destination_label
        channel.set_config(config)
        channel.last_tested_at = None
        channel.last_test_success = None
        channel.last_error = ""
        update_fields.extend(
            [
                "provider",
                "destination_label",
                "encrypted_config",
                "last_tested_at",
                "last_test_success",
                "last_error",
            ]
        )
    if update_fields:
        channel.save(update_fields=[*dict.fromkeys(update_fields), "updated_at"])
    return channel_payload(channel)


@router.delete("/channels/{channel_id}", response=DeleteOut, auth=django_auth)
def delete_notification_channel(request, channel_id: int):
    require_csrf(request)
    user_channel(request, channel_id).delete()
    return {"ok": True}


@router.post("/channels/{channel_id}/test", response=NotificationChannelOut, auth=django_auth)
def test_notification_channel(request, channel_id: int):
    require_csrf(request)
    channel = user_channel(request, channel_id)
    rate_key = f"notification-test:{request.user.id}:{channel.id}"
    try:
        allowed = cache.add(rate_key, 1, timeout=TEST_NOTIFICATION_COOLDOWN_SECONDS)
    except Exception:
        allowed = True
    if not allowed:
        raise HttpError(429, "테스트 알림은 잠시 후 다시 보내 주세요")

    success, error = send_test_notification(channel)
    channel.last_tested_at = timezone.now()
    channel.last_test_success = success
    channel.last_error = "" if success else (error or "알림을 전송하지 못했습니다")[:255]
    # A test is not a settings change, so it must not hold back notifications that are already due.
    channel.save(update_fields=["last_tested_at", "last_test_success", "last_error"])
    if not success:
        raise HttpError(502, channel.last_error)
    return channel_payload(channel)


@router.get("/rules", response=list[NotificationRuleOut], auth=django_auth)
def list_notification_rules(request):
    rules = NotificationRule.objects.filter(channel__user=request.user).select_related("channel").prefetch_related("excluded_media")
    for rule in rules:
        rule.excluded_media_id_list = [media.id for media in rule.excluded_media.all()]
    return [rule_payload(rule) for rule in rules]


def _apply_rule_values(rule: NotificationRule, values: dict[str, Any], *, user) -> tuple[list[str], list[int] | None]:
    update_fields: list[str] = []
    excluded_ids: list[int] | None = None
    if "name" in values:
        rule.name = _name(values["name"], label="알림 규칙 이름")
        update_fields.append("name")
    if "channel_id" in values:
        rule.channel = NotificationChannel.objects.filter(pk=values["channel_id"], user=user).first()
        if rule.channel is None:
            raise HttpError(400, "알림 채널을 찾을 수 없습니다")
        update_fields.append("channel")
    if "enabled" in values:
        if not isinstance(values["enabled"], bool):
            raise HttpError(400, "알림 규칙 활성화 값이 올바르지 않습니다")
        rule.enabled = values["enabled"]
        update_fields.append("enabled")
    if "delivery_mode" in values:
        rule.delivery_mode = _delivery_mode(values["delivery_mode"])
        update_fields.append("delivery_mode")
    if "lead_minutes" in values:
        rule.lead_minutes = _lead_minutes(values["lead_minutes"])
        update_fields.append("lead_minutes")
    if "include_date_only" in values:
        if not isinstance(values["include_date_only"], bool):
            raise HttpError(400, "날짜 일정 포함 값이 올바르지 않습니다")
        rule.include_date_only = values["include_date_only"]
        update_fields.append("include_date_only")
    for field_name in ("date_only_time", "digest_time"):
        if field_name in values:
            if not isinstance(values[field_name], time):
                raise HttpError(400, "알림 시각이 올바르지 않습니다")
            setattr(rule, field_name, values[field_name])
            update_fields.append(field_name)
    if "digest_days_ahead" in values:
        rule.digest_days_ahead = _digest_days_ahead(values["digest_days_ahead"])
        update_fields.append("digest_days_ahead")
    if "media_types" in values:
        rule.media_types = _choice_list(values["media_types"], SUPPORTED_MEDIA_TYPES, label="작품 종류")
        update_fields.append("media_types")
    if "event_kinds" in values:
        rule.event_kinds = _choice_list(values["event_kinds"], SUPPORTED_EVENT_KINDS, label="일정 종류")
        update_fields.append("event_kinds")
    if "tracking_statuses" in values:
        rule.tracking_statuses = _choice_list(
            values["tracking_statuses"],
            SUPPORTED_TRACKING_STATUSES,
            label="추적 상태",
        )
        update_fields.append("tracking_statuses")
    if "excluded_media_ids" in values:
        excluded_ids = _excluded_media_ids(user, values["excluded_media_ids"])
    return update_fields, excluded_ids


def _update_rule(rule: NotificationRule, values: dict[str, Any], *, user) -> None:
    """Apply `values` to a saved rule and store only what actually changed.

    `updated_at` moves only on a real change: delivery holds back notifications that were already due
    before it, so saving the same settings again must not hold any back.
    """
    before = {field.attname: getattr(rule, field.attname) for field in rule._meta.concrete_fields}
    excluded_before = set(rule.excluded_media.values_list("id", flat=True))
    update_fields, excluded_ids = _apply_rule_values(rule, values, user=user)
    changed = [
        name for name in dict.fromkeys(update_fields)
        if getattr(rule, rule._meta.get_field(name).attname) != before[rule._meta.get_field(name).attname]
    ]
    # Changing only the excluded works is still a change that can widen what the rule sends.
    excluded_changed = excluded_ids is not None and set(excluded_ids) != excluded_before
    if changed or excluded_changed:
        rule.save(update_fields=[*changed, "updated_at"])
    if excluded_changed:
        rule.excluded_media.set(excluded_ids)


@router.post("/rules", response=NotificationRuleOut, auth=django_auth)
def create_notification_rule(request, payload: NotificationRuleCreateIn):
    require_csrf(request)
    if NotificationRule.objects.filter(channel__user=request.user).count() >= MAX_NOTIFICATION_RULES:
        raise HttpError(400, f"알림 규칙은 최대 {MAX_NOTIFICATION_RULES}개까지 만들 수 있습니다")
    values = payload.dict()
    rule = NotificationRule()
    update_fields, excluded_ids = _apply_rule_values(rule, values, user=request.user)
    if not rule.channel_id:
        raise HttpError(400, "알림 채널을 선택해 주세요")
    with transaction.atomic():
        rule.save(force_insert=True)
        if excluded_ids is not None:
            rule.excluded_media.set(excluded_ids)
    return rule_payload(rule)


@router.patch("/rules/{rule_id}", response=NotificationRuleOut, auth=django_auth)
def update_notification_rule(request, rule_id: int, payload: NotificationRulePatchIn):
    require_csrf(request)
    rule = user_rule(request, rule_id)
    with transaction.atomic():
        _update_rule(rule, payload.dict(exclude_unset=True), user=request.user)
    return rule_payload(rule)


@router.delete("/rules/{rule_id}", response=DeleteOut, auth=django_auth)
def delete_notification_rule(request, rule_id: int):
    require_csrf(request)
    user_rule(request, rule_id).delete()
    return {"ok": True}
