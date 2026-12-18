// JPEG のセグメントの読み書き（APP1 = Exif、APP2 = ICC、SOF = 寸法）。設計書 4.4・4.6・4.7
import { ByteReader, EXIF_HEADER, asciiBytes, concat, startsWith } from './bytes';

export interface JpegSegment {
  marker: number; // 0xE0 など（FF の次の 1 バイト）
  offset: number; // FF の位置
  dataStart: number; // 長さ 2 バイトの直後
  dataEnd: number; // セグメントの終わり（次のマーカーの位置）
}

export interface ParsedJpeg {
  segments: JpegSegment[];
  /** SOS（画像データ）の FF の位置。見つからなければ -1 */
  sosOffset: number;
}

/** APP1 の中身（"Exif\0\0" ＋ TIFF）の上限から求めた TIFF 部分の上限 */
export const MAX_JPEG_EXIF_TIFF = 65535 - 2 - EXIF_HEADER.length;
/** 1 つの APP2 に入る ICC プロファイル本体の上限 */
export const MAX_ICC_PER_APP2 = 65535 - 2 - 14;

const ICC_SIG = asciiBytes('ICC_PROFILE\0');

/** SOS の手前までのセグメントを読む。壊れていたらそこで止める（例外にしない） */
export function parseJpeg(b: Uint8Array): ParsedJpeg {
  const r = new ByteReader(b);
  const segments: JpegSegment[] = [];
  if (b[0] !== 0xff || b[1] !== 0xd8) return { segments, sosOffset: -1 };
  let p = 2;
  while (p + 1 < b.length) {
    if (b[p] !== 0xff) break; // マーカーでない → 壊れている
    let m = b[p + 1];
    // 詰め物の FF を飛ばす
    while (m === 0xff && p + 2 < b.length) {
      p++;
      m = b[p + 1];
    }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      p += 2; // 長さを持たないマーカー
      continue;
    }
    if (m === 0xda) return { segments, sosOffset: p };
    if (m === 0xd9) break; // EOI
    const len = r.u16(p + 2);
    if (len === undefined || len < 2 || p + 2 + len > b.length) break;
    segments.push({ marker: m, offset: p, dataStart: p + 4, dataEnd: p + 2 + len });
    p += 2 + len;
  }
  return { segments, sosOffset: -1 };
}

const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** SOF から幅・高さを読む */
export function readJpegSize(b: Uint8Array, parsed = parseJpeg(b)): { width: number; height: number } | null {
  const r = new ByteReader(b);
  for (const s of parsed.segments) {
    if (!SOF_MARKERS.has(s.marker)) continue;
    const height = r.u16(s.dataStart + 1);
    const width = r.u16(s.dataStart + 3);
    if (!width || !height) return null;
    return { width, height };
  }
  return null;
}

/** 最初の Exif の APP1 から TIFF 部分を取り出す */
export function extractJpegExif(b: Uint8Array, parsed = parseJpeg(b)): Uint8Array | null {
  for (const s of parsed.segments) {
    if (s.marker === 0xe1 && startsWith(b, EXIF_HEADER, s.dataStart)) {
      return b.subarray(s.dataStart + EXIF_HEADER.length, s.dataEnd);
    }
  }
  return null;
}

/**
 * APP2 の ICC_PROFILE を通し番号どおりにつなげる。
 * 一部が欠けている・番号がおかしい場合は broken を返す。
 */
export function extractJpegIcc(
  b: Uint8Array,
  parsed = parseJpeg(b),
): { icc: Uint8Array | null; broken: boolean } {
  const chunks = new Map<number, Uint8Array>();
  let total = 0;
  let found = false;
  let broken = false;
  for (const s of parsed.segments) {
    if (s.marker !== 0xe2 || !startsWith(b, ICC_SIG, s.dataStart)) continue;
    found = true;
    const seq = b[s.dataStart + 12];
    const count = b[s.dataStart + 13];
    if (seq === undefined || count === undefined || seq < 1 || count < 1 || seq > count) {
      broken = true;
      continue;
    }
    if (total && total !== count) broken = true;
    total = count;
    chunks.set(seq, b.subarray(s.dataStart + 14, s.dataEnd));
  }
  if (!found) return { icc: null, broken: false };
  if (broken || chunks.size !== total) return { icc: null, broken: true };
  const parts: Uint8Array[] = [];
  for (let i = 1; i <= total; i++) parts.push(chunks.get(i)!);
  return { icc: concat(parts), broken: false };
}

function segment(marker: number, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + data.length);
  out[0] = 0xff;
  out[1] = marker;
  out[2] = ((data.length + 2) >> 8) & 0xff;
  out[3] = (data.length + 2) & 0xff;
  out.set(data, 4);
  return out;
}

/**
 * ブラウザが書き出した JPEG に EXIF と ICC を入れ直す（設計書 4.7.5）。
 * - APP0（JFIF）が先頭にあればその直後、なければ SOI の直後に APP1・APP2 を置く
 * - ブラウザが付けた APP1〜APP15 は取り除く
 * tiff は MAX_JPEG_EXIF_TIFF 以下であること（呼び出し側で確かめる）
 */
export function rebuildJpeg(encoded: Uint8Array, tiff: Uint8Array | null, icc: Uint8Array | null): Uint8Array {
  const parsed = parseJpeg(encoded);
  if (parsed.sosOffset < 0) throw new Error('JPEG の構造を読めません');
  if (tiff && tiff.length > MAX_JPEG_EXIF_TIFF) throw new Error('EXIF が APP1 に収まりません');

  const parts: Uint8Array[] = [encoded.subarray(0, 2)];
  const segs = parsed.segments;
  let i = 0;
  if (segs[0]?.marker === 0xe0) {
    parts.push(encoded.subarray(segs[0].offset, segs[0].dataEnd));
    i = 1;
  }
  if (tiff) parts.push(segment(0xe1, concat([EXIF_HEADER, tiff])));
  if (icc) {
    const count = Math.ceil(icc.length / MAX_ICC_PER_APP2);
    if (count > 255) throw new Error('ICC プロファイルが大きすぎます');
    for (let n = 0; n < count; n++) {
      const body = icc.subarray(n * MAX_ICC_PER_APP2, (n + 1) * MAX_ICC_PER_APP2);
      parts.push(segment(0xe2, concat([ICC_SIG, Uint8Array.of(n + 1, count), body])));
    }
  }
  for (; i < segs.length; i++) {
    const s = segs[i];
    if (s.marker >= 0xe1 && s.marker <= 0xef) continue; // ブラウザが付けた APP1〜APP15
    parts.push(encoded.subarray(s.offset, s.dataEnd));
  }
  parts.push(encoded.subarray(parsed.sosOffset));
  return concat(parts);
}
