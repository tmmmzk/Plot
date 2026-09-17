from __future__ import annotations

import re
from typing import Any
from urllib.parse import parse_qs, quote, urlencode, urlparse

from django.core.exceptions import ValidationError
from django.core.validators import validate_email

from .models import NotificationChannel

DISCORD_WEBHOOK_HOSTS = {
    "canary.discord.com",
    "discord.com",
    "discordapp.com",
    "ptb.discord.com",
}
DISCORD_WEBHOOK_PATH = re.compile(r"^/api(?:/v\d+)?/webhooks/(\d+)/([A-Za-z0-9._-]+)/*$")
SLACK_WEBHOOK_PATH = re.compile(r"^/services/([A-Za-z0-9_-]+)/([A-Za-z0-9_-]+)/([A-Za-z0-9_-]+)/*$")
GOOGLE_CHAT_WEBHOOK_PATH = re.compile(r"^/v1/spaces/([A-Za-z0-9_-]+)/messages/*$")
TELEGRAM_BOT_TOKEN = re.compile(r"^\d+:[A-Za-z0-9_-]{20,}$")
TELEGRAM_CHAT_ID = re.compile(r"^-?\d+(?::-?\d+)?$")
NTFY_TOPIC = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
GOTIFY_TOKEN = re.compile(r"^[^\s/]{1,255}$")
PUSHOVER_KEY = re.compile(r"^[A-Za-z0-9]{30}$")
PUSHBULLET_TOKEN = re.compile(r"^[^\s/]{20,255}$")
SMTP_HOST = re.compile(r"^(?:localhost|[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?)$")
EMAIL_SECURITY_MODES = {"starttls", "ssl", "none"}
LEGACY_APPRISE_URL_SCHEMAS = {
    NotificationChannel.Provider.APPRISE_API: {"apprise", "apprises"},
    NotificationChannel.Provider.BARK: {"bark", "barks"},
    NotificationChannel.Provider.CHANIFY: {"chanify"},
    NotificationChannel.Provider.GUILDED: {"guilded"},
    NotificationChannel.Provider.HOME_ASSISTANT: {"hassio", "hassios"},
    NotificationChannel.Provider.IFTTT: {"ifttt"},
    NotificationChannel.Provider.MATRIX: {"matrix", "matrixs"},
    NotificationChannel.Provider.ROCKET_CHAT: {"rocket", "rockets"},
    NotificationChannel.Provider.SYNOLOGY_CHAT: {"synology", "synologys"},
    NotificationChannel.Provider.WEBEX: {"webex", "wxteams"},
}
FRIENDLY_APPRISE_PROVIDERS = frozenset(LEGACY_APPRISE_URL_SCHEMAS)
APPRISE_PUBLIC_FIELDS = {
    NotificationChannel.Provider.APPRISE_API: (("server_url",), ("token",)),
    NotificationChannel.Provider.BARK: (("server_url",), ("device_key",)),
    NotificationChannel.Provider.CHANIFY: ((), ("token",)),
    NotificationChannel.Provider.GUILDED: ((), ("webhook_url",)),
    NotificationChannel.Provider.HOME_ASSISTANT: (("server_url", "target"), ("access_token",)),
    NotificationChannel.Provider.IFTTT: (("event",), ("webhook_key",)),
    NotificationChannel.Provider.MATRIX: (("server_url", "room"), ("access_token",)),
    NotificationChannel.Provider.ROCKET_CHAT: ((), ("webhook_url",)),
    NotificationChannel.Provider.SYNOLOGY_CHAT: (("server_url",), ("token",)),
    NotificationChannel.Provider.WEBEX: (("room_id",), ("access_token",)),
}
APPRISE_API_TOKEN = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
CHANIFY_TOKEN = re.compile(r"^[A-Za-z0-9._-]{1,512}$")
HOME_ASSISTANT_TOKEN = re.compile(
    r"^(?:[0-9a-f]{8}\.[0-9a-f]{64}|[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$",
    re.IGNORECASE,
)
HOME_ASSISTANT_TARGET = re.compile(r"^[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.,-]+)?$")
IFTTT_VALUE = re.compile(r"^[A-Za-z0-9_-]{1,255}$")
MATRIX_ROOM = re.compile(r"^[!#][^\s/]{1,254}$")
SIMPLE_SECRET = re.compile(r"^[^\s/]{1,2048}$")
GUILDED_WEBHOOK_PATH = re.compile(r"^/webhooks/([-0-9a-f]+)/([A-Za-z0-9_-]+)/*$", re.IGNORECASE)
ROCKET_CHAT_WEBHOOK_PATH = re.compile(r"^/hooks/([A-Za-z0-9]+)/([A-Za-z0-9]+)/*$")


