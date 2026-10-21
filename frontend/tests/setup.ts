import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, vi } from "vitest";

afterEach(cleanup);

// jsdom has no pointer capture; capturing only keeps a drag's moves coming to the same element.
Element.prototype.setPointerCapture ??= () => {};
Element.prototype.releasePointerCapture ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;

// NumberFlow's custom element animates in a real browser only; tests read the number as text.
vi.mock("@number-flow/react", () => ({
  default: ({ value, format, prefix = "", suffix = "" }: { value: number; format?: Intl.NumberFormatOptions; prefix?: string; suffix?: string }) =>
    createElement("span", null, `${prefix}${new Intl.NumberFormat("ko-KR", format).format(value)}${suffix}`)
}));
