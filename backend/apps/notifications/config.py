from __future__ import annotations

import re
from collections.abc import Collection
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

Provider = NotificationChannel.Provider
# The config keys each provider accepts. Input with any other key is rejected, so a form field the server
# does not know fails loudly instead of being dropped.
CHANNEL_CONFIG_KEYS: dict[str, tuple[str, ...]] = {
    Provider.DISCORD: ("webhook_url",),
    Provider.TELEGRAM: ("bot_token", "chat_id"),
    Provider.EMAIL: ("smtp_host", "smtp_port", "security", "username", "password", "from_email", "to_email"),
    Provider.NTFY: ("server_url", "topic", "token"),
    Provider.SLACK: ("webhook_url",),
    Provider.GOOGLE_CHAT: ("webhook_url",),
    Provider.MATTERMOST: ("webhook_url",),
    Provider.GOTIFY: ("server_url", "token"),
    Provider.PUSHOVER: ("user_key", "app_token"),
    Provider.PUSHBULLET: ("token",),
    Provider.APPRISE_API: ("server_url", "token"),
    Provider.APPRISE: ("service_url",),
    Provider.BARK: ("server_url", "device_key"),
    Provider.CHANIFY: ("token",),
    Provider.GUILDED: ("webhook_url",),
    Provider.HOME_ASSISTANT: ("server_url", "access_token", "target"),
    Provider.IFTTT: ("webhook_key", "event"),
    Provider.MATRIX: ("server_url", "access_token", "room"),
    Provider.ROCKET_CHAT: ("webhook_url",),
    Provider.SYNOLOGY_CHAT: ("server_url", "token"),
    Provider.WEBEX: ("access_token", "room_id"),
}
# Keys holding a secret, or a URL with one in it. They never leave the server, and leaving one blank when
# editing a channel keeps what is stored.
SECRET_CONFIG_KEYS = frozenset({
    "access_token", "app_token", "bot_token", "device_key", "password", "service_url", "token", "user_key",
    "webhook_key", "webhook_url",
})
# Keys naming where and how a channel's secrets are sent: a server URL carries its scheme and port, and SMTP
# splits them into fields. A stored secret is only reused while these stay the same.
ADDRESS_CONFIG_KEYS = ("server_url", "smtp_host", "smtp_port", "security")
# Sent by Plot itself (see sender) so each message carries the work's poster as a thumbnail or attachment,
# and Discord never parses mentions from titles. Apprise can only attach its own icon or re-upload a
# downloaded file. Every other provider is sent through Apprise.
DIRECT_PROVIDERS = frozenset({Provider.DISCORD, Provider.SLACK, Provider.NTFY})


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