class NotificationConfigurationError(ValueError):
    pass


def _text(config: dict[str, Any], key: str, maximum: int, *, fallback: str = "") -> str:
    value = config.get(key, fallback)
    if value is None:
        value = fallback
    if not isinstance(value, str):
        raise NotificationConfigurationError(f"{key} 값이 올바르지 않습니다")
    value = value.strip()
    if len(value) > maximum:
        raise NotificationConfigurationError(f"{key} 값이 너무 깁니다")
    return value


def _email(value: str, label: str) -> str:
    try:
        validate_email(value)
    except ValidationError as exc:
        raise NotificationConfigurationError(f"{label} 주소가 올바르지 않습니다") from exc
    return value


def _server_url(value: str, label: str, *, allow_path: bool = False) -> str:
    parsed = urlparse(value)
    try:
        port = parsed.port
    except ValueError as exc:
        raise NotificationConfigurationError(f"{label} 주소가 올바르지 않습니다") from exc
    hostname = parsed.hostname or ""
    path = parsed.path.rstrip("/")
    if (
        parsed.scheme not in {"http", "https"}
        or not hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
        or any(character.isspace() for character in hostname)
        or (path and not allow_path)
        or any(segment in {".", ".."} for segment in path.split("/"))
    ):
        raise NotificationConfigurationError(f"{label} 주소가 올바르지 않습니다")
    normalized_host = f"[{hostname}]" if ":" in hostname else hostname.lower()
    netloc = f"{normalized_host}:{port}" if port is not None else normalized_host
    return f"{parsed.scheme}://{netloc}{path}"


def _apprise_query(**extra: str) -> str:
    return urlencode({**extra, "overflow": "truncate", "cto": "5", "rto": "10"})


def _destination_label(service: str, destination: str) -> str:
    prefix = f"{service} · "
    return f"{prefix}{destination[:160 - len(prefix)]}"


def _legacy_apprise_service_config(provider: str, config: dict[str, Any]) -> tuple[dict[str, str], str]:
    service_url = _text(config, "service_url", 4_096)
    if urlparse(service_url).scheme.lower() not in LEGACY_APPRISE_URL_SCHEMAS[provider]:
        raise NotificationConfigurationError("선택한 전송 수단과 Apprise URL이 일치하지 않습니다")
    _validate_apprise_service_url(service_url)
    label = NotificationChannel.Provider(provider).label
    return {"service_url": service_url}, _destination_label(label, "Apprise")


def _validate_apprise_service_url(service_url: str) -> None:
    try:
        import apprise

        service = apprise.Apprise.instantiate(service_url)
    except Exception as exc:
        raise NotificationConfigurationError("Apprise URL이 올바르지 않습니다") from exc
    if service is None:
        raise NotificationConfigurationError("Apprise URL이 올바르지 않습니다")


def _apprise_server_parts(server_url: str, *, insecure: str, secure: str) -> tuple[str, str, str]:
    parsed = urlparse(server_url)
    return (secure if parsed.scheme == "https" else insecure, parsed.netloc, parsed.path.rstrip("/"))


