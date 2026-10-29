import { type CollageSettings, collagePosterWidth } from "./collageModel";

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

/** Dark text on a light background, light text on a dark one. */
export function textColorOn(background: string) {
  const value = Number.parseInt(background.replace("#", ""), 16);
  const [red, green, blue] = [value >> 16, (value >> 8) & 255, value & 255].map((channel) => {
    const linear = channel / 255;
    return linear <= 0.04045 ? linear / 12.92 : ((linear + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.4 ? "#111111" : "#ffffff";
}
