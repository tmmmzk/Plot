import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, vi } from "vitest";

import { setLanguage } from "../src/i18n";

// jsdom reports an English browser; the tests read the Korean screen, which a new visitor in Korea sees.
setLanguage("ko");
afterEach(() => {
  cleanup();
  setLanguage("ko");
});

// jsdom has no pointer capture; capturing only keeps a drag's moves coming to the same element.
Element.prototype.setPointerCapture ??= () => {};
Element.prototype.releasePointerCapture ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;

// jsdom lays nothing out, so a size observer would never report; components only need to start one.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
// No media query matches: a wide screen with a mouse and motion allowed.
window.matchMedia ??= (query: string) => ({
  matches: false, media: query, onchange: null,
  addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false
});
// Nothing scrolls into view either, so a list never asks for its next page by itself.
globalThis.IntersectionObserver ??= class {
  readonly root = null;
  readonly rootMargin = "";
  readonly thresholds = [];
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
};

// NumberFlow's custom element animates in a real browser only; tests read the number as text.
vi.mock("@number-flow/react", () => ({
  default: ({ value, format, prefix = "", suffix = "" }: { value: number; format?: Intl.NumberFormatOptions; prefix?: string; suffix?: string }) =>
    createElement("span", null, `${prefix}${new Intl.NumberFormat("ko-KR", format).format(value)}${suffix}`)
}));