def _friendly_apprise_url(provider: str, config: dict[str, str]) -> str:
    query = _apprise_query()
    if provider == NotificationChannel.Provider.APPRISE_API:
        scheme, host, path = _apprise_server_parts(config["server_url"], insecure="apprise", secure="apprises")
        return f"{scheme}://{host}{path}/{quote(config['token'], safe='')}/?{query}"
    if provider == NotificationChannel.Provider.BARK:
        scheme, host, _path = _apprise_server_parts(config["server_url"], insecure="bark", secure="barks")
        return f"{scheme}://{host}/{quote(config['device_key'], safe='')}?{query}"
    if provider == NotificationChannel.Provider.CHANIFY:
        return f"chanify://{quote(config['token'], safe='')}/?{query}"
    if provider == NotificationChannel.Provider.GUILDED:
        match = GUILDED_WEBHOOK_PATH.fullmatch(urlparse(config["webhook_url"]).path)
        if not match:
            raise NotificationConfigurationError("저장된 Guilded 연결 정보가 올바르지 않습니다")
        webhook_id, webhook_token = match.groups()
        return f"guilded://{webhook_id}/{webhook_token}/?{query}"
    if provider == NotificationChannel.Provider.HOME_ASSISTANT:
        scheme, host, _path = _apprise_server_parts(config["server_url"], insecure="hassio", secure="hassios")
        target = f"/{quote(config['target'], safe='')}" if config["target"] else ""
        return f"{scheme}://{host}/{quote(config['access_token'], safe='')}{target}/?{query}"
    if provider == NotificationChannel.Provider.IFTTT:
        return f"ifttt://{quote(config['webhook_key'], safe='')}@{quote(config['event'], safe='')}/?{query}"
    if provider == NotificationChannel.Provider.MATRIX:
        scheme, host, _path = _apprise_server_parts(config["server_url"], insecure="matrix", secure="matrixs")
        matrix_query = _apprise_query(e2ee="no")
        return (
            f"{scheme}://{quote(config['access_token'], safe='')}@{host}/"
            f"{quote(config['room'], safe='')}?{matrix_query}"
        )
    if provider == NotificationChannel.Provider.ROCKET_CHAT:
        parsed = urlparse(config["webhook_url"])
        match = ROCKET_CHAT_WEBHOOK_PATH.fullmatch(parsed.path)
        if not match:
            raise NotificationConfigurationError("저장된 Rocket.Chat 연결 정보가 올바르지 않습니다")
        webhook = quote("/".join(match.groups()), safe="")
        scheme = "rockets" if parsed.scheme == "https" else "rocket"
        return f"{scheme}://{webhook}@{parsed.netloc}/?{query}"
    if provider == NotificationChannel.Provider.SYNOLOGY_CHAT:
        scheme, host, path = _apprise_server_parts(config["server_url"], insecure="synology", secure="synologys")
        return f"{scheme}://{host}/{quote(config['token'], safe='')}{path}/?{query}"
    if provider == NotificationChannel.Provider.WEBEX:
        webex_query = _apprise_query(mode="bot")
        return (
            f"wxteams://{quote(config['access_token'], safe='')}/"
            f"{quote(config['room_id'], safe='')}/?{webex_query}"
        )
    raise NotificationConfigurationError("지원하지 않는 알림 제공자입니다")


