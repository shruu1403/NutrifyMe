"use client";

/**
 * Client-side photo prep for Snap logging (PRD 5.6): decode, cap the long
 * side at 1024px, encode JPEG, and step the quality down until it's under
 * ~500 KB. Runs entirely in the browser — the original never leaves it.
 */

const MAX_SIDE = 1024;
const MAX_BYTES = 500 * 1024;

export async function compressImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is not supported in this browser.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    let quality = 0.8;
    let blob = await toJpeg(canvas, quality);
    while (blob && blob.size > MAX_BYTES && quality > 0.4) {
      quality -= 0.15;
      blob = await toJpeg(canvas, quality);
    }
    if (!blob) throw new Error("We couldn't process that photo. Please try another one.");
    return blob;
  } finally {
    bitmap.close();
  }
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}
