// ファイルの先頭バイトから形式を判定する（設計書 4.2）。拡張子は使わない。
import { ByteReader } from './bytes';

export type InputFormat = 'heif' | 'jpeg' | 'png' | 'webp';

/** 判定に読む先頭のバイト数 */
export const DETECT_BYTES = 4096;

const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'msf1']);
const AVIF_BRANDS = new Set(['avif', 'avis']);

export function detectFormat(head: Uint8Array): InputFormat | null {
  const r = new ByteReader(head);
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (r.u32(0) === 0x89504e47 && r.u32(4) === 0x0d0a1a0a) return 'png';
  if (r.ascii(0, 4) === 'RIFF' && r.ascii(8, 4) === 'WEBP') return 'webp';
  if (r.ascii(4, 4) === 'ftyp') return detectHeifBrands(r);
  return null;
}

function detectHeifBrands(r: ByteReader): InputFormat | null {
  const size = r.u32(0);
  if (size === undefined || size < 16) return null;
  const brands: string[] = [];
  const major = r.ascii(8, 4);
  if (major) brands.push(major);
  // 12〜15 は minor_version。16 から compatible_brands が 4 バイトずつ並ぶ
  const end = Math.min(size, r.length);
  for (let o = 16; o + 4 <= end; o += 4) {
    const b = r.ascii(o, 4);
    if (b) brands.push(b);
  }
  if (brands.some((b) => AVIF_BRANDS.has(b))) return null;
  return brands.some((b) => HEIF_BRANDS.has(b)) ? 'heif' : null;
}