def _friendly_apprise_service_config(provider: str, config: dict[str, Any]) -> tuple[dict[str, str], str]:
    if provider == NotificationChannel.Provider.APPRISE_API:
        server_url = _server_url(_text(config, "server_url", 2_048), "Apprise API 서버", allow_path=True)
        token = _text(config, "token", 128)
        if not APPRISE_API_TOKEN.fullmatch(token):
            raise NotificationConfigurationError("Apprise API 설정 키가 올바르지 않습니다")
        normalized = {"server_url": server_url, "token": token}
        label = _destination_label("Apprise API", str(urlparse(server_url).hostname))
    elif provider == NotificationChannel.Provider.BARK:
        server_url = _server_url(_text(config, "server_url", 2_048), "Bark 서버")
        device_key = _text(config, "device_key", 255)
        if not SIMPLE_SECRET.fullmatch(device_key):
            raise NotificationConfigurationError("Bark 기기 키가 올바르지 않습니다")
        normalized = {"server_url": server_url, "device_key": device_key}
        label = _destination_label("Bark", f"…{device_key[-6:]}")
    elif provider == NotificationChannel.Provider.CHANIFY:
        token = _text(config, "token", 512)
        if not CHANIFY_TOKEN.fullmatch(token):
            raise NotificationConfigurationError("Chanify 토큰이 올바르지 않습니다")
        normalized = {"token": token}
        label = _destination_label("Chanify", f"…{token[-6:]}")
    elif provider == NotificationChannel.Provider.GUILDED:
        webhook_url = _server_url(_text(config, "webhook_url", 2_048), "Guilded 웹훅", allow_path=True)
        parsed = urlparse(webhook_url)
        match = GUILDED_WEBHOOK_PATH.fullmatch(parsed.path)
        if parsed.scheme != "https" or parsed.hostname not in {"guilded.gg", "media.guilded.gg"} or not match:
            raise NotificationConfigurationError("Guilded 웹훅 주소가 올바르지 않습니다")
        webhook_id, webhook_token = match.groups()
        normalized = {"webhook_url": f"https://media.guilded.gg/webhooks/{webhook_id}/{webhook_token}"}
        label = _destination_label("Guilded", f"…{webhook_id[-6:]}")
    elif provider == NotificationChannel.Provider.HOME_ASSISTANT:
        server_url = _server_url(_text(config, "server_url", 2_048), "Home Assistant 서버")
        access_token = _text(config, "access_token", 2_048)
        target = _text(config, "target", 255)
        if not HOME_ASSISTANT_TOKEN.fullmatch(access_token):
            raise NotificationConfigurationError("Home Assistant 장기 액세스 토큰이 올바르지 않습니다")
        if target and not HOME_ASSISTANT_TARGET.fullmatch(target):
            raise NotificationConfigurationError("Home Assistant 전송 대상이 올바르지 않습니다")
        normalized = {"server_url": server_url, "access_token": access_token, "target": target}
        label = _destination_label("Home Assistant", target or str(urlparse(server_url).hostname))
    elif provider == NotificationChannel.Provider.IFTTT:
        webhook_key = _text(config, "webhook_key", 255)
        event = _text(config, "event", 255)
        if not IFTTT_VALUE.fullmatch(webhook_key):
            raise NotificationConfigurationError("IFTTT 웹훅 키가 올바르지 않습니다")
        if not IFTTT_VALUE.fullmatch(event):
            raise NotificationConfigurationError("IFTTT 이벤트 이름이 올바르지 않습니다")
        normalized = {"webhook_key": webhook_key, "event": event}
        label = _destination_label("IFTTT", event)
    elif provider == NotificationChannel.Provider.MATRIX:
        server_url = _server_url(_text(config, "server_url", 2_048), "Matrix 홈서버")
        access_token = _text(config, "access_token", 2_048)
        room = _text(config, "room", 255)
        if not SIMPLE_SECRET.fullmatch(access_token):
            raise NotificationConfigurationError("Matrix 액세스 토큰이 올바르지 않습니다")
        if not MATRIX_ROOM.fullmatch(room):
            raise NotificationConfigurationError("Matrix 룸 ID 또는 별칭이 올바르지 않습니다")
        normalized = {"server_url": server_url, "access_token": access_token, "room": room}
        label = _destination_label("Matrix", room)
    elif provider == NotificationChannel.Provider.ROCKET_CHAT:
        webhook_url = _server_url(_text(config, "webhook_url", 2_048), "Rocket.Chat 웹훅", allow_path=True)
        parsed = urlparse(webhook_url)
        match = ROCKET_CHAT_WEBHOOK_PATH.fullmatch(parsed.path)
        if not match:
            raise NotificationConfigurationError("Rocket.Chat 수신 웹훅 주소가 올바르지 않습니다")
        normalized = {"webhook_url": webhook_url}
        label = _destination_label("Rocket.Chat", str(parsed.hostname))
    elif provider == NotificationChannel.Provider.SYNOLOGY_CHAT:
        server_url = _server_url(_text(config, "server_url", 2_048), "Synology Chat 서버", allow_path=True)
        token = _text(config, "token", 2_048)
        if not SIMPLE_SECRET.fullmatch(token):
            raise NotificationConfigurationError("Synology Chat 웹훅 토큰이 올바르지 않습니다")
        normalized = {"server_url": server_url, "token": token}
        label = _destination_label("Synology Chat", str(urlparse(server_url).hostname))
    elif provider == NotificationChannel.Provider.WEBEX:
        access_token = _text(config, "access_token", 2_048)
        room_id = _text(config, "room_id", 512)
        if not SIMPLE_SECRET.fullmatch(access_token):
            raise NotificationConfigurationError("Webex 봇 액세스 토큰이 올바르지 않습니다")
        if not SIMPLE_SECRET.fullmatch(room_id):
            raise NotificationConfigurationError("Webex 룸 ID가 올바르지 않습니다")
        normalized = {"access_token": access_token, "room_id": room_id}
        label = _destination_label("Webex", f"…{room_id[-6:]}")
    else:
        raise NotificationConfigurationError("지원하지 않는 알림 제공자입니다")

    _validate_apprise_service_url(_friendly_apprise_url(provider, normalized))
    return normalized, label


