from __future__ import annotations

import logging

import httpx

from .config import NotificationConfigurationError, build_apprise_url, validate_channel_config
from .models import NotificationChannel

logger = logging.getLogger(__name__)


def send_notification(
    channel: NotificationChannel,
    *,
    title: str,
    body: str,
    image_url: str = "",
) -> tuple[bool, str]:
    try:
        if channel.provider == NotificationChannel.Provider.DISCORD:
            return send_discord_webhook(channel, title=title, body=body, image_url=image_url)
        if channel.provider == NotificationChannel.Provider.SLACK:
            return send_slack_webhook(channel, title=title, body=body, image_url=image_url)
        if channel.provider == NotificationChannel.Provider.NTFY:
            return send_ntfy_notification(channel, title=title, body=body, image_url=image_url)
        target_url = build_apprise_url(channel)
        return send_apprise_url(target_url, title=title, body=body)
    except NotificationConfigurationError as exc:
        return False, str(exc)
    except Exception:
        logger.exception("Notification delivery failed for channel %s", channel.pk)
        return False, "알림을 전송하지 못했습니다"


def send_discord_webhook(
    channel: NotificationChannel,
    *,
    title: str,
    body: str,
    image_url: str = "",
) -> tuple[bool, str]:
    config, _label = validate_channel_config(channel.provider, channel.get_config())
    embed = {
        "title": title[:256],
        "description": body[:4_096],
        "color": 0x4D63D8,
    }
    if image_url.startswith(("https://", "http://")):
        embed["thumbnail"] = {"url": image_url}
    response = httpx.post(
        config["webhook_url"],
        json={"allowed_mentions": {"parse": []}, "embeds": [embed]},
        timeout=10.0,
    )
    if 200 <= response.status_code < 300:
        return True, ""
    return False, "Discord가 알림 전송을 거부했습니다"


def _slack_markdown(value: str) -> str:
    escaped = value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return escaped.replace("**", "*")


def send_slack_webhook(
    channel: NotificationChannel,
    *,
    title: str,
    body: str,
    image_url: str = "",
) -> tuple[bool, str]:
    config, _label = validate_channel_config(channel.provider, channel.get_config())
    section = {
        "type": "section",
        "text": {"type": "mrkdwn", "text": _slack_markdown(body)[:3_000]},
    }
    if image_url.startswith(("https://", "http://")):
        section["accessory"] = {
            "type": "image",
            "image_url": image_url,
            "alt_text": title[:2_000],
        }
    response = httpx.post(
        config["webhook_url"],
        json={
            "text": title[:4_000],
            "blocks": [
                {"type": "header", "text": {"type": "plain_text", "text": title[:150]}},
                section,
            ],
        },
        timeout=10.0,
    )
    if 200 <= response.status_code < 300:
        return True, ""
    return False, "Slack이 알림 전송을 거부했습니다"


def send_ntfy_notification(
    channel: NotificationChannel,
    *,
    title: str,
    body: str,
    image_url: str = "",
) -> tuple[bool, str]:
    config, _label = validate_channel_config(channel.provider, channel.get_config())
    payload = {
        "topic": config["topic"],
        "title": title,
        "message": body,
        "markdown": True,
    }
    if image_url.startswith(("https://", "http://")):
        payload["attach"] = image_url
    headers = {"Authorization": f"Bearer {config['token']}"} if config["token"] else None
    response = httpx.post(config["server_url"], json=payload, headers=headers, timeout=10.0)
    if 200 <= response.status_code < 300:
        return True, ""
    return False, "ntfy가 알림 전송을 거부했습니다"


def send_apprise_url(target_url: str, *, title: str, body: str) -> tuple[bool, str]:
    import apprise

    client = apprise.Apprise()
    if not client.add(target_url):
        return False, "알림 연결 정보를 불러오지 못했습니다"
    if client.notify(title=title, body=body, body_format=apprise.NotifyFormat.MARKDOWN):
        return True, ""
    return False, "알림 제공자가 전송을 거부했습니다"


def send_test_notification(channel: NotificationChannel) -> tuple[bool, str]:
    return send_notification(
        channel,
        title="Plot 알림 테스트",
        body="이 메시지가 보이면 알림 채널이 정상적으로 연결되었습니다.",
    )
