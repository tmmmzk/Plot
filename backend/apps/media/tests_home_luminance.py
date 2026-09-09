from unittest import TestCase

from PIL import Image

from .home_luminance import dither_luminance


class LuminanceBackgroundTests(TestCase):
    def test_rec709_brightness_and_channel_clipping(self):
        source = Image.new("RGB", (64, 32), (50, 100, 150))
        source.paste((240, 120, 30), (32, 0, 64, 32))
        result = dither_luminance(source, strength=1.0)
        # Rec.709 Y=92.98 -> nearest ordered levels 63.75 and 127.5.
        self.assertEqual({rgb for _, rgb in result.crop((8, 8, 16, 16)).getcolors()},
                         {(21, 71, 121), (85, 135, 185)})
        bright = [rgb for _, rgb in result.crop((40, 8, 48, 16)).getcolors()]
        self.assertTrue(any(r == 255 and g > 120 for r, g, b in bright))

    def test_color_differences_and_fine_detail_survive(self):
        source = Image.new("RGB", (257, 65))
        pixels = [(x % 256, y * 3, (x + y) % 256) for y in range(65) for x in range(257)]
        source.putdata(pixels)
        before = source.tobytes()
        result = dither_luminance(source)
        self.assertEqual(result.size, source.size)
        self.assertEqual(source.tobytes(), before)
        self.assertEqual(result.tobytes(), dither_luminance(source).tobytes())
        self.assertIsNone(result.getcolors(maxcolors=32))
        output = result.tobytes()
        for i, (r, g, b) in enumerate(pixels):
            rr, gg, bb = output[i * 3:i * 3 + 3]
            # Chroma is unchanged except where RGB output clipping is required.
            if all(0 < channel < 255 for channel in (rr, gg, bb)):
                self.assertEqual(rr - gg, r - g)
                self.assertEqual(bb - gg, b - g)
        self.assertNotEqual(result.getpixel((100, 20)), result.getpixel((101, 20)))

    def test_texture_keeps_two_pixel_cells_and_eight_pixel_period(self):
        source = Image.new("RGB", (64, 32), (120, 120, 120))
        source.paste((200, 200, 200), (32, 0, 64, 32))
        result = dither_luminance(source)
        patch = result.crop((8, 8, 16, 16))
        self.assertEqual(len(patch.getcolors()), 2)
        self.assertEqual(patch.tobytes(), result.crop((16, 16, 24, 24)).tobytes())
        self.assertEqual(len(result.crop((8, 8, 10, 10)).getcolors()), 1)

    def test_sparse_dots_checks_and_holes_recur_in_multiple_tone_bands(self):
        for base in (0, 64, 128):
            coverages = []
            for fraction in (0.125, 0.5, 0.875):
                value = round(base + fraction * 63.75)
                source = Image.new("RGB", (64, 32), (value,) * 3)
                source.paste((255, 255, 255), (32, 0, 64, 32))
                panel = dither_luminance(source).crop((8, 8, 16, 16))
                colors = sorted(panel.getcolors(), key=lambda item: item[1])
                self.assertEqual(len(colors), 2)
                self.assertAlmostEqual(colors[1][1][0] - colors[0][1][0], 51, delta=1)
                coverages.append(colors[1][0] / 64)
            self.assertEqual(coverages, [0.125, 0.5, 0.875])

    def test_average_tone_and_endpoints(self):
        source = Image.new("RGB", (256, 32))
        source.putdata([((x // 16) * 17,) * 3 for _ in range(32) for x in range(256)])
        result = dither_luminance(source)
        for left in range(0, 256, 16):
            # Keep away from resampling transitions at panel boundaries.
            panel = result.crop((left + 4, 8, left + 12, 24))
            mean = sum(count * rgb[0] for count, rgb in panel.getcolors()) / 128
            self.assertAlmostEqual(mean, left // 16 * 17, delta=3)
        self.assertEqual(result.getpixel((4, 4)), (0, 0, 0))
        self.assertEqual(result.getpixel((250, 4)), (255, 255, 255))

    def test_solid_small_and_disabled(self):
        for size in [(1, 1), (1, 9), (7, 3), (128, 64)]:
            source = Image.new("RGB", size, (76, 104, 132))
            self.assertEqual(dither_luminance(source).tobytes(), source.tobytes())
        source.putpixel((0, 0), (255, 0, 0))
        self.assertEqual(dither_luminance(source, strength=0).tobytes(), source.tobytes())
        with self.assertRaises(ValueError):
            dither_luminance(source, strength=1.1)
