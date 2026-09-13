"""Ordered luminance residuals; keep source color and fine detail intact.

Multiple tone bands let sparse dots, checks and sparse holes recur in shadows
as well as highlights, unlike blending the source with a binary image.
This is a screenshot-informed approximation, not the reference's shader.
"""

from PIL import Image, ImageChops

BAYER_4 = (
    (0, 8, 2, 10),
    (12, 4, 14, 6),
    (3, 11, 1, 9),
    (15, 7, 13, 5),
)
BAYER_THRESHOLDS = tuple(
    tuple((2 * threshold + 1) * 255 for threshold in row)
    for row in BAYER_4
)
PIXEL_SIZE = 2
LUMINANCE_LEVELS = 5
# Keep the recovered pattern, but retain more tone detail on other artwork.
# Unit strength remains callable for reference comparisons.
TEXTURE_MIX = 0.8
LUMA_WEIGHTS = (0.2126, 0.7152, 0.0722)


def dither_luminance(image: Image.Image, *, strength: float = TEXTURE_MIX) -> Image.Image:
    if not 0 <= strength <= 1:
        raise ValueError("Texture strength must be between 0 and 1")
    source = image.convert("RGB")
    if strength == 0 or all(low == high for low, high in source.getextrema()):
        return source.copy()

    size = tuple((side + PIXEL_SIZE - 1) // PIXEL_SIZE for side in source.size)
    # Average each texture cell without Lanczos ringing around line art.
    sampled = source.resize(size, Image.Resampling.BOX)
    width, height = size
    values = sampled.tobytes()
    residuals = bytearray(width * height)
    red_weight, green_weight, blue_weight = LUMA_WEIGHTS
    level_count = LUMINANCE_LEVELS - 1
    for y in range(height):
        threshold_row = BAYER_THRESHOLDS[y % 4]
        row_start = y * width
        for x in range(width):
            index = row_start + x
            offset = index * 3
            value = (
                values[offset] * red_weight
                + values[offset + 1] * green_weight
                + values[offset + 2] * blue_weight
            )
            lower, remainder = divmod(value * level_count, 255)
            upper = remainder * 32 > threshold_row[x % 4]
            quantized = (lower + upper) * 255 / level_count
            residuals[index] = 128 + round(strength * (quantized - value))
    residual = Image.frombytes("L", size, bytes(residuals)).resize(
        (width * PIXEL_SIZE, height * PIXEL_SIZE), Image.Resampling.NEAREST,
    ).crop((0, 0, *source.size))
    return ImageChops.add(source, residual.convert("RGB"), offset=-128)
