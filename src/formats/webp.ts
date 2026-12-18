// WebP のチャンクの読み取り（VP8 / VP8L / VP8X = 寸法、EXIF、ICCP）。設計書 4.4・4.6・4.7
import { ByteReader, stripExifHeader } from './bytes';

export interface WebpChunk {
  type: string;
  dataStart: number;
  dataEnd: number;
}

export function parseWebp(b: Uint8Array): WebpChunk[] {
  const r = new ByteReader(b);
  const chunks: WebpChunk[] = [];
  if (r.ascii(0, 4) !== 'RIFF' || r.ascii(8, 4) !== 'WEBP') return chunks;
  const riffEnd = Math.min(b.length, 8 + (r.u32(4, true) ?? 0));
  let p = 12;
  while (p + 8 <= riffEnd) {
    const type = r.ascii(p, 4)!;
    const size = r.u32(p + 4, true)!;
    if (p + 8 + size > riffEnd) break;
    chunks.push({ type, dataStart: p + 8, dataEnd: p + 8 + size });
    p += 8 + size + (size & 1); // 奇数長は 1 バイト詰める
  }
  return chunks;
}

export function readWebpSize(b: Uint8Array, chunks = parseWebp(b)): { width: number; height: number } | null {
  const r = new ByteReader(b);
  const first = chunks[0];
  if (!first) return null;
  const d = first.dataStart;
  let size: { width: number; height: number } | null = null;
  if (first.type === 'VP8X') {
    const w = r.u24le(d + 4);
    const h = r.u24le(d + 7);
    if (w !== undefined && h !== undefined) size = { width: w + 1, height: h + 1 };
  } else if (first.type === 'VP8 ') {
    // フレームタグ 3 バイト ＋ 開始コード 9D 01 2A ＋ 幅・高さ（下位 14 ビット）
    if (b[d + 3] === 0x9d && b[d + 4] === 0x01 && b[d + 5] === 0x2a) {
      const w = r.u16(d + 6, true);
      const h = r.u16(d + 8, true);
      if (w !== undefined && h !== undefined) size = { width: w & 0x3fff, height: h & 0x3fff };
    }
  } else if (first.type === 'VP8L') {
    if (b[d] === 0x2f) {
      const bits = r.u32(d + 1, true);
      if (bits !== undefined) size = { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
  }
  return size && size.width > 0 && size.height > 0 ? size : null;
}

export function extractWebpExif(b: Uint8Array, chunks = parseWebp(b)): Uint8Array | null {
  const c = chunks.find((x) => x.type === 'EXIF');
  return c ? stripExifHeader(b.subarray(c.dataStart, c.dataEnd)) : null;
}

export function extractWebpIcc(b: Uint8Array, chunks = parseWebp(b)): Uint8Array | null {
  const c = chunks.find((x) => x.type === 'ICCP');
  return c ? b.subarray(c.dataStart, c.dataEnd) : null;
}