def _normalize(provider: str, config: dict[str, Any]) -> tuple[dict[str, Any], str]:
    """Check one provider's connection fields and return them normalized, with the destination label."""
    if provider == Provider.DISCORD:
        webhook_url = _text(config, "webhook_url", 2_048)
        parsed = urlparse(webhook_url)
        match = DISCORD_WEBHOOK_PATH.fullmatch(parsed.path)
        if parsed.scheme != "https" or (parsed.hostname or "").lower() not in DISCORD_WEBHOOK_HOSTS or not match:
            raise NotificationConfigurationError("Discord 웹훅 주소가 올바르지 않습니다")
        webhook_id, webhook_token = match.groups()
        if len(webhook_token) < 20:
            raise NotificationConfigurationError("Discord 웹훅 주소가 올바르지 않습니다")
        normalized = {"webhook_url": f"https://discord.com/api/webhooks/{webhook_id}/{webhook_token}"}
        return normalized, f"Discord 웹훅 · …{webhook_id[-4:]}"

    if provider == Provider.TELEGRAM:
        bot_token = _text(config, "bot_token", 200)
        chat_id = _text(config, "chat_id", 100)
        if not TELEGRAM_BOT_TOKEN.fullmatch(bot_token):
            raise NotificationConfigurationError("Telegram 봇 토큰이 올바르지 않습니다")
        if not TELEGRAM_CHAT_ID.fullmatch(chat_id):
            raise NotificationConfigurationError("Telegram 채팅 ID가 올바르지 않습니다")
        return {"bot_token": bot_token, "chat_id": chat_id}, f"Telegram · …{chat_id[-6:]}"

    if provider == Provider.NTFY:
        server_url = _server_url(_text(config, "server_url", 2_048), "ntfy 서버")
        topic = _text(config, "topic", 64)
        token = _text(config, "token", 512)
        if not NTFY_TOPIC.fullmatch(topic):
            raise NotificationConfigurationError("ntfy 토픽은 영문, 숫자, 밑줄, 하이픈으로 입력해 주세요")
        return {"server_url": server_url, "topic": topic, "token": token}, f"ntfy · {topic}"

    if provider == Provider.SLACK:
        webhook_url = _text(config, "webhook_url", 2_048)
        parsed = urlparse(webhook_url)
        match = SLACK_WEBHOOK_PATH.fullmatch(parsed.path)
        if parsed.scheme != "https" or (parsed.hostname or "").lower() != "hooks.slack.com" or not match:
            raise NotificationConfigurationError("Slack 웹훅 주소가 올바르지 않습니다")
        token_a, token_b, token_c = match.groups()
        normalized = f"https://hooks.slack.com/services/{token_a}/{token_b}/{token_c}"
        return {"webhook_url": normalized}, f"Slack · …{token_c[-6:]}"

    if provider == Provider.GOOGLE_CHAT:
        webhook_url = _text(config, "webhook_url", 2_048)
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

    if provider == Provider.MATTERMOST:
        webhook_url = _server_url(_text(config, "webhook_url", 2_048), "Mattermost 웹훅", allow_path=True)
        parsed = urlparse(webhook_url)
        segments = [segment for segment in parsed.path.split("/") if segment]
        if len(segments) < 2 or segments[-2] != "hooks" or not GOTIFY_TOKEN.fullmatch(segments[-1]):
            raise NotificationConfigurationError("Mattermost 웹훅 주소가 올바르지 않습니다")
        return {"webhook_url": webhook_url}, f"Mattermost · {parsed.hostname}"

    if provider == Provider.GOTIFY:
        server_url = _server_url(_text(config, "server_url", 2_048), "Gotify 서버", allow_path=True)
        token = _text(config, "token", 255)
        if not GOTIFY_TOKEN.fullmatch(token):
            raise NotificationConfigurationError("Gotify 애플리케이션 토큰이 올바르지 않습니다")
        return {"server_url": server_url, "token": token}, f"Gotify · {urlparse(server_url).hostname}"

    if provider == Provider.PUSHOVER:
        user_key = _text(config, "user_key", 30)
        app_token = _text(config, "app_token", 30)
        if not PUSHOVER_KEY.fullmatch(user_key):
            raise NotificationConfigurationError("Pushover 사용자 키가 올바르지 않습니다")
        if not PUSHOVER_KEY.fullmatch(app_token):
            raise NotificationConfigurationError("Pushover 애플리케이션 토큰이 올바르지 않습니다")
        return {"user_key": user_key, "app_token": app_token}, f"Pushover · …{user_key[-6:]}"

    if provider == Provider.PUSHBULLET:
        token = _text(config, "token", 255)
        if not PUSHBULLET_TOKEN.fullmatch(token):
            raise NotificationConfigurationError("Pushbullet 액세스 토큰이 올바르지 않습니다")
        return {"token": token}, "Pushbullet · 모든 기기"

    if provider == Provider.APPRISE:
        service_url = _text(config, "service_url", 4_096)
        return {"service_url": service_url}, _destination_label("Apprise URL", urlparse(service_url).scheme.lower())

    if provider == Provider.APPRISE_API:
        server_url = _server_url(_text(config, "server_url", 2_048), "Apprise API 서버", allow_path=True)
        token = _text(config, "token", 128)
        if not APPRISE_API_TOKEN.fullmatch(token):
            raise NotificationConfigurationError("Apprise API 설정 키가 올바르지 않습니다")
        return {"server_url": server_url, "token": token}, _destination_label("Apprise API", str(urlparse(server_url).hostname))

    if provider == Provider.BARK:
        server_url = _server_url(_text(config, "server_url", 2_048), "Bark 서버")
        device_key = _text(config, "device_key", 255)
        if not SIMPLE_SECRET.fullmatch(device_key):
            raise NotificationConfigurationError("Bark 기기 키가 올바르지 않습니다")
        return {"server_url": server_url, "device_key": device_key}, _destination_label("Bark", f"…{device_key[-6:]}")

    if provider == Provider.CHANIFY:
        token = _text(config, "token", 512)
        if not CHANIFY_TOKEN.fullmatch(token):
            raise NotificationConfigurationError("Chanify 토큰이 올바르지 않습니다")
        return {"token": token}, _destination_label("Chanify", f"…{token[-6:]}")

    if provider == Provider.GUILDED:
        webhook_url = _server_url(_text(config, "webhook_url", 2_048), "Guilded 웹훅", allow_path=True)
        parsed = urlparse(webhook_url)
        match = GUILDED_WEBHOOK_PATH.fullmatch(parsed.path)
        if parsed.scheme != "https" or parsed.hostname not in {"guilded.gg", "media.guilded.gg"} or not match:
            raise NotificationConfigurationError("Guilded 웹훅 주소가 올바르지 않습니다")
        webhook_id, webhook_token = match.groups()
        normalized = {"webhook_url": f"https://media.guilded.gg/webhooks/{webhook_id}/{webhook_token}"}
        return normalized, _destination_label("Guilded", f"…{webhook_id[-6:]}")

    if provider == Provider.HOME_ASSISTANT:
        server_url = _server_url(_text(config, "server_url", 2_048), "Home Assistant 서버")
        access_token = _text(config, "access_token", 2_048)
        target = _text(config, "target", 255)
        if not HOME_ASSISTANT_TOKEN.fullmatch(access_token):
            raise NotificationConfigurationError("Home Assistant 장기 액세스 토큰이 올바르지 않습니다")
        if target and not HOME_ASSISTANT_TARGET.fullmatch(target):
            raise NotificationConfigurationError("Home Assistant 전송 대상이 올바르지 않습니다")
        normalized = {"server_url": server_url, "access_token": access_token, "target": target}
        return normalized, _destination_label("Home Assistant", target or str(urlparse(server_url).hostname))

    if provider == Provider.IFTTT:
        webhook_key = _text(config, "webhook_key", 255)
        event = _text(config, "event", 255)
        if not IFTTT_VALUE.fullmatch(webhook_key):
            raise NotificationConfigurationError("IFTTT 웹훅 키가 올바르지 않습니다")
        if not IFTTT_VALUE.fullmatch(event):
            raise NotificationConfigurationError("IFTTT 이벤트 이름이 올바르지 않습니다")
        return {"webhook_key": webhook_key, "event": event}, _destination_label("IFTTT", event)

    if provider == Provider.MATRIX:
        server_url = _server_url(_text(config, "server_url", 2_048), "Matrix 홈서버")
        access_token = _text(config, "access_token", 2_048)
        room = _text(config, "room", 255)
        if not SIMPLE_SECRET.fullmatch(access_token):
            raise NotificationConfigurationError("Matrix 액세스 토큰이 올바르지 않습니다")
        if not MATRIX_ROOM.fullmatch(room):
            raise NotificationConfigurationError("Matrix 룸 ID 또는 별칭이 올바르지 않습니다")
        return {"server_url": server_url, "access_token": access_token, "room": room}, _destination_label("Matrix", room)

    if provider == Provider.ROCKET_CHAT:
        webhook_url = _server_url(_text(config, "webhook_url", 2_048), "Rocket.Chat 웹훅", allow_path=True)
        parsed = urlparse(webhook_url)
        if not ROCKET_CHAT_WEBHOOK_PATH.fullmatch(parsed.path):
            raise NotificationConfigurationError("Rocket.Chat 수신 웹훅 주소가 올바르지 않습니다")
        return {"webhook_url": webhook_url}, _destination_label("Rocket.Chat", str(parsed.hostname))

    if provider == Provider.SYNOLOGY_CHAT:
        server_url = _server_url(_text(config, "server_url", 2_048), "Synology Chat 서버", allow_path=True)
        token = _text(config, "token", 2_048)
        if not SIMPLE_SECRET.fullmatch(token):
            raise NotificationConfigurationError("Synology Chat 웹훅 토큰이 올바르지 않습니다")
        return {"server_url": server_url, "token": token}, _destination_label("Synology Chat", str(urlparse(server_url).hostname))

    if provider == Provider.WEBEX:
        access_token = _text(config, "access_token", 2_048)
        room_id = _text(config, "room_id", 512)
        if not SIMPLE_SECRET.fullmatch(access_token):
            raise NotificationConfigurationError("Webex 봇 액세스 토큰이 올바르지 않습니다")
        if not SIMPLE_SECRET.fullmatch(room_id):
            raise NotificationConfigurationError("Webex 룸 ID가 올바르지 않습니다")
        return {"access_token": access_token, "room_id": room_id}, _destination_label("Webex", f"…{room_id[-6:]}")

    if provider == Provider.EMAIL:
        smtp_host = _text(config, "smtp_host", 253)
        if not SMTP_HOST.fullmatch(smtp_host) or ".." in smtp_host:
            raise NotificationConfigurationError("SMTP 서버 주소가 올바르지 않습니다")
        try:
            smtp_port = int(config.get("smtp_port", 587))
        except (TypeError, ValueError) as exc:
            raise NotificationConfigurationError("SMTP 포트가 올바르지 않습니다") from exc
        if not 1 <= smtp_port <= 65_535:
            raise NotificationConfigurationError("SMTP 포트가 올바르지 않습니다")
        security = _text(config, "security", 20, fallback="starttls")
        if security not in EMAIL_SECURITY_MODES:
            raise NotificationConfigurationError("SMTP 보안 방식이 올바르지 않습니다")
        username = _text(config, "username", 320)
        password = _text(config, "password", 1_024)
        from_email = _email(_text(config, "from_email", 320), "보내는 이메일")
        to_email = _email(_text(config, "to_email", 320), "받는 이메일")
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