def validate_channel_config(
    provider: str,
    config: dict[str, Any],
    *,
    current: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], str]:
    if not isinstance(config, dict):
        raise NotificationConfigurationError("알림 연결 정보가 올바르지 않습니다")
    updates = {key: value for key, value in config.items() if value is not None and value != ""}
    merged = {**(current or {}), **updates}

    if provider == NotificationChannel.Provider.DISCORD:
        webhook_url = _text(merged, "webhook_url", 2_048)
        parsed = urlparse(webhook_url)
        match = DISCORD_WEBHOOK_PATH.fullmatch(parsed.path)
        if parsed.scheme != "https" or (parsed.hostname or "").lower() not in DISCORD_WEBHOOK_HOSTS or not match:
            raise NotificationConfigurationError("Discord 웹훅 주소가 올바르지 않습니다")
        webhook_id, webhook_token = match.groups()
        if len(webhook_token) < 20:
            raise NotificationConfigurationError("Discord 웹훅 주소가 올바르지 않습니다")
        normalized = {"webhook_url": f"https://discord.com/api/webhooks/{webhook_id}/{webhook_token}"}
        return normalized, f"Discord 웹훅 · …{webhook_id[-4:]}"

    if provider == NotificationChannel.Provider.TELEGRAM:
        bot_token = _text(merged, "bot_token", 200)
        chat_id = _text(merged, "chat_id", 100)
        if not TELEGRAM_BOT_TOKEN.fullmatch(bot_token):
            raise NotificationConfigurationError("Telegram 봇 토큰이 올바르지 않습니다")
        if not TELEGRAM_CHAT_ID.fullmatch(chat_id):
            raise NotificationConfigurationError("Telegram 채팅 ID가 올바르지 않습니다")
        return {"bot_token": bot_token, "chat_id": chat_id}, f"Telegram · …{chat_id[-6:]}"

    if provider == NotificationChannel.Provider.NTFY:
        server_url = _server_url(_text(merged, "server_url", 2_048), "ntfy 서버")
        topic = _text(merged, "topic", 64)
        token = _text(merged, "token", 512)
        if not NTFY_TOPIC.fullmatch(topic):
            raise NotificationConfigurationError("ntfy 토픽은 영문, 숫자, 밑줄, 하이픈으로 입력해 주세요")
        return {"server_url": server_url, "topic": topic, "token": token}, f"ntfy · {topic}"

    if provider == NotificationChannel.Provider.SLACK:
        webhook_url = _text(merged, "webhook_url", 2_048)
        parsed = urlparse(webhook_url)
        match = SLACK_WEBHOOK_PATH.fullmatch(parsed.path)
        if parsed.scheme != "https" or (parsed.hostname or "").lower() != "hooks.slack.com" or not match:
            raise NotificationConfigurationError("Slack 웹훅 주소가 올바르지 않습니다")
        token_a, token_b, token_c = match.groups()
        normalized = f"https://hooks.slack.com/services/{token_a}/{token_b}/{token_c}"
        return {"webhook_url": normalized}, f"Slack · …{token_c[-6:]}"

    if provider == NotificationChannel.Provider.GOOGLE_CHAT:
        webhook_url = _text(merged, "webhook_url", 2_048)
        parsed = urlparse(webhook_url)
        match = GOOGLE_CHAT_WEBHOOK_PATH.fullmatch(parsed.path)
        query = parse_qs(parsed.query, keep_blank_values=True)
        if (
            parsed.scheme != "https"
            or (parsed.hostname or "").lower() != "chat.googleapis.com"
            or not match
            or set(query) != {"key", "token"}
            or any(len(values) != 1 or not values[0] for values in query.values())
        ):
            raise NotificationConfigurationError("Google Chat 웹훅 주소가 올바르지 않습니다")
        workspace = match.group(1)
        key = query["key"][0]
        token = query["token"][0]
        normalized = f"https://chat.googleapis.com/v1/spaces/{workspace}/messages?{urlencode({'key': key, 'token': token})}"
        return {"webhook_url": normalized}, f"Google Chat · {workspace}"

    if provider == NotificationChannel.Provider.MATTERMOST:
        webhook_url = _server_url(_text(merged, "webhook_url", 2_048), "Mattermost 웹훅", allow_path=True)
        parsed = urlparse(webhook_url)
        segments = [segment for segment in parsed.path.split("/") if segment]
        if len(segments) < 2 or segments[-2] != "hooks" or not GOTIFY_TOKEN.fullmatch(segments[-1]):
            raise NotificationConfigurationError("Mattermost 웹훅 주소가 올바르지 않습니다")
        return {"webhook_url": webhook_url}, f"Mattermost · {parsed.hostname}"

    if provider == NotificationChannel.Provider.GOTIFY:
        server_url = _server_url(_text(merged, "server_url", 2_048), "Gotify 서버", allow_path=True)
        token = _text(merged, "token", 255)
        if not GOTIFY_TOKEN.fullmatch(token):
            raise NotificationConfigurationError("Gotify 애플리케이션 토큰이 올바르지 않습니다")
        return {"server_url": server_url, "token": token}, f"Gotify · {urlparse(server_url).hostname}"

    if provider == NotificationChannel.Provider.PUSHOVER:
        user_key = _text(merged, "user_key", 30)
        app_token = _text(merged, "app_token", 30)
        if not PUSHOVER_KEY.fullmatch(user_key):
            raise NotificationConfigurationError("Pushover 사용자 키가 올바르지 않습니다")
        if not PUSHOVER_KEY.fullmatch(app_token):
            raise NotificationConfigurationError("Pushover 애플리케이션 토큰이 올바르지 않습니다")
        return {"user_key": user_key, "app_token": app_token}, f"Pushover · …{user_key[-6:]}"

    if provider == NotificationChannel.Provider.PUSHBULLET:
        token = _text(merged, "token", 255)
        if not PUSHBULLET_TOKEN.fullmatch(token):
            raise NotificationConfigurationError("Pushbullet 액세스 토큰이 올바르지 않습니다")
        return {"token": token}, "Pushbullet · 모든 기기"

    if provider == NotificationChannel.Provider.APPRISE:
        service_url = _text(merged, "service_url", 4_096)
        _validate_apprise_service_url(service_url)
        service = urlparse(service_url).scheme.lower()
        return {"service_url": service_url}, _destination_label("Apprise URL", service)

    if provider in FRIENDLY_APPRISE_PROVIDERS:
        if set(merged) == {"service_url"}:
            return _legacy_apprise_service_config(provider, merged)
        return _friendly_apprise_service_config(provider, merged)

    if provider == NotificationChannel.Provider.EMAIL:
        smtp_host = _text(merged, "smtp_host", 253)
        if not SMTP_HOST.fullmatch(smtp_host) or ".." in smtp_host:
            raise NotificationConfigurationError("SMTP 서버 주소가 올바르지 않습니다")
        try:
            smtp_port = int(merged.get("smtp_port", 587))
        except (TypeError, ValueError) as exc:
            raise NotificationConfigurationError("SMTP 포트가 올바르지 않습니다") from exc
        if not 1 <= smtp_port <= 65_535:
            raise NotificationConfigurationError("SMTP 포트가 올바르지 않습니다")
        security = _text(merged, "security", 20, fallback="starttls")
        if security not in EMAIL_SECURITY_MODES:
            raise NotificationConfigurationError("SMTP 보안 방식이 올바르지 않습니다")
        username = _text(merged, "username", 320)
        password = _text(merged, "password", 1_024)
        from_email = _email(_text(merged, "from_email", 320), "보내는 이메일")
        to_email = _email(_text(merged, "to_email", 320), "받는 이메일")
        if bool(username) != bool(password):
            raise NotificationConfigurationError("SMTP 사용자 이름과 비밀번호를 함께 입력해 주세요")
        normalized = {
            "smtp_host": smtp_host.lower(),
            "smtp_port": smtp_port,
            "security": security,
            "username": username,
            "password": password,
            "from_email": from_email,
            "to_email": to_email,
        }
        return normalized, f"Email · {to_email}"

    raise NotificationConfigurationError("지원하지 않는 알림 제공자입니다")


