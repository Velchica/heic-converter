// PNG のチャンクの読み書き（IHDR = 寸法、eXIf = EXIF、iCCP = ICC）。設計書 4.4・4.6・4.7
import { ByteReader, asciiBytes, concat, stripExifHeader } from './bytes';
import { crc32 } from './crc32';

export interface PngChunk {
  type: string;
  offset: number; // 長さフィールドの位置
  dataStart: number;
  dataEnd: number;
}

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

export function parsePng(b: Uint8Array): PngChunk[] {
  const r = new ByteReader(b);
  const chunks: PngChunk[] = [];
  for (let i = 0; i < 8; i++) if (b[i] !== SIGNATURE[i]) return chunks;
  let p = 8;
  while (p + 12 <= b.length) {
    const len = r.u32(p)!;
    const type = r.ascii(p + 4, 4)!;
    if (p + 12 + len > b.length) break; // 途中で切れている
    chunks.push({ type, offset: p, dataStart: p + 8, dataEnd: p + 8 + len });
    p += 12 + len;
    if (type === 'IEND') break;
  }
  return chunks;
}

export function readPngSize(b: Uint8Array, chunks = parsePng(b)): { width: number; height: number } | null {
  const ihdr = chunks[0];
  if (!ihdr || ihdr.type !== 'IHDR' || ihdr.dataEnd - ihdr.dataStart < 8) return null;
  const r = new ByteReader(b);
  const width = r.u32(ihdr.dataStart)!;
  const height = r.u32(ihdr.dataStart + 4)!;
  return width && height ? { width, height } : null;
}

/** eXIf の中身（TIFF）。古いソフトが付けた "Exif\0\0" は取り除く */
export function extractPngExif(b: Uint8Array, chunks = parsePng(b)): Uint8Array | null {
  const c = chunks.find((x) => x.type === 'eXIf');
  return c ? stripExifHeader(b.subarray(c.dataStart, c.dataEnd)) : null;
}

/** iCCP の圧縮されたプロファイル（zlib）。形式がおかしければ broken */
export function extractPngIccCompressed(
  b: Uint8Array,
  chunks = parsePng(b),
): { compressed: Uint8Array | null; broken: boolean } {
  const c = chunks.find((x) => x.type === 'iCCP');
  if (!c) return { compressed: null, broken: false };
  // プロファイル名（1〜79 バイト）＋ \0 ＋ 圧縮方式（0）＋ 圧縮データ
  let nul = -1;
  for (let i = c.dataStart; i < Math.min(c.dataEnd, c.dataStart + 80); i++) {
    if (b[i] === 0) {
      nul = i;
      break;
    }
  }
  if (nul < 0 || nul + 2 > c.dataEnd || b[nul + 1] !== 0) return { compressed: null, broken: true };
  return { compressed: b.subarray(nul + 2, c.dataEnd), broken: false };
}

export function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set(asciiBytes(type), 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** 画像の表示に必要なチャンク。これ以外（ブラウザが付けた sRGB・sBIT・deBG など）は取り除く */
const KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);

/**
 * ブラウザが書き出した PNG に EXIF と ICC を入れ直す（設計書 4.7.5）。
 * - iCCP は IHDR の直後、eXIf は最初の IDAT の直前
 * - iccCompressed は zlib で圧縮済みのプロファイル
 */
export function rebuildPng(
  encoded: Uint8Array,
  tiff: Uint8Array | null,
  iccCompressed: Uint8Array | null,
  iccName = 'ICC Profile',
): Uint8Array {
  const chunks = parsePng(encoded);
  if (chunks[0]?.type !== 'IHDR' || chunks[chunks.length - 1]?.type !== 'IEND') {
    throw new Error('PNG の構造を読めません');
  }
  const parts: Uint8Array[] = [SIGNATURE];
  let exifDone = false;
  for (const c of chunks) {
    if (!KEEP.has(c.type)) continue;
    if (c.type === 'IDAT' && !exifDone) {
      if (tiff) parts.push(makeChunk('eXIf', tiff));
      exifDone = true;
    }
    parts.push(encoded.subarray(c.offset, c.dataEnd + 4));
    if (c.type === 'IHDR' && iccCompressed) {
      parts.push(makeChunk('iCCP', concat([asciiBytes(iccName.slice(0, 79)), Uint8Array.of(0, 0), iccCompressed])));
    }
  }
  return concat(parts);
}
