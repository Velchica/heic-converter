// OffscreenCanvas に描いて JPG / PNG に書き出す（設計書 4.4.1 の 5・6、4.5）
import type { OutputFormat } from '../app/settings';

export type Source =
  | { kind: 'imageData'; imageData: ImageData; hasAlpha: boolean }
  | { kind: 'bitmap'; bitmap: ImageBitmap; orientation: number };

/** Orientation 5〜8 は幅と高さが入れ替わる */
export function orientedSize(w: number, h: number, orientation: number): { width: number; height: number } {
  return orientation >= 5 && orientation <= 8 ? { width: h, height: w } : { width: w, height: h };
}

/** EXIF の Orientation に従って描くための変換行列（w・h は元の寸法） */
export function orientationTransform(o: number, w: number, h: number): [number, number, number, number, number, number] {
  switch (o) {
    case 2:
      return [-1, 0, 0, 1, w, 0];
    case 3:
      return [-1, 0, 0, -1, w, h];
    case 4:
      return [1, 0, 0, -1, 0, h];
    case 5:
      return [0, 1, 1, 0, 0, 0];
    case 6:
      return [0, 1, -1, 0, h, 0];
    case 7:
      return [0, -1, -1, 0, h, w];
    case 8:
      return [0, -1, 1, 0, 0, w];
    default:
      return [1, 0, 0, 1, 0, 0];
  }
}

/** 透明部分を白の上に合成する（JPG 出力。putImageData は合成しないため自前で行う） */
function flattenOnWhite(d: Uint8ClampedArray): void {
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 255) continue;
    const k = a / 255;
    d[i] = d[i] * k + 255 * (1 - k);
    d[i + 1] = d[i + 1] * k + 255 * (1 - k);
    d[i + 2] = d[i + 2] * k + 255 * (1 - k);
    d[i + 3] = 255;
  }
}

export async function render(
  src: Source,
  format: OutputFormat,
  quality: number,
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  let width: number;
  let height: number;
  let canvas: OffscreenCanvas;
  if (src.kind === 'imageData') {
    ({ width, height } = src.imageData);
    canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d')!;
    if (format === 'jpeg' && src.hasAlpha) flattenOnWhite(src.imageData.data);
    ctx.putImageData(src.imageData, 0, 0);
  } else {
    const { bitmap, orientation } = src;
    ({ width, height } = orientedSize(bitmap.width, bitmap.height, orientation));
    canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d')!;
    if (format === 'jpeg') {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.setTransform(...orientationTransform(orientation, bitmap.width, bitmap.height));
    ctx.drawImage(bitmap, 0, 0);
  }
  try {
    const blob =
      format === 'jpeg'
        ? await canvas.convertToBlob({ type: 'image/jpeg', quality: quality / 100 })
        : await canvas.convertToBlob({ type: 'image/png' });
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
  } finally {
    // 大きな Canvas のメモリを早めに手放す
    canvas.width = 1;
    canvas.height = 1;
  }
}