def _apprise_url(provider: str, config: dict[str, Any]) -> str:
    """The Apprise URL for a provider sent through Apprise, from its normalized config."""
    query = _apprise_query()
    if provider == Provider.APPRISE:
        return config["service_url"]

    if provider == Provider.TELEGRAM:
        return f"tgram://{config['bot_token']}/{quote(config['chat_id'], safe='-:')}/?{query}"

    if provider == Provider.GOOGLE_CHAT:
        parsed = urlparse(config["webhook_url"])
        workspace = GOOGLE_CHAT_WEBHOOK_PATH.fullmatch(parsed.path).group(1)
        values = parse_qs(parsed.query)
        return (
            f"gchat://{workspace}/{quote(values['key'][0], safe='')}/{quote(values['token'][0], safe='')}"
            f"/?{query}"
        )

    if provider == Provider.MATTERMOST:
        parsed = urlparse(config["webhook_url"])
        segments = [segment for segment in parsed.path.split("/") if segment]
        base_path = "/".join(quote(segment, safe="") for segment in segments[:-2])
        target = f"/{base_path}" if base_path else ""
        scheme = "mmosts" if parsed.scheme == "https" else "mmost"
        return f"{scheme}://{parsed.netloc}{target}/{quote(segments[-1], safe='')}/?{query}"

    if provider == Provider.GOTIFY:
        scheme, host, path = _apprise_server_parts(config["server_url"], insecure="gotify", secure="gotifys")
        return f"{scheme}://{host}{path}/{quote(config['token'], safe='')}/?{query}"

    if provider == Provider.PUSHOVER:
        return f"pover://{config['user_key']}@{config['app_token']}/?{query}"

    if provider == Provider.PUSHBULLET:
        return f"pbul://{quote(config['token'], safe='')}/?{query}"

    if provider == Provider.APPRISE_API:
        scheme, host, path = _apprise_server_parts(config["server_url"], insecure="apprise", secure="apprises")
        return f"{scheme}://{host}{path}/{quote(config['token'], safe='')}/?{query}"

    if provider == Provider.BARK:
        scheme, host, _path = _apprise_server_parts(config["server_url"], insecure="bark", secure="barks")
        return f"{scheme}://{host}/{quote(config['device_key'], safe='')}?{query}"

    if provider == Provider.CHANIFY:
        return f"chanify://{quote(config['token'], safe='')}/?{query}"

    if provider == Provider.GUILDED:
        webhook_id, webhook_token = GUILDED_WEBHOOK_PATH.fullmatch(urlparse(config["webhook_url"]).path).groups()
        return f"guilded://{webhook_id}/{webhook_token}/?{query}"

    if provider == Provider.HOME_ASSISTANT:
        scheme, host, _path = _apprise_server_parts(config["server_url"], insecure="hassio", secure="hassios")
        target = f"/{quote(config['target'], safe='')}" if config["target"] else ""
        return f"{scheme}://{host}/{quote(config['access_token'], safe='')}{target}/?{query}"

    if provider == Provider.IFTTT:
        return f"ifttt://{quote(config['webhook_key'], safe='')}@{quote(config['event'], safe='')}/?{query}"

    if provider == Provider.MATRIX:
        scheme, host, _path = _apprise_server_parts(config["server_url"], insecure="matrix", secure="matrixs")
        return (
            f"{scheme}://{quote(config['access_token'], safe='')}@{host}/"
            f"{quote(config['room'], safe='')}?{_apprise_query(e2ee='no')}"
        )

    if provider == Provider.ROCKET_CHAT:
        parsed = urlparse(config["webhook_url"])
        webhook = quote("/".join(ROCKET_CHAT_WEBHOOK_PATH.fullmatch(parsed.path).groups()), safe="")
        scheme = "rockets" if parsed.scheme == "https" else "rocket"
        return f"{scheme}://{webhook}@{parsed.netloc}/?{query}"

    if provider == Provider.SYNOLOGY_CHAT:
        scheme, host, path = _apprise_server_parts(config["server_url"], insecure="synology", secure="synologys")
        return f"{scheme}://{host}/{quote(config['token'], safe='')}{path}/?{query}"

    if provider == Provider.WEBEX:
        return (
            f"wxteams://{quote(config['access_token'], safe='')}/"
            f"{quote(config['room_id'], safe='')}/?{_apprise_query(mode='bot')}"
        )

    if provider == Provider.EMAIL:
        scheme = "mailto" if config["security"] == "none" else "mailtos"
        params = {"smtp": config["smtp_host"], "from": config["from_email"], "to": config["to_email"]}
        if config["username"]:
            params["user"] = config["username"]
            params["pass"] = config["password"]
        if config["security"] == "ssl":
            params["mode"] = "ssl"
        return f"{scheme}://{config['smtp_host']}:{config['smtp_port']}?{_apprise_query(**params)}"

    raise NotificationConfigurationError("지원하지 않는 알림 제공자입니다")


