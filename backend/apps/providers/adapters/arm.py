"""ARM (arm.haglund.dev), which tells one anime's IDs at other sites from its ID at one; it takes no key."""

from __future__ import annotations

from typing import Any

import httpx

from ..http_client import USER_AGENT

ARM_IDS_URL = "https://arm.haglund.dev/api/v2/ids"
ARM_TIMEOUT_SECONDS = 4


def fetch_arm_ids(source: str, source_id: str) -> dict[str, Any]:
    """The anime's IDs by ARM's site names, or {} when ARM does not know it (it answers null, not 404)."""
    with httpx.Client(timeout=ARM_TIMEOUT_SECONDS, follow_redirects=False, headers={"User-Agent": USER_AGENT}) as http:
        response = http.get(ARM_IDS_URL, params={"source": source, "id": source_id})
        response.raise_for_status()
    try:
        payload = response.json()
    except (TypeError, ValueError):
        return {}
    if not isinstance(payload, dict):
        return {}
    return {key: value for key, value in payload.items() if type(value) in {int, str} and value != ""}
