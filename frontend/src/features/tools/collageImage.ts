import { type BoardWork, type CollageSettings, collagePosterWidth } from "./collageModel";

/** Just under the canvas area iOS Safari allows (4096 × 4096). */
const maxImageArea = 16_000_000;

/** The board's sizes in board units; the screen and the image each scale them as a whole. */
export function collageLayout(settings: CollageSettings) {
  const { columns, gap, padding, rows } = settings;
  const cellWidth = collagePosterWidth;
  const cellHeight = Math.round(cellWidth * 1.5);
  const titleSize = Math.min(20, Math.max(9, Math.round(cellWidth * 0.11)));
  const titleLineHeight = Math.round(titleSize * 1.3);
  const titleGap = Math.round(titleSize * 0.5);
  const rowHeight = cellHeight + (settings.titles === "below" ? titleGap + titleLineHeight * 2 : 0);
  const gridWidth = columns * cellWidth + (columns - 1) * gap;
  const gridHeight = rows * rowHeight + (rows - 1) * gap;
  const headingLineHeight = Math.round(settings.headingSize * 1.25);
  const headingGap = Math.round(settings.headingSize * 0.5);
  const headingSpace = settings.heading.trim() ? headingLineHeight + headingGap : 0;
  return {
    width: padding * 2 + gridWidth,
    height: padding * 2 + gridHeight + headingSpace,
    cellWidth, cellHeight, rowHeight, gridWidth, gridHeight, titleSize, titleLineHeight, titleGap, headingLineHeight, headingGap,
    gridTop: padding + headingSpace
  };
}

export type CollageLayout = ReturnType<typeof collageLayout>;

/** Image pixels per board unit: posters 500px wide, unless that passes the canvas area limit. */
export function exportScale(layout: CollageLayout) {
  return Math.min(5, Math.sqrt(maxImageArea / (layout.width * layout.height)));
}

/** Breaks a title into at most `maxLines` lines that fit, at spaces where it can, ending the last with "…" if cut. */
export function wrapTitle(text: string, maxWidth: number, measure: (value: string) => number, maxLines = 2) {
  const characters = Array.from(text.trim());
  const lines: string[] = [];
  let start = 0;
  while (start < characters.length && lines.length < maxLines) {
    let end = start;
    let lastSpace = -1;
    while (end < characters.length && measure(characters.slice(start, end + 1).join("")) <= maxWidth) {
      if (characters[end] === " ") lastSpace = end;
      end += 1;
    }
    if (end === characters.length) {
      lines.push(characters.slice(start).join(""));
      return lines;
    }
    if (lines.length === maxLines - 1) {
      let cut = Math.max(start + 1, end);
      while (cut > start + 1 && measure(`${characters.slice(start, cut).join("").trimEnd()}…`) > maxWidth) cut -= 1;
      lines.push(`${characters.slice(start, cut).join("").trimEnd()}…`);
      return lines;
    }
    const breakAt = lastSpace > start ? lastSpace : Math.max(start + 1, end);
    lines.push(characters.slice(start, breakAt).join("").trimEnd());
    start = breakAt;
    while (characters[start] === " ") start += 1;
  }
  return lines;
}

/** Dark text on a light background, light text on a dark one. */
export function textColorOn(background: string) {
  const value = Number.parseInt(background.replace("#", ""), 16);
  const [red, green, blue] = [value >> 16, (value >> 8) & 255, value & 255].map((channel) => {
    const linear = channel / 255;
    return linear <= 0.04045 ? linear / 12.92 : ((linear + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.4 ? "#111111" : "#ffffff";
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    if (!url) return resolve(null);
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/** Draws the visible cells as they look on the board. Rounded outer corners need transparency, so they make a PNG. */
export async function renderCollage(settings: CollageSettings, cells: Array<BoardWork | null>) {
  const layout = collageLayout(settings);
  const scale = exportScale(layout);
  const fontFamily = getComputedStyle(document.body).fontFamily;
  const heading = settings.heading.trim();
  const titles = cells.flatMap((cell) => cell ? [cell.title] : []).join("");
  await Promise.all([
    heading && document.fonts.load(`700 ${settings.headingSize}px ${fontFamily}`, heading),
    titles && document.fonts.load(`600 ${layout.titleSize}px ${fontFamily}`, titles)
  ]);
  const images = await Promise.all(cells.map((cell) => cell ? loadImage(cell.posterUrl) : null));

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(layout.width * scale);
  canvas.height = Math.round(layout.height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("이미지를 만들 수 없습니다");
  context.scale(scale, scale);
  const textColor = textColorOn(settings.background);
  const measure = (value: string) => context.measureText(value).width;
  context.fillStyle = settings.background;
  context.beginPath();
  context.roundRect(0, 0, layout.width, layout.height, settings.backgroundRadius);
  context.fill();
  context.textBaseline = "top";

  if (heading) {
    context.fillStyle = textColor;
    context.font = `700 ${settings.headingSize}px ${fontFamily}`;
    context.textAlign = settings.headingAlign;
    const x = { left: settings.padding, center: layout.width / 2, right: layout.width - settings.padding }[settings.headingAlign];
    const [line] = wrapTitle(heading, layout.gridWidth, measure, 1);
    context.fillText(line, x, settings.padding + (layout.headingLineHeight - settings.headingSize) / 2);
    context.textAlign = "left";
  }

  context.font = `600 ${layout.titleSize}px ${fontFamily}`;
  cells.forEach((cell, index) => {
    if (!cell) return;
    const x = settings.padding + (index % settings.columns) * (layout.cellWidth + settings.gap);
    const y = layout.gridTop + Math.floor(index / settings.columns) * (layout.rowHeight + settings.gap);
    const image = images[index];
    context.save();
    context.beginPath();
    context.roundRect(x, y, layout.cellWidth, layout.cellHeight, settings.posterRadius);
    context.clip();
    if (image) {
      const fit = Math.max(layout.cellWidth / image.naturalWidth, layout.cellHeight / image.naturalHeight);
      const width = image.naturalWidth * fit;
      const height = image.naturalHeight * fit;
      context.drawImage(image, x + (layout.cellWidth - width) / 2, y + (layout.cellHeight - height) / 2, width, height);
    } else {
      // The board shows a poster that failed to load as its title on a tinted card; so does the image.
      context.globalAlpha = 0.08;
      context.fillStyle = textColor;
      context.fillRect(x, y, layout.cellWidth, layout.cellHeight);
      context.globalAlpha = 1;
      context.textAlign = "center";
      const lines = wrapTitle(cell.title, layout.cellWidth * 0.88, measure, 3);
      lines.forEach((line, lineIndex) => context.fillText(line, x + layout.cellWidth / 2, y + (layout.cellHeight - lines.length * layout.titleLineHeight) / 2 + lineIndex * layout.titleLineHeight));
      context.textAlign = "left";
    }
    context.restore();
    if (settings.titles === "below") {
      context.fillStyle = textColor;
      wrapTitle(cell.title, layout.cellWidth, measure).forEach((line, lineIndex) => {
        context.fillText(line, x, y + layout.cellHeight + layout.titleGap + lineIndex * layout.titleLineHeight);
      });
    }
  });

  const type = settings.backgroundRadius > 0 ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
  if (!blob) throw new Error("이미지를 만들 수 없습니다");
  return blob;
}

/** Hands the image to the share sheet on a touch device that can share files, and downloads it otherwise. */
export async function saveImage(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: blob.type });
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
