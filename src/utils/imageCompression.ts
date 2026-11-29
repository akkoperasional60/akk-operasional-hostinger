import { compressImageForUpload } from './imageCompressor';

export interface ImageCompressionOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  maxDataUrlLength?: number;
}

const DEFAULT_MAX_DATA_URL_LENGTH = 280_000;

export function compressCanvasToJpegDataUrl(
  canvas: HTMLCanvasElement,
  initialQuality = 0.72,
  maxDataUrlLength = DEFAULT_MAX_DATA_URL_LENGTH
): string {
  const candidates = Array.from(
    new Set([initialQuality, 0.62, 0.52, 0.42, 0.35].filter(q => q <= initialQuality && q > 0))
  );
  let output = canvas.toDataURL('image/jpeg', candidates[0] ?? 0.72);
  for (const q of candidates.slice(1)) {
    if (output.length <= maxDataUrlLength) break;
    output = canvas.toDataURL('image/jpeg', q);
  }
  if (!output.startsWith('data:image/jpeg;base64,/')) {
    throw new Error('Hasil kompresi gambar tidak valid.');
  }
  return output;
}

/**
 * Compresses camera / gallery photos client-side before upload:
 * resizes longest edge to max 1024px and encodes JPEG at quality ~0.72
 * so mobile 4G uploads shrink from ~3-8MB down to ~120-200KB.
 */
export async function compressImageToJpeg(
  source: File | Blob | string,
  options: ImageCompressionOptions = {}
): Promise<string> {
  const maxTargetBytes = options.maxDataUrlLength
    ? Math.round((options.maxDataUrlLength * 3) / 4)
    : 200 * 1024;
  const result = await compressImageForUpload(source, {
    maxWidth: options.maxWidth ?? 1024,
    maxHeight: options.maxHeight ?? 1024,
    quality: options.quality ?? 0.72,
    maxTargetBytes
  });
  return result.dataUrl;
}

/**
 * Exports a compact signature image from a canvas (1x logical size) so 4-signature
 * departure forms stay lightweight (~15-30KB each instead of hundreds of KB).
 */
export function exportCompactSignatureDataUrl(canvas: HTMLCanvasElement): string {
  const maxWidth = 360;
  if (canvas.width <= maxWidth) {
    return canvas.toDataURL('image/png');
  }
  const ratio = maxWidth / canvas.width;
  const out = document.createElement('canvas');
  out.width = maxWidth;
  out.height = Math.max(80, Math.round(canvas.height * ratio));
  const ctx = out.getContext('2d', { alpha: false });
  if (!ctx) return canvas.toDataURL('image/png');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}
