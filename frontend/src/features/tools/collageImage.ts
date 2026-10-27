import { faStar } from "@fortawesome/free-solid-svg-icons";

import { type BoardWork, type CellRecord, type CollageSettings, collagePosterWidth } from "./collageModel";

/** Just under the canvas area iOS Safari allows (4096 × 4096). */
const maxImageArea = 16_000_000;

/** The app's poster card (a rail card, 190px wide) that a cell copies, so its corners and text keep the card's proportions. */
const card = { width: 190, radius: 17, titleSize: 15, titleLineHeight: 19, titleGap: 12, recordSize: 12, recordLineHeight: 15.6, recordGap: 5 };
const headingSize = 24;

/** The board's sizes in board units; the screen and the image each scale them as a whole. */
export function collageLayout(settings: CollageSettings) {
  const { columns, gap, padding, rows } = settings;
  const cellWidth = collagePosterWidth;
  const cellHeight = cellWidth * 1.5;
  const unit = cellWidth / card.width;
  const [posterRadius, titleSize, titleLineHeight, titleGap, recordSize, recordLineHeight, recordGap] =
    [card.radius, card.titleSize, card.titleLineHeight, card.titleGap, card.recordSize, card.recordLineHeight, card.recordGap].map((size) => size * unit);
  const textHeight = settings.titles === "none" ? 0
    : titleGap + titleLineHeight + (settings.titles === "record" ? recordGap + recordLineHeight : 0);
  const rowHeight = cellHeight + textHeight;
  const gridWidth = columns * cellWidth + (columns - 1) * gap;
  const gridHeight = rows * rowHeight + (rows - 1) * gap;
  const headingLineHeight = headingSize * 1.25;
  const headingGap = headingSize * 0.5;
  const headingSpace = settings.heading.trim() ? headingLineHeight + headingGap : 0;
  return {
    width: padding * 2 + gridWidth,
    height: padding * 2 + gridHeight + headingSpace,
    cellWidth, cellHeight, posterRadius, rowHeight, gridWidth, gridHeight,
    titleSize, titleLineHeight, titleGap, recordSize, recordLineHeight, recordGap,
    headingSize, headingLineHeight, headingGap,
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

/** A record's line: its summary, then a star and the score, as the library card writes it. */
export function recordText(record: CellRecord) {
  return { summary: record.summary, score: record.score === null ? "" : String(record.score) };
}

/** Draws the visible cells as they look on the board, each work's record from `records`. */
export async function renderCollage(settings: CollageSettings, cells: Array<BoardWork | null>, records: Map<string, CellRecord>) {
  const layout = collageLayout(settings);
  const scale = exportScale(layout);
  const fontFamily = getComputedStyle(document.body).fontFamily;
  const heading = settings.heading.trim();
  const titles = cells.flatMap((cell) => cell ? [cell.title] : []).join("");
  await Promise.all([
    heading && document.fonts.load(`700 ${layout.headingSize}px ${fontFamily}`, heading),
    titles && document.fonts.load(`600 ${layout.titleSize}px ${fontFamily}`, titles),
    settings.titles === "record" && document.fonts.load(`500 ${layout.recordSize}px ${fontFamily}`, "0123456789·")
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
  context.fillRect(0, 0, layout.width, layout.height);
  context.textBaseline = "top";

  if (heading) {
    context.fillStyle = textColor;
    context.font = `700 ${layout.headingSize}px ${fontFamily}`;
    context.textAlign = settings.headingAlign;
    const x = { left: settings.padding, center: layout.width / 2, right: layout.width - settings.padding }[settings.headingAlign];
    const [line] = wrapTitle(heading, layout.gridWidth, measure, 1);
    context.fillText(line, x, settings.padding + (layout.headingLineHeight - layout.headingSize) / 2);
    context.textAlign = "left";
  }

  const titleFont = `600 ${layout.titleSize}px ${fontFamily}`;
  const recordFont = `500 ${layout.recordSize}px ${fontFamily}`;
  cells.forEach((cell, index) => {
    if (!cell) return;
    const x = settings.padding + (index % settings.columns) * (layout.cellWidth + settings.gap);
    const y = layout.gridTop + Math.floor(index / settings.columns) * (layout.rowHeight + settings.gap);
    const image = images[index];
    context.save();
    context.beginPath();
    context.roundRect(x, y, layout.cellWidth, layout.cellHeight, layout.posterRadius);
    context.clip();
    if (image) {
      const fit = Math.max(layout.cellWidth / image.naturalWidth, layout.cellHeight / image.naturalHeight);
      const width = image.naturalWidth * fit;
      const height = image.naturalHeight * fit;
      context.drawImage(image, x + (layout.cellWidth - width) / 2, y + (layout.cellHeight - height) / 2, width, height);
    } else {
      // The board shows a poster that failed to load as a tinted card, with its title on it unless the title is
      // already under it; so does the image.
      context.globalAlpha = 0.08;
      context.fillStyle = textColor;
      context.fillRect(x, y, layout.cellWidth, layout.cellHeight);
      context.globalAlpha = 1;
      if (settings.titles === "none") {
        context.font = titleFont;
        context.textAlign = "center";
        const lines = wrapTitle(cell.title, layout.cellWidth * 0.88, measure, 3);
        lines.forEach((line, lineIndex) => context.fillText(line, x + layout.cellWidth / 2, y + (layout.cellHeight - lines.length * layout.titleLineHeight) / 2 + lineIndex * layout.titleLineHeight));
      }
    }
    context.restore();
    if (settings.titles === "none") return;
    const centre = x + layout.cellWidth / 2;
    const titleTop = y + layout.cellHeight + layout.titleGap;
    context.fillStyle = textColor;
    context.textAlign = "center";
    context.font = titleFont;
    context.fillText(wrapTitle(cell.title, layout.cellWidth, measure, 1)[0] ?? "", centre, titleTop + (layout.titleLineHeight - layout.titleSize) / 2);
    const record = records.get(cell.key);
    if (settings.titles === "record" && record) {
      context.font = recordFont;
      context.globalAlpha = 0.62;
      drawRecord(context, recordText(record), centre, titleTop + layout.titleLineHeight + layout.recordGap + (layout.recordLineHeight - layout.recordSize) / 2, layout.cellWidth, layout.recordSize);
      context.globalAlpha = 1;
    }
  });

  const type = "image/jpeg";
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
  if (!blob) throw new Error("이미지를 만들 수 없습니다");
  return blob;
}

/** Writes a record's line centred on `centre`: the summary, cut to fit, then a star and the score. */
function drawRecord(context: CanvasRenderingContext2D, { score, summary }: ReturnType<typeof recordText>, centre: number, top: number, maxWidth: number, size: number) {
  const measure = (value: string) => context.measureText(value).width;
  const [iconWidth, iconHeight, , , path] = faStar.icon;
  const starHeight = size * 0.9;
  const starWidth = starHeight * iconWidth / iconHeight;
  const before = score && summary ? " · " : "";
  const after = score ? ` ${score}` : "";
  const scoreWidth = score ? measure(before) + starWidth + measure(after) : 0;
  const summaryText = summary ? wrapTitle(summary, Math.max(0, maxWidth - scoreWidth), measure, 1)[0] ?? "" : "";
  const left = centre - (measure(summaryText) + scoreWidth) / 2;
  context.textAlign = "left";
  context.fillText(`${summaryText}${before}`, left, top);
  if (!score) return;
  const starLeft = left + measure(`${summaryText}${before}`);
  context.save();
  context.translate(starLeft, top + (size - starHeight) / 2);
  context.scale(starHeight / iconHeight, starHeight / iconHeight);
  context.fill(new Path2D(typeof path === "string" ? path : path.join(" ")));
  context.restore();
  context.fillText(after, starLeft + starWidth, top);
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
