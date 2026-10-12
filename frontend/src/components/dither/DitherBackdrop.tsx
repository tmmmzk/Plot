import { useEffect, useLayoutEffect, useRef } from "react";

import styles from "./DitherBackdrop.module.css";

// Plot's dithered backdrop: four soft fields of the given colors drift over the top of a page and are dithered with the
// home background's recipe (backend/apps/media/home_luminance.py): Rec.709 luminance in five levels through a 4x4
// Bayer matrix, 2px cells, strength 0.8. It moves, leans toward the pointer and changes colors as the landing page's
// backdrop does: four colors at a time, held and then blended together into the next four. A heavier color shows
// stronger and larger, and the heaviest come first. The shader itself melts the bottom (or a banner's right end) into the
// page's color (--background, or the box's own --dither-base), so no CSS mask has to be composited again each frame.
//
// One canvas and one WebGL context serve a page for as long as it stays: new colors blend in from the ones on show
// instead of building the context again, which stalled the page. Leaving gives the context back at once; one left for
// the garbage collector keeps its memory, and returning to a page piled them up until the browser started dropping
// them. Off screen or in a hidden tab it stops, and with reduced motion it draws one still frame. Without WebGL the
// page keeps its plain background. Place it as the first child of a page; see DitherBackdrop.module.css.

const CELL = 2;
const FIELDS = 4;
const HOLD_MS = 9000;
const BLEND_MS = 3000;
// How long another year's colors take to replace the ones on show.
const CHANGE_MS = 1500;

const VERTEX = `
  attribute vec2 position;
  void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;
const FRAGMENT = `
  precision highp float;
  uniform vec2 size;
  uniform vec2 fade;
  uniform vec3 base;
  uniform vec3 colors[${FIELDS}];
  uniform vec4 fields[${FIELDS}];

  float bayer2(vec2 cell) {
    return mod(2.0 * cell.x + 3.0 * cell.y, 4.0);
  }

  void main() {
    vec2 cell = vec2(floor(gl_FragCoord.x), size.y - 1.0 - floor(gl_FragCoord.y));
    // The fields and the dither fade out down the canvas (fade.y) or across it (fade.x), ending in the page's own color.
    // Across a banner the dots go sooner than the colors, so its end is the plain page well before the edge.
    float across = 1.0 - fade.x * smoothstep(0.25, 0.9, cell.x / size.x);
    float shown = across * (1.0 - fade.y * smoothstep(0.1, 1.0, cell.y / size.y));
    vec3 color = base;
    for (int index = 0; index < ${FIELDS}; index++) {
      vec4 field = fields[index];
      float alpha = shown * field.w * clamp(1.0 - distance(cell + 0.5, field.xy) / field.z, 0.0, 1.0);
      color = mix(color, colors[index], alpha);
    }
    float value = dot(color, vec3(0.2126, 0.7152, 0.0722));
    float scaled = value * 4.0;
    float lower = floor(scaled / 255.0);
    vec2 inner = mod(cell, 4.0);
    float threshold = (2.0 * (4.0 * bayer2(mod(inner, 2.0)) + bayer2(floor(inner / 2.0))) + 1.0) * 255.0 / 32.0;
    float upper = scaled - lower * 255.0 > threshold ? 1.0 : 0.0;
    float residual = shown * across * 0.8 * ((lower + upper) * 255.0 / 4.0 - value);
    gl_FragColor = vec4(clamp((color + residual) / 255.0, 0.0, 1.0), 1.0);
  }