def validate_channel_config(provider: str, config: dict[str, Any]) -> tuple[dict[str, Any], str]:
    """Check connection input before it is stored. Blank values are left out."""
    if provider not in CHANNEL_CONFIG_KEYS:
        raise NotificationConfigurationError("지원하지 않는 알림 제공자입니다")
    if not isinstance(config, dict) or set(config) - set(CHANNEL_CONFIG_KEYS[provider]):
        raise NotificationConfigurationError("알림 연결 정보가 올바르지 않습니다")
    updates = {key: value for key, value in config.items() if value is not None and value != ""}
    normalized, label = _normalize(provider, updates)
    if provider not in DIRECT_PROVIDERS:
        _validate_apprise_service_url(_apprise_url(provider, normalized))
    return normalized, label


def edited_channel_config(
    channel: NotificationChannel, config: dict[str, Any], *, clear: Collection[str] = (),
) -> tuple[dict[str, Any], str]:
    """Check an edit of a channel's connection; a secret left blank keeps the stored one, unless it is in `clear`
    or the server changed, so a secret never goes to a server it was not entered for."""
    if not isinstance(config, dict) or not set(clear) <= SECRET_CONFIG_KEYS & set(CHANNEL_CONFIG_KEYS[channel.provider]):
        raise NotificationConfigurationError("알림 연결 정보가 올바르지 않습니다")
    stored = channel.get_config()
    kept = {
        key: value for key, value in stored.items()
        if key in SECRET_CONFIG_KEYS and key not in clear and config.get(key) in (None, "")
    }
    normalized, label = validate_channel_config(channel.provider, {**config, **kept})
    if not kept or all(normalized.get(key) == stored.get(key) for key in ADDRESS_CONFIG_KEYS):
        return normalized, label
    try:
        return validate_channel_config(channel.provider, config)
    except NotificationConfigurationError as exc:
        # It passed with the stored secrets, so only a blank one can fail it.
        raise NotificationConfigurationError("주소를 바꾸면 토큰이나 비밀번호를 다시 입력해 주세요") from exc


def public_channel_config(channel: NotificationChannel) -> tuple[dict[str, Any], list[str]]:
    """The stored connection fields that are safe to show, to fill the edit form, and the secrets that are set."""
    config = channel.get_config()
    public = {key: value for key, value in config.items() if key not in SECRET_CONFIG_KEYS}
    return public, sorted(key for key, value in config.items() if key in SECRET_CONFIG_KEYS and value)


def channel_config(channel: NotificationChannel) -> dict[str, Any]:
    """The channel's stored connection fields, checked again before sending."""
    return _normalize(channel.provider, channel.get_config())[0]


def build_apprise_url(channel: NotificationChannel) -> str:
    return _apprise_url(channel.provider, channel_config(channel))
