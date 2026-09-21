import base64
import binascii
import io
import re
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError
from ninja.errors import HttpError

AVATAR_INPUT_MAX_BYTES = 10 * 1024 * 1024
AVATAR_INPUT_MAX_PIXELS = 40_000_000
AVATAR_OUTPUT_SIZE = 256
AVATAR_FORMATS = {"JPEG", "PNG", "WEBP"}


def validate_avatar_data_url(value: str) -> str:
    if not value:
        return ""
    match = re.fullmatch(r"data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)", value)
    if not match:
        raise HttpError(400, "Avatar must be a PNG, JPEG, or WebP image")
    try:
        decoded = base64.b64decode(match.group(2), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HttpError(400, "Invalid avatar image") from exc
    return normalize_avatar_image(decoded)


def normalize_avatar_image(content: bytes) -> str:
    if not content:
        raise HttpError(400, "Avatar image is empty")
    if len(content) > AVATAR_INPUT_MAX_BYTES:
        raise HttpError(400, "Avatar image must be 10 MB or smaller")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(content)) as candidate:
                if candidate.format not in AVATAR_FORMATS:
                    raise HttpError(400, "Avatar must be a PNG, JPEG, or WebP image")
                width, height = candidate.size
                if width <= 0 or height <= 0 or width * height > AVATAR_INPUT_MAX_PIXELS:
                    raise HttpError(400, "Avatar image dimensions are too large")
                candidate.verify()

            with Image.open(io.BytesIO(content)) as source:
                source.seek(0)
                source.load()
                normalized = ImageOps.exif_transpose(source)
                if normalized.mode not in {"RGB", "RGBA"}:
                    normalized = normalized.convert("RGBA" if "transparency" in normalized.info else "RGB")
                avatar = ImageOps.fit(
                    normalized,
                    (AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE),
                    method=Image.Resampling.LANCZOS,
                    centering=(0.5, 0.5),
                )
                output = io.BytesIO()
                avatar.save(output, format="WEBP", quality=84, method=6)
    except HttpError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning, UnidentifiedImageError, OSError, ValueError) as exc:
        raise HttpError(400, "Avatar image could not be decoded") from exc

    encoded = base64.b64encode(output.getvalue()).decode("ascii")
    return f"data:image/webp;base64,{encoded}"
