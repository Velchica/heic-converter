// HEIF（ISOBMFF）のボックス解析。メイン画像の寸法（ispe）・色（colr）・EXIF を取り出す。設計書 4.4・4.6・4.7.1
// 壊れたデータでも例外で止めず、読めなかった部分は捨てる（設計書 4.7.4）。
// 読むのは meta とその直下（入れ子は 3 段まで）だけで、再帰はしないため、深さの上限は構造上守られる。
import { ByteReader } from './bytes';

export interface Box {
  type: string;
  start: number; // ボックスの先頭
  dataStart: number; // ヘッダーの直後
  end: number;
}

/** [start, end) の範囲にあるボックスを並べる */
export function readBoxes(r: ByteReader, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let p = start;
  while (p + 8 <= end) {
    let size = r.u32(p);
    const type = r.ascii(p + 4, 4);
    if (size === undefined || type === undefined) break;
    let header = 8;
    if (size === 1) {
      const large = r.u64(p + 8);
      if (large === undefined) break;
      size = large;
      header = 16;
    } else if (size === 0) {
      size = end - p; // ファイル（親）の終わりまで
    }
    if (size < header || p + size > end) break;
    boxes.push({ type, start: p, dataStart: p + header, end: p + size });
    p += size;
  }
  return boxes;
}

export type Colr =
  | { type: 'icc'; icc: Uint8Array }
  | { type: 'nclx'; primaries: number; transfer: number; matrix: number; fullRange: boolean };

export interface HeifInfo {
  primaryId: number | null;
  /** メイン画像の ispe（回転前の寸法。画素数の確認に使う） */
  width: number | null;
  height: number | null;
  /** メイン画像の色の情報。prof（ICC）があればそれ、なければ nclx */
  colr: Colr | null;
  /** EXIF（TIFF ヘッダーから） */
  exif: Uint8Array | null;
  /** EXIF のアイテムはあるが読めなかった */
  exifBroken: boolean;
}

interface Extent {
  offset: number;
  length: number;
}
interface ItemLocation {
  method: number;
  baseOffset: number;
  extents: Extent[];
}

export function parseHeif(b: Uint8Array): HeifInfo {
  const r = new ByteReader(b);
  const info: HeifInfo = { primaryId: null, width: null, height: null, colr: null, exif: null, exifBroken: false };
  const top = readBoxes(r, 0, b.length);
  const meta = top.find((x) => x.type === 'meta');
  if (!meta) return info;
  // meta は FullBox（version・flags の 4 バイト）
  const children = readBoxes(r, meta.dataStart + 4, meta.end);
  const find = (t: string) => children.find((x) => x.type === t);

  const pitm = find('pitm');
  if (pitm) {
    const v = r.u8(pitm.dataStart);
    info.primaryId = (v === 0 ? r.u16(pitm.dataStart + 4) : r.u32(pitm.dataStart + 4)) ?? null;
  }
  const itemTypes = readIinf(r, find('iinf'));
  const locations = readIloc(r, find('iloc'));
  const refs = readIref(r, find('iref'));
  const idat = find('idat');

  // 色・寸法（iprp → ipco・ipma）
  const iprp = find('iprp');
  if (iprp && info.primaryId !== null) {
    const iprpChildren = readBoxes(r, iprp.dataStart, iprp.end);
    const ipco = iprpChildren.find((x) => x.type === 'ipco');
    const props = ipco ? readBoxes(r, ipco.dataStart, ipco.end) : [];
    const assoc = readIpma(r, iprpChildren.filter((x) => x.type === 'ipma'));
    const indexes = assoc.get(info.primaryId) ?? [];
    let icc: Colr | null = null;
    let nclx: Colr | null = null;
    for (const idx of indexes) {
      const p = props[idx - 1];
      if (!p) continue;
      if (p.type === 'ispe' && info.width === null) {
        const w = r.u32(p.dataStart + 4);
        const h = r.u32(p.dataStart + 8);
        if (w && h) {
          info.width = w;
          info.height = h;
        }
      } else if (p.type === 'colr') {
        const kind = r.ascii(p.dataStart, 4);
        if ((kind === 'prof' || kind === 'rICC') && !icc) {
          const data = r.slice(p.dataStart + 4, p.end - p.dataStart - 4);
          if (data && data.length > 0) icc = { type: 'icc', icc: data };
        } else if (kind === 'nclx' && !nclx) {
          const pr = r.u16(p.dataStart + 4);
          const tr = r.u16(p.dataStart + 6);
          const mx = r.u16(p.dataStart + 8);
          const fr = r.u8(p.dataStart + 10);
          if (pr !== undefined && tr !== undefined && mx !== undefined && fr !== undefined) {
            nclx = { type: 'nclx', primaries: pr, transfer: tr, matrix: mx, fullRange: (fr & 0x80) !== 0 };
          }
        }
      }
    }
    info.colr = icc ?? nclx;
  }

  // EXIF: 種類が Exif のアイテム。メイン画像を cdsc で参照するものを優先する
  const exifIds = [...itemTypes].filter(([, t]) => t === 'Exif').map(([id]) => id);
  if (exifIds.length > 0) {
    const forPrimary = exifIds.find((id) => refs.some((x) => x.type === 'cdsc' && x.from === id && x.to.includes(info.primaryId!)));
    const id = forPrimary ?? exifIds[0];
    const data = readItemData(r, locations.get(id), idat);
    const tiff = data ? exifPayloadToTiff(data) : null;
    if (tiff) info.exif = tiff;
    else info.exifBroken = true;
  }
  return info;
}

