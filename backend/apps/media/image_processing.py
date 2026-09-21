from __future__ import annotations

import colorsys
import io
import math
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError
from django.conf import settings

from .home_luminance import dither_luminance as dither_home_background
from .image_sources import (
    CUSTOM_ARTWORK_FORMATS, CUSTOM_ARTWORK_KINDS, CUSTOM_ARTWORK_SIZES,
    HOME_BACKGROUND_SIZE, DownloadedImage, ImageSourceError,
)

def artwork_point_color(image: Image.Image) -> str:
    sample = image.resize((64, 64), Image.Resampling.LANCZOS).convert("RGBA")
    buckets = [{"weight": 0.0, "saturation": 0.0} for _ in range(24)]
    visible = 0
    chromatic = 0
    for red, green, blue, alpha in sample.getdata():
        if alpha < 128:
            continue
        visible += 1
        red /= 255
        green /= 255
        blue /= 255
        maximum = max(red, green, blue)
        minimum = min(red, green, blue)
        delta = maximum - minimum
        lightness = (maximum + minimum) / 2
        if delta < 0.04 or lightness < 0.08 or lightness > 0.92:
            continue
        saturation = delta / (1 - abs(2 * lightness - 1))
        if saturation < 0.12:
            continue
        chromatic += 1
        hue = colorsys.rgb_to_hsv(red, green, blue)[0] * 360
        bucket = buckets[math.floor(hue / 15 + 0.5) % len(buckets)]
        weight = 0.75 + saturation * 0.25
        bucket["weight"] += weight
        bucket["saturation"] += saturation * weight

    if not visible or chromatic / visible < 0.12:
        return "#808080"

    def at(index: int) -> dict[str, float]:
        return buckets[index % len(buckets)]

    dominant = max(
        range(len(buckets)),
        key=lambda index: at(index)["weight"] + 0.5 * (at(index - 1)["weight"] + at(index + 1)["weight"]),
    )
    weight = 0.0
    hue = 0.0
    saturation = 0.0
    for offset in (-1, 0, 1):
        bucket = at(dominant + offset)
        weight += bucket["weight"]
        hue += (dominant + offset) * 15 * bucket["weight"]
        saturation += bucket["saturation"]

    hue = math.floor(hue / weight + 0.5) % 360
    saturation = math.floor(min(55, saturation / weight * 100) + 0.5)
    red, green, blue = colorsys.hls_to_rgb(hue / 360, 0.5, saturation / 100)
    components = (math.floor(value * 255 + 0.5) for value in (red, green, blue))
    return "#" + "".join(f"{component:02x}" for component in components)


def _normalize_custom_artwork(
    content: bytes,
    kind: str,
    *,
    target_size: tuple[int, int] | None = None,
    calculate_point_color: bool = False,
    preserve_aspect: bool = False,
) -> DownloadedImage:
    if kind not in CUSTOM_ARTWORK_KINDS:
        raise ImageSourceError("Invalid custom artwork kind")
    if not content:
        raise ImageSourceError("Image is empty")
    if len(content) > settings.PLOT_IMAGE_DOWNLOAD_MAX_BYTES:
        raise ImageSourceError("Image must be 15 MB or smaller")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(content)) as candidate:
                if (candidate.format or "").upper() not in CUSTOM_ARTWORK_FORMATS:
                    raise ImageSourceError("Image must be a PNG, JPEG, or WebP file")
                width, height = candidate.size
                if width <= 0 or height <= 0 or width * height > settings.PLOT_IMAGE_DOWNLOAD_MAX_PIXELS:
                    raise ImageSourceError("Image dimensions are too large")
                candidate.verify()

            with Image.open(io.BytesIO(content)) as source:
                source.seek(0)
                source.load()
                normalized = ImageOps.exif_transpose(source)
                if normalized.mode not in {"RGB", "RGBA"}:
                    normalized = normalized.convert("RGBA" if "transparency" in normalized.info else "RGB")
                maximum_width, maximum_height = target_size or CUSTOM_ARTWORK_SIZES[kind]
                if preserve_aspect:
                    output_image = normalized.copy()
                else:
                    target_aspect = maximum_width / maximum_height
                    width, height = normalized.size
                    source_aspect = width / height
                    if source_aspect > target_aspect:
                        crop_width = height * target_aspect
                        left = (width - crop_width) / 2
                        output_image = normalized.crop((left, 0, left + crop_width, height))
                    elif source_aspect < target_aspect:
                        crop_height = width / target_aspect
                        top = (height - crop_height) / 2
                        output_image = normalized.crop((0, top, width, top + crop_height))
                    else:
                        output_image = normalized.copy()
                output_image.thumbnail(
                    (maximum_width, maximum_height),
                    resample=Image.Resampling.LANCZOS,
                    reducing_gap=3.0,
                )
                point_color = artwork_point_color(output_image) if calculate_point_color else ""
                output = io.BytesIO()
                output_image.save(output, format="WEBP", quality=95, method=6)
    except ImageSourceError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning, UnidentifiedImageError, OSError, ValueError) as exc:
        raise ImageSourceError("Image could not be decoded") from exc

    return DownloadedImage(output.getvalue(), "image/webp", ".webp", point_color)


def _normalize_home_background(content: bytes) -> DownloadedImage:
    if not content:
        raise ImageSourceError("Image is empty")
    if len(content) > settings.PLOT_IMAGE_DOWNLOAD_MAX_BYTES:
        raise ImageSourceError("Image must be 15 MB or smaller")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(content)) as candidate:
                if (candidate.format or "").upper() not in CUSTOM_ARTWORK_FORMATS:
                    raise ImageSourceError("Image must be a PNG, JPEG, or WebP file")
                width, height = candidate.size
                if width <= 0 or height <= 0 or width * height > settings.PLOT_IMAGE_DOWNLOAD_MAX_PIXELS:
                    raise ImageSourceError("Image dimensions are too large")
                candidate.verify()

            with Image.open(io.BytesIO(content)) as source:
                source.seek(0)
                source.load()
                normalized = ImageOps.exif_transpose(source)
                if normalized.mode in {"RGBA", "LA"} or "transparency" in normalized.info:
                    rgba = normalized.convert("RGBA")
                    flattened = Image.new("RGB", rgba.size, (248, 248, 247))
                    flattened.paste(rgba, mask=rgba.getchannel("A"))
                    normalized = flattened
                else:
                    normalized = normalized.convert("RGB")

                target_width, target_height = HOME_BACKGROUND_SIZE
                target_aspect = target_width / target_height
                width, height = normalized.size
                source_aspect = width / height
                if source_aspect > target_aspect:
                    crop_width = height * target_aspect
                    left = (width - crop_width) / 2
                    background = normalized.crop((left, 0, left + crop_width, height))
                elif source_aspect < target_aspect:
                    crop_height = width / target_aspect
                    top = (height - crop_height) / 2
                    background = normalized.crop((0, top, width, top + crop_height))
                else:
                    background = normalized.copy()
                background.thumbnail(HOME_BACKGROUND_SIZE, resample=Image.Resampling.LANCZOS, reducing_gap=3.0)

                dithered = dither_home_background(background)
                output = io.BytesIO()
                dithered.save(output, format="WEBP", lossless=True, method=6)
    except ImageSourceError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning, UnidentifiedImageError, OSError, ValueError) as exc:
        raise ImageSourceError("Image could not be decoded") from exc

    return DownloadedImage(output.getvalue(), "image/webp", ".webp")