`;

// Where each field wanders: center (fractions of the canvas), how far, how slowly (seconds a round), and its size;
// the landing page's paths.
const PATHS = [
  { x: 0.2, y: 0.12, dx: 0.12, dy: 0.06, period: 23, radius: 0.42 },
  { x: 0.8, y: 0.1, dx: 0.1, dy: 0.07, period: 29, radius: 0.4 },
  { x: 0.66, y: 0.42, dx: 0.14, dy: 0.08, period: 37, radius: 0.4 },
  { x: 0.28, y: 0.6, dx: 0.12, dy: 0.09, period: 31, radius: 0.38 }
];
const STRENGTH = { light: 0.46, dark: 0.52 };

type Rgb = [number, number, number];
// A color and its weight, from 0.3 to 1.
type Field = { rgb: Rgb; weight: number };

function rgb(hex: string): Rgb {
  const value = Number.parseInt(hex.trim().replace("#", "").slice(0, 6), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

const ease = (t: number) => t * t * (3 - 2 * t);
const blend = (from: Field, to: Field, t: number): Field => ({
  rgb: to.rgb.map((value, channel) => from.rgb[channel] + (value - from.rgb[channel]) * t) as Rgb,
  weight: from.weight + (to.weight - from.weight) * t
});
const luminance = ([r, g, b]: Rgb) => (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255;

/**
 * The four colors on show, as the landing page changes them: the year's colors four at a time, each four held and then
 * blended together into the next. A year with four colors or fewer shifts them round by one instead.
 */
export function backdropColors(palette: Field[], time: number): Field[] {
  const cycle = HOLD_MS + BLEND_MS;
  const step = Math.floor(time / cycle);
  const within = time - step * cycle;
  const t = within < HOLD_MS ? 0 : ease((within - HOLD_MS) / BLEND_MS);
  const stride = palette.length > FIELDS ? FIELDS : 1;
  return Array.from({ length: FIELDS }, (_, index) => blend(
    palette[(step * stride + index) % palette.length],
    palette[((step + 1) * stride + index) % palette.length],
    t
  ));
}

/** A backdrop color and its weight, from 0.3 to 1. */
export type DitherColor = { color: string; weight: number };

/** Plot's own colors, for a backdrop with no posters behind it. */
export const plotColors: DitherColor[] = ["#0e5381", "#7d9182", "#b7aa91", "#778a9c"].map((color) => ({ color, weight: 0.5 }));

const fieldsOf = (key: string): Field[] => key.split(",").map((entry) => {
  const [color, weight] = entry.split(":");
  return { rgb: rgb(color), weight: Number(weight) || 0.5 };
});

/** The backdrop over the top of its frame, melting into the page's color downward, or toward the right end of a
banner whose name sits on the left; a box sets --dither-base for a color of its own. */
export function DitherBackdrop({ colors, fade = "down" }: { colors: DitherColor[]; fade?: "down" | "right" }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const fadeRef = useRef(fade);
  useLayoutEffect(() => {
    fadeRef.current = fade;
  }, [fade]);
  const key = colors.map(({ color, weight }) => `${color}:${weight}`).join(",");
  // Filled by the layout effect below, which runs before the backdrop's first frame.
  const paletteRef = useRef<Field[]>([]);
  const changedRef = useRef<(() => void) | null>(null);

  // Another year's colors: the running backdrop blends into them.
  useLayoutEffect(() => {
    paletteRef.current = fieldsOf(key);
    changedRef.current?.();
  }, [key]);

  useEffect(() => {
    const frameElement = frameRef.current;
    if (!frameElement) return;
    const canvas = document.createElement("canvas");
    frameElement.append(canvas);
    const root = document.documentElement;
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
    let gl: WebGLRenderingContext | null = null;
    let uniforms: Record<string, WebGLUniformLocation | null> = {};
    let base: Rgb = [248, 248, 247];
    let strength = STRENGTH.light;
    let visible = true;
    const pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };
    let frame = 0;
    let last = 0;
    // The colors last drawn, and those the last change of year started from.
    let shownColors: Field[] | null = null;
    let fromColors: Field[] | null = null;
    let changedAt = 0;
    // The uniforms' values, filled in place each frame.
    const fieldColors = new Float32Array(FIELDS * 3);
    const fields = new Float32Array(FIELDS * 4);

    const setUp = () => {
      gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
      if (!gl) return false;
      const context = gl;
      const shader = (type: number, source: string) => {
        const created = context.createShader(type)!;
        context.shaderSource(created, source);
        context.compileShader(created);
        return created;
      };
      const program = context.createProgram()!;
      context.attachShader(program, shader(context.VERTEX_SHADER, VERTEX));
      context.attachShader(program, shader(context.FRAGMENT_SHADER, FRAGMENT));
      context.linkProgram(program);
      if (!context.getProgramParameter(program, context.LINK_STATUS)) return false;
      context.useProgram(program);
      // One triangle that covers the whole canvas.
      context.bindBuffer(context.ARRAY_BUFFER, context.createBuffer());
      context.bufferData(context.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), context.STATIC_DRAW);
      const position = context.getAttribLocation(program, "position");
      context.enableVertexAttribArray(position);
      context.vertexAttribPointer(position, 2, context.FLOAT, false, 0, 0);
      uniforms = Object.fromEntries(["size", "fade", "base", "colors", "fields"].map((name) => [name, context.getUniformLocation(program, name)]));
      return true;
    };

    // The color it melts into, in either theme: the box's own where it sets one, else the page's.
    const readTheme = () => {
      base = rgb(getComputedStyle(frameElement).getPropertyValue("--dither-base") || getComputedStyle(root).getPropertyValue("--background") || "#f8f8f7");
      strength = root.dataset.theme === "dark" ? STRENGTH.dark : STRENGTH.light;
    };

    // A dark color would grey a light page and a pale one glare on a dark page, so each is weighed by how far its
    // luminance sits from the page's.
    const alphaFor = (color: Rgb) => strength * (0.45 + 0.55 * (1 - Math.abs(luminance(color) - luminance(base))));

    const resize = () => {
      if (!gl) return;
      canvas.width = Math.max(1, Math.ceil(frameElement.clientWidth / CELL));
      canvas.height = Math.max(1, Math.ceil(frameElement.clientHeight / CELL));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    const draw = (time: number) => {
      if (!gl) return;
      const { height, width } = canvas;
      const seconds = time / 1000;
      const span = Math.max(width, height);
      let colors = backdropColors(paletteRef.current, time);
      const start = fromColors;
      if (start) {
        const progress = Math.min((performance.now() - changedAt) / CHANGE_MS, 1);
        colors = colors.map((color, index) => blend(start[index], color, ease(progress)));
        if (progress >= 1) fromColors = null;
      }
      shownColors = colors;
      colors.forEach(({ rgb: color, weight }, index) => {
        const path = PATHS[index];
        const phase = (seconds / path.period) * Math.PI * 2 + index * 1.7;
        // Nearer fields follow the pointer a little more than farther ones.
        const lean = 0.03 + index * 0.012;
        fieldColors.set(color, index * 3);
        fields[index * 4] = (path.x + Math.sin(phase) * path.dx + pointer.x * lean) * width;
        fields[index * 4 + 1] = (path.y + Math.cos(phase * 0.8) * path.dy + pointer.y * lean) * height;
        fields[index * 4 + 2] = path.radius * span * (0.8 + 0.3 * weight);
        fields[index * 4 + 3] = alphaFor(color) * (0.55 + 0.45 * weight);
      });
      gl.uniform2f(uniforms.size, width, height);
      gl.uniform2f(uniforms.fade, fadeRef.current === "right" ? 1 : 0, fadeRef.current === "down" ? 1 : 0);
      gl.uniform3fv(uniforms.base, base);
      gl.uniform3fv(uniforms.colors, fieldColors);
      gl.uniform4fv(uniforms.fields, fields);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const running = () => Boolean(gl) && visible && !document.hidden && !reduceMotion.matches && !gl!.isContextLost();

    // The pointer's pull eases in over about half a second, whatever the frame rate.
    const approach = (current: number, target: number, elapsed: number) => current + (target - current) * (1 - Math.exp(-elapsed / 0.5));

    const tick = (time: number) => {
      frame = 0;
      const elapsed = Math.min(Math.max(time - last, 0) / 1000, 0.1);
      last = time;
      pointer.x = approach(pointer.x, pointer.targetX, elapsed);
      pointer.y = approach(pointer.y, pointer.targetY, elapsed);
      draw(time);
      if (running()) frame = requestAnimationFrame(tick);
    };

    // Starts the loop when it should run and is not running; the loop stops by itself otherwise.
    const schedule = () => {
      if (frame || !running()) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };

    // Without motion the backdrop is one still frame, drawn again only when something it shows changes.
    const refresh = () => {
      readTheme();
      resize();
      if (reduceMotion.matches) {
        pointer.x = pointer.targetX;
        pointer.y = pointer.targetY;
        draw(0);
      } else {
        draw(performance.now());
      }
      schedule();
    };

    if (!setUp()) {
      frameElement.hidden = true;
      canvas.remove();
      return;
    }
    changedRef.current = () => {
      // Without motion the new colors simply show.
      fromColors = reduceMotion.matches ? null : shownColors;
      changedAt = performance.now();
      if (reduceMotion.matches) draw(0);
      schedule();
    };
    const lost = (event: Event) => event.preventDefault();
    const restored = () => { if (setUp()) refresh(); };
    const moved = (event: PointerEvent) => {
      pointer.targetX = (event.clientX / innerWidth) * 2 - 1;
      pointer.targetY = (event.clientY / innerHeight) * 2 - 1;
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    const resized = new ResizeObserver(refresh);
    resized.observe(frameElement);
    const shown = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    });
    shown.observe(canvas);
    const themed = new MutationObserver(refresh);
    themed.observe(root, { attributeFilter: ["data-theme"] });
    document.addEventListener("visibilitychange", schedule);
    reduceMotion.addEventListener("change", refresh);
    addEventListener("pointermove", moved, { passive: true });
    refresh();
    return () => {
      cancelAnimationFrame(frame);
      changedRef.current = null;
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      resized.disconnect();
      shown.disconnect();
      themed.disconnect();
      document.removeEventListener("visibilitychange", schedule);
      reduceMotion.removeEventListener("change", refresh);
      removeEventListener("pointermove", moved);
      // Give the context back now instead of when the canvas is collected.
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    };
  }, []);

  return <div aria-hidden="true" className={styles.backdrop} data-dither-backdrop="" ref={frameRef} />;
}