function readIinf(r: ByteReader, box: Box | undefined): Map<number, string> {
  const types = new Map<number, string>();
  if (!box) return types;
  const v = r.u8(box.dataStart);
  const start = box.dataStart + 4 + (v === 0 ? 2 : 4);
  for (const infe of readBoxes(r, start, box.end)) {
    if (infe.type !== 'infe') continue;
    const iv = r.u8(infe.dataStart);
    if (iv === undefined || iv < 2) continue; // version 0・1 は種類を持たない
    const id = iv === 2 ? r.u16(infe.dataStart + 4) : r.u32(infe.dataStart + 4);
    const typeOffset = infe.dataStart + 4 + (iv === 2 ? 2 : 4) + 2;
    const type = r.ascii(typeOffset, 4);
    if (id !== undefined && type !== undefined) types.set(id, type);
  }
  return types;
}

function readIloc(r: ByteReader, box: Box | undefined): Map<number, ItemLocation> {
  const out = new Map<number, ItemLocation>();
  if (!box) return out;
  const v = r.u8(box.dataStart);
  let p = box.dataStart + 4;
  const s1 = r.u8(p);
  const s2 = r.u8(p + 1);
  if (v === undefined || v > 2 || s1 === undefined || s2 === undefined) return out;
  const offsetSize = s1 >> 4;
  const lengthSize = s1 & 15;
  const baseOffsetSize = s2 >> 4;
  const indexSize = v >= 1 ? s2 & 15 : 0;
  p += 2;
  const count = v < 2 ? r.u16(p) : r.u32(p);
  if (count === undefined) return out;
  p += v < 2 ? 2 : 4;
  for (let i = 0; i < count && p < box.end; i++) {
    const id = v < 2 ? r.u16(p) : r.u32(p);
    p += v < 2 ? 2 : 4;
    let method = 0;
    if (v >= 1) {
      method = (r.u16(p) ?? 0) & 15;
      p += 2;
    }
    p += 2; // data_reference_index
    const base = r.uint(p, baseOffsetSize);
    p += baseOffsetSize;
    const extentCount = r.u16(p);
    p += 2;
    if (id === undefined || base === undefined || extentCount === undefined) return out;
    const extents: Extent[] = [];
    for (let e = 0; e < extentCount; e++) {
      p += indexSize;
      const offset = r.uint(p, offsetSize);
      p += offsetSize;
      const length = r.uint(p, lengthSize);
      p += lengthSize;
      if (offset === undefined || length === undefined) return out;
      extents.push({ offset, length });
    }
    out.set(id, { method, baseOffset: base, extents });
  }
  return out;
}

