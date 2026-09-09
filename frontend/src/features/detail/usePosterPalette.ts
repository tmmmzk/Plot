import { useEffect, useState, type CSSProperties } from "react";

type Palette = { background: string; foreground: string; darkBackground: string; darkForeground: string };
type GenreStyle = CSSProperties & {
  "--genre-background": string;
  "--genre-foreground": string;
  "--genre-dark-background": string;
  "--genre-dark-foreground": string;
};

const paletteCache = new Map<string, Palette>();
function paletteForHue(hue: number, saturation: number): Palette {
  return {
    background: `hsl(${hue} ${saturation}% 92%)`,
    foreground: `hsl(${hue} ${saturation}% 26%)`,
    darkBackground: `hsl(${hue} ${Math.min(saturation, 24)}% 20%)`,
    darkForeground: `hsl(${hue} ${Math.min(saturation, 40)}% 76%)`
  };
}

const neutralPalette = paletteForHue(0, 0);

// Group nearby hues so a broad area wins over a small, highly saturated logo or highlight.
export function selectPosterPalette(pixels: Uint8ClampedArray): Palette {
  const buckets = Array.from({ length: 24 }, () => ({ weight: 0, saturation: 0 }));
  let visible = 0;
  let chromatic = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] < 128) continue;
    visible += 1;
    const r = pixels[index] / 255;
    const g = pixels[index + 1] / 255;
    const b = pixels[index + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    const lightness = (max + min) / 2;
    if (delta < 0.04 || lightness < 0.08 || lightness > 0.92) continue;
    const saturation = delta / (1 - Math.abs(2 * lightness - 1));
    if (saturation < 0.12) continue;
    chromatic += 1;
    const hue = ((max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60 + 360) % 360;
    const bucket = buckets[Math.round(hue / 15) % buckets.length];
    const weight = 0.75 + saturation * 0.25;
    bucket.weight += weight;
    bucket.saturation += saturation * weight;
  }

  // Mostly monochrome artwork should stay monochrome instead of adopting a tiny accent.
  if (!visible || chromatic / visible < 0.12) return neutralPalette;
  const at = (index: number) => buckets[(index + buckets.length) % buckets.length];
  let dominant = 0;
  let bestScore = -1;
  for (let index = 0; index < buckets.length; index += 1) {
    const score = at(index).weight + 0.5 * (at(index - 1).weight + at(index + 1).weight);
    if (score > bestScore) {
      dominant = index;
      bestScore = score;
    }
  }
  let weight = 0;
  let hue = 0;
  let saturation = 0;
  for (let offset = -1; offset <= 1; offset += 1) {
    const bucket = at(dominant + offset);
    weight += bucket.weight;
    hue += (dominant + offset) * 15 * bucket.weight;
    saturation += bucket.saturation;
  }
  hue = (Math.round(hue / weight) + 360) % 360;
  saturation = Math.round(Math.min(55, saturation / weight * 100));
  // Keep the poster hue in both themes, with subdued dark fills and readable tinted text.
  return paletteForHue(hue, saturation);
}

export function usePosterPalette(source: string): GenreStyle | undefined {
  const [result, setResult] = useState<{ source: string; palette: Palette }>();
  useEffect(() => {
    if (!source) return;
    const cached = paletteCache.get(source);
    if (cached) {
      setResult({ source, palette: cached });
      return;
    }
    let cancelled = false;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 64;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return;
        context.drawImage(image, 0, 0, 64, 64);
        const palette = selectPosterPalette(context.getImageData(0, 0, 64, 64).data);
        if (paletteCache.size >= 100) paletteCache.delete(paletteCache.keys().next().value!);
        paletteCache.set(source, palette);
        setResult({ source, palette });
      } catch {
        // Unreadable images retain the existing theme colors.
      }
    };
    image.src = source;
    return () => {
      cancelled = true;
      image.onload = null;
    };
  }, [source]);

  const palette = result?.source === source ? result.palette : paletteCache.get(source);
  return palette ? {
    "--genre-background": palette.background,
    "--genre-foreground": palette.foreground,
    "--genre-dark-background": palette.darkBackground,
    "--genre-dark-foreground": palette.darkForeground
  } : undefined;
}
