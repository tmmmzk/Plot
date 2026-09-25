/** Shared NumberFlow timings so animated counts move the same way across screens. */
export const numberFlowTransformTiming = {
  duration: 480,
  easing: "linear(0, 0.192 10%, 0.476 20%, 0.693 30%, 0.831 40%, 0.91 50%, 0.955 60%, 0.978 70%, 0.99 80%, 0.997 90%, 1)"
} as const;

export const numberFlowOpacityTiming = {
  duration: 160,
  easing: "cubic-bezier(0.2, 0, 0, 1)"
} as const;