def public_channel_settings(channel: NotificationChannel) -> dict[str, Any]:
    config = channel.get_config()
    if channel.provider == NotificationChannel.Provider.DISCORD:
        return {"webhook_configured": bool(config.get("webhook_url"))}
    if channel.provider == NotificationChannel.Provider.TELEGRAM:
        return {
            "bot_token_configured": bool(config.get("bot_token")),
            "chat_id": str(config.get("chat_id") or ""),
        }
    if channel.provider == NotificationChannel.Provider.NTFY:
        return {
            "server_url": str(config.get("server_url") or ""),
            "topic": str(config.get("topic") or ""),
            "token_configured": bool(config.get("token")),
        }
    if channel.provider == NotificationChannel.Provider.SLACK:
        return {"webhook_configured": bool(config.get("webhook_url"))}
    if channel.provider in {NotificationChannel.Provider.GOOGLE_CHAT, NotificationChannel.Provider.MATTERMOST}:
        return {"webhook_configured": bool(config.get("webhook_url"))}
    if channel.provider == NotificationChannel.Provider.GOTIFY:
        return {
            "server_url": str(config.get("server_url") or ""),
            "token_configured": bool(config.get("token")),
        }
    if channel.provider == NotificationChannel.Provider.PUSHOVER:
        return {
            "user_key_configured": bool(config.get("user_key")),
            "app_token_configured": bool(config.get("app_token")),
        }
    if channel.provider == NotificationChannel.Provider.PUSHBULLET:
        return {"token_configured": bool(config.get("token"))}
    if channel.provider == NotificationChannel.Provider.APPRISE:
        return {"service_url_configured": bool(config.get("service_url"))}
    if channel.provider in FRIENDLY_APPRISE_PROVIDERS:
        if config.get("service_url"):
            return {"service_url_configured": True}
        visible_fields, secret_fields = APPRISE_PUBLIC_FIELDS[channel.provider]
        settings = {key: str(config.get(key) or "") for key in visible_fields}
        settings.update({f"{key}_configured": bool(config.get(key)) for key in secret_fields})
        return settings
    if channel.provider == NotificationChannel.Provider.EMAIL:
        return {
            "smtp_host": str(config.get("smtp_host") or ""),
            "smtp_port": int(config.get("smtp_port") or 587),
            "security": str(config.get("security") or "starttls"),
            "username": str(config.get("username") or ""),
            "password_configured": bool(config.get("password")),
            "from_email": str(config.get("from_email") or ""),
            "to_email": str(config.get("to_email") or ""),
        }
    return {}


