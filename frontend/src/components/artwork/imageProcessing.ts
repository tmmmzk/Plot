import { useEffect, useState } from "react";
import type { Area } from "react-easy-crop";

export function useObjectUrl(value?: Blob) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!value) {
      setUrl("");
      return;
    }
    const nextUrl = URL.createObjectURL(value);
    setUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [value]);
  return url;
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number, errorMessage: string) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error(errorMessage)), type, quality);
  });
}

export async function cropImageFile({
  area,
  errorMessage,
  file,
  height,
  image,
  quality,
  width
}: {
  area: Area;
  errorMessage: string;
  file: File;
  height: number;
  image: HTMLImageElement;
  quality: number;
  width: number;
}) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error(errorMessage);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height);
  const blob = await canvasBlob(canvas, "image/webp", quality, errorMessage);
  const stem = file.name.replace(/\.[^.]+$/, "") || "image";
  return new File([blob], `${stem}-cropped.webp`, { type: blob.type, lastModified: Date.now() });
}