interface Ref {
  type: string;
  from: number;
  to: number[];
}

function readIref(r: ByteReader, box: Box | undefined): Ref[] {
  const refs: Ref[] = [];
  if (!box) return refs;
  const v = r.u8(box.dataStart);
  const idSize = v === 0 ? 2 : 4;
  for (const c of readBoxes(r, box.dataStart + 4, box.end)) {
    let p = c.dataStart;
    const from = r.uint(p, idSize);
    p += idSize;
    const n = r.u16(p);
    p += 2;
    if (from === undefined || n === undefined) continue;
    const to: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = r.uint(p, idSize);
      p += idSize;
      if (t === undefined) break;
      to.push(t);
    }
    refs.push({ type: c.type, from, to });
  }
  return refs;
}

function readIpma(r: ByteReader, boxes: Box[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const box of boxes) {
    const v = r.u8(box.dataStart);
    const flags = r.u32(box.dataStart) ?? 0;
    const wide = (flags & 1) === 1;
    let p = box.dataStart + 4;
    const count = r.u32(p);
    p += 4;
    if (v === undefined || count === undefined) continue;
    for (let i = 0; i < count && p < box.end; i++) {
      const id = v < 1 ? r.u16(p) : r.u32(p);
      p += v < 1 ? 2 : 4;
      const n = r.u8(p);
      p += 1;
      if (id === undefined || n === undefined) break;
      const list: number[] = [];
      for (let k = 0; k < n; k++) {
        const raw = wide ? r.u16(p) : r.u8(p);
        p += wide ? 2 : 1;
        if (raw === undefined) break;
        list.push(raw & (wide ? 0x7fff : 0x7f));
      }
      out.set(id, list);
    }
  }
  return out;
}

const MAX_ITEM_SIZE = 16 * 1024 * 1024;

function readItemData(r: ByteReader, loc: ItemLocation | undefined, idat: Box | undefined): Uint8Array | null {
  if (!loc || loc.extents.length === 0) return null;
  let areaStart = 0;
  let areaEnd = r.length;
  if (loc.method === 1) {
    if (!idat) return null;
    areaStart = idat.dataStart;
    areaEnd = idat.end;
  } else if (loc.method !== 0) {
    return null; // 方式 2（アイテム参照）は扱わない
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  for (const e of loc.extents) {
    const start = areaStart + loc.baseOffset + e.offset;
    const length = e.length === 0 ? areaEnd - start : e.length;
    if (start < areaStart || length < 0 || start + length > areaEnd) return null;
    total += length;
    if (total > MAX_ITEM_SIZE) return null;
    parts.push(r.bytes.subarray(start, start + length));
  }
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** HEIF の Exif アイテム: 先頭 4 バイトが「その直後から TIFF ヘッダーまでのバイト数」 */
function exifPayloadToTiff(data: Uint8Array): Uint8Array | null {
  const r = new ByteReader(data);
  const skip = r.u32(0);
  if (skip === undefined) return null;
  const start = 4 + skip;
  if (isTiffHeader(data, start)) return data.subarray(start);
  // 値がおかしいファイルへの備え: 先頭付近から TIFF ヘッダーを探す
  for (let i = 0; i < Math.min(64, data.length - 4); i++) if (isTiffHeader(data, i)) return data.subarray(i);
  return null;
}

function isTiffHeader(b: Uint8Array, o: number): boolean {
  return (
    o + 8 <= b.length &&
    ((b[o] === 0x49 && b[o + 1] === 0x49 && b[o + 2] === 0x2a && b[o + 3] === 0) ||
      (b[o] === 0x4d && b[o + 1] === 0x4d && b[o + 2] === 0 && b[o + 3] === 0x2a))
  );
}
