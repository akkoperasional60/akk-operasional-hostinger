export interface CompressImageOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  maxTargetBytes?: number;
}

export interface CompressedImageResult {
  dataUrl: string;
  blob: Blob;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
  mimeType: 'image/jpeg';
}

const DEFAULT_MAX_WIDTH = 1024;
const DEFAULT_MAX_HEIGHT = 1024;
const DEFAULT_QUALITY = 0.72;
const DEFAULT_MAX_TARGET_BYTES = 200 * 1024; // ~120-200 KB target

function readSourceAsDataUrl(source: File | Blob | string): Promise<string> {
  if (typeof source === 'string') {
    return Promise.resolve(source);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(source);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Format gambar tidak didukung oleh browser.'));
    img.src = src;
  });
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const header = parts[0] || 'data:image/jpeg;base64';
  const base64 = parts[1] || '';
  const mimeMatch = header.match(/data:([^;]+);/i);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob(
        blob => {
          if (blob) {
            resolve(blob);
          } else {
            try {
              resolve(dataUrlToBlob(canvas.toDataURL('image/jpeg', quality)));
            } catch (err) {
              reject(err);
            }
          }
        },
        'image/jpeg',
        quality
      );
      return;
    }
    try {
      resolve(dataUrlToBlob(canvas.toDataURL('image/jpeg', quality)));
    } catch (err) {
      reject(err);
    }
  });
}

export function formatBytesKb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Mengompresi foto kamera/galeri secara otomatis di browser menggunakan HTML5 Canvas
 * sebelum dikirim ke server/MySQL agar ukuran turun dari 3-8 MB menjadi ~120-200 KB (JPEG).
 */
export async function compressImageForUpload(
  file: File | Blob | string,
  options: CompressImageOptions = {}
): Promise<CompressedImageResult> {
  const maxWidth = options.maxWidth ?? DEFAULT_MAX_WIDTH;
  const maxHeight = options.maxHeight ?? DEFAULT_MAX_HEIGHT;
  const quality = Math.min(0.95, Math.max(0.25, options.quality ?? DEFAULT_QUALITY));
  const maxTargetBytes = options.maxTargetBytes ?? DEFAULT_MAX_TARGET_BYTES;

  const originalBytes =
    typeof file === 'string'
      ? Math.round((file.length * 3) / 4)
      : Number(file.size || 0);

  const rawDataUrl = await readSourceAsDataUrl(file);
  if (!rawDataUrl) {
    throw new Error('Data foto kosong atau gagal dibaca.');
  }

  const img = await loadImageElement(rawDataUrl);
  const srcWidth = img.naturalWidth || img.width || 800;
  const srcHeight = img.naturalHeight || img.height || 600;
  const scale = Math.min(1, maxWidth / srcWidth, maxHeight / srcHeight);
  const width = Math.max(160, Math.round(srcWidth * scale));
  const height = Math.max(160, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Kanvas kompresi foto tidak tersedia di browser.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const qualitySteps = Array.from(
    new Set([quality, 0.64, 0.56, 0.48, 0.4].filter(q => q <= quality && q > 0))
  );

  let selectedQuality = qualitySteps[0] ?? DEFAULT_QUALITY;
  let blob = await canvasToBlob(canvas, selectedQuality);

  for (const q of qualitySteps.slice(1)) {
    if (blob.size <= maxTargetBytes) break;
    selectedQuality = q;
    blob = await canvasToBlob(canvas, q);
  }

  const dataUrl = canvas.toDataURL('image/jpeg', selectedQuality);
  if (!dataUrl.startsWith('data:image/jpeg')) {
    throw new Error('Hasil kompresi JPEG tidak valid.');
  }

  return {
    dataUrl,
    blob,
    originalBytes,
    compressedBytes: blob.size,
    width,
    height,
    mimeType: 'image/jpeg'
  };
}

/**
 * Helper ringkas yang langsung mengembalikan string JPEG Data URL terkompresi.
 */
export async function compressImageFileToDataUrl(
  file: File | Blob | string,
  options: CompressImageOptions = {}
): Promise<string> {
  const result = await compressImageForUpload(file, options);
  return result.dataUrl;
}