def build_apprise_url(channel: NotificationChannel) -> str:
    config = channel.get_config()
    if channel.provider == NotificationChannel.Provider.DISCORD:
        parsed = urlparse(str(config.get("webhook_url") or ""))
        match = DISCORD_WEBHOOK_PATH.fullmatch(parsed.path)
        if not match:
            raise NotificationConfigurationError("저장된 Discord 연결 정보가 올바르지 않습니다")
        webhook_id, webhook_token = match.groups()
        return f"discord://{webhook_id}/{webhook_token}/?overflow=truncate&cto=5&rto=10"

    if channel.provider == NotificationChannel.Provider.TELEGRAM:
        bot_token = str(config.get("bot_token") or "")
        chat_id = str(config.get("chat_id") or "")
        if not TELEGRAM_BOT_TOKEN.fullmatch(bot_token) or not TELEGRAM_CHAT_ID.fullmatch(chat_id):
            raise NotificationConfigurationError("저장된 Telegram 연결 정보가 올바르지 않습니다")
        return f"tgram://{bot_token}/{quote(chat_id, safe='-:')}/?overflow=truncate&cto=5&rto=10"

    if channel.provider == NotificationChannel.Provider.NTFY:
        validated, _ = validate_channel_config(channel.provider, config)
        parsed = urlparse(validated["server_url"])
        schema = "ntfys" if parsed.scheme == "https" else "ntfy"
        auth = f"{quote(validated['token'], safe='')}@" if validated["token"] else ""
        auth_query = {"auth": "token"} if validated["token"] else {}
        return (
            f"{schema}://{auth}{parsed.netloc}/{quote(validated['topic'], safe='')}"
            f"?{_apprise_query(**auth_query)}"
        )

    if channel.provider == NotificationChannel.Provider.SLACK:
        validated, _ = validate_channel_config(channel.provider, config)
        match = SLACK_WEBHOOK_PATH.fullmatch(urlparse(validated["webhook_url"]).path)
        if not match:
            raise NotificationConfigurationError("저장된 Slack 연결 정보가 올바르지 않습니다")
        token_a, token_b, token_c = match.groups()
        return f"slack://{token_a}/{token_b}/{token_c}/?{_apprise_query()}"

    if channel.provider == NotificationChannel.Provider.GOOGLE_CHAT:
        validated, _ = validate_channel_config(channel.provider, config)
        parsed = urlparse(validated["webhook_url"])
        match = GOOGLE_CHAT_WEBHOOK_PATH.fullmatch(parsed.path)
        if not match:
            raise NotificationConfigurationError("저장된 Google Chat 연결 정보가 올바르지 않습니다")
        query = parse_qs(parsed.query)
        return (
            f"gchat://{match.group(1)}/{quote(query['key'][0], safe='')}/{quote(query['token'][0], safe='')}"
            f"/?{_apprise_query()}"
        )

    if channel.provider == NotificationChannel.Provider.MATTERMOST:
        validated, _ = validate_channel_config(channel.provider, config)
        parsed = urlparse(validated["webhook_url"])
        segments = [segment for segment in parsed.path.split("/") if segment]
        token = segments[-1]
        base_path = "/".join(quote(segment, safe="") for segment in segments[:-2])
        target = f"/{base_path}" if base_path else ""
        schema = "mmosts" if parsed.scheme == "https" else "mmost"
        return f"{schema}://{parsed.netloc}{target}/{quote(token, safe='')}/?{_apprise_query()}"

    if channel.provider == NotificationChannel.Provider.GOTIFY:
        validated, _ = validate_channel_config(channel.provider, config)
        parsed = urlparse(validated["server_url"])
        schema = "gotifys" if parsed.scheme == "https" else "gotify"
        base_path = parsed.path.rstrip("/")
        return (
            f"{schema}://{parsed.netloc}{base_path}/{quote(validated['token'], safe='')}"
            f"/?{_apprise_query()}"
        )

    if channel.provider == NotificationChannel.Provider.PUSHOVER:
        validated, _ = validate_channel_config(channel.provider, config)
        return (
            f"pover://{validated['user_key']}@{validated['app_token']}/"
            f"?{_apprise_query()}"
        )

    if channel.provider == NotificationChannel.Provider.PUSHBULLET:
        validated, _ = validate_channel_config(channel.provider, config)
        return f"pbul://{quote(validated['token'], safe='')}/?{_apprise_query()}"

    if channel.provider == NotificationChannel.Provider.APPRISE:
        validated, _ = validate_channel_config(channel.provider, config)
        return validated["service_url"]

    if channel.provider in FRIENDLY_APPRISE_PROVIDERS:
        validated, _ = validate_channel_config(channel.provider, config)
        if validated.get("service_url"):
            return validated["service_url"]
        return _friendly_apprise_url(channel.provider, validated)

    if channel.provider == NotificationChannel.Provider.EMAIL:
        validated, _ = validate_channel_config(channel.provider, config)
        scheme = "mailto" if validated["security"] == "none" else "mailtos"
        params = {
            "smtp": validated["smtp_host"],
            "from": validated["from_email"],
            "to": validated["to_email"],
            "overflow": "truncate",
            "cto": "5",
            "rto": "10",
        }
        if validated["username"]:
            params["user"] = validated["username"]
            params["pass"] = validated["password"]
        if validated["security"] == "ssl":
            params["mode"] = "ssl"
        query = urlencode(params)
        return f"{scheme}://{validated['smtp_host']}:{validated['smtp_port']}?{query}"

    raise NotificationConfigurationError("지원하지 않는 알림 제공자입니다")
