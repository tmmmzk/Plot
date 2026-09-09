"""Ordered luminance residuals; keep source color and fine detail intact.

Multiple tone bands let sparse dots, checks and sparse holes recur in shadows
as well as highlights, unlike blending the source with a binary image.
This is a screenshot-informed approximation, not the reference's shader.
"""

from PIL import Image

BAYER_4 = (
    (0, 8, 2, 10),
    (12, 4, 14, 6),
    (3, 11, 1, 9),
    (15, 7, 13, 5),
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
    for y in range(height):
        for x in range(width):
            offset = (y * width + x) * 3
            value = sum(channel * weight for channel, weight in
                        zip(values[offset:offset + 3], LUMA_WEIGHTS))
            lower, remainder = divmod(value * (LUMINANCE_LEVELS - 1), 255)
            upper = remainder * 32 > (2 * BAYER_4[y % 4][x % 4] + 1) * 255
            quantized = (lower + upper) * 255 / (LUMINANCE_LEVELS - 1)
            residuals[y * width + x] = 128 + round(strength * (quantized - value))
    residual = Image.frombytes("L", size, bytes(residuals)).resize(
        (width * PIXEL_SIZE, height * PIXEL_SIZE), Image.Resampling.NEAREST,
    ).crop((0, 0, *source.size)).tobytes()
    pixels = source.tobytes()
    output = bytearray(len(pixels))
    for i, encoded in enumerate(residual):
        offset = i * 3
        r, g, b = pixels[offset:offset + 3]
        # Conventional RGB output clipping matches the reference better than
        # suppressing the entire dot whenever just one channel reaches a limit.
        delta = encoded - 128
        output[offset:offset + 3] = bytes(
            max(0, min(255, channel + delta)) for channel in (r, g, b)
        )
    return Image.frombytes("RGB", source.size, bytes(output))
