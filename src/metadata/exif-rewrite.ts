// EXIF（TIFF 構造）の解析・取捨選択・組み立て直し（設計書 4.7.4）
import { ByteReader } from '../formats/bytes';
import { TAG, classifyTag, type ExifCategory } from './exif-tags';

export interface ExifEntry {
  tag: number;
  type: number;
  count: number;
  /** 値のバイト列（元のバイト順のまま） */
  value: Uint8Array;
}

export interface ParsedExif {
  little: boolean;
  ifd0: ExifEntry[];
  exif: ExifEntry[];
  gps: ExifEntry[];
  interop: ExifEntry[];
  /** 範囲外・不明な型などで捨てたタグや IFD があった */
  partial: boolean;
}

export class ExifParseError extends Error {}

/** 型ごとの 1 個あたりのバイト数 */
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 129: 1 };
const MAX_ENTRIES = 1000;

/** TIFF ヘッダーから始まるバイト列を解析する。ヘッダー自体が読めなければ ExifParseError */
export function parseExif(tiff: Uint8Array): ParsedExif {
  const r = new ByteReader(tiff);
  const bo = r.ascii(0, 2);
  if (bo !== 'II' && bo !== 'MM') throw new ExifParseError('TIFF ヘッダーがありません');
  const little = bo === 'II';
  if (r.u16(2, little) !== 42) throw new ExifParseError('TIFF ヘッダーが不正です');
  const ifd0Offset = r.u32(4, little);
  if (ifd0Offset === undefined) throw new ExifParseError('IFD0 の位置を読めません');

  const result: ParsedExif = { little, ifd0: [], exif: [], gps: [], interop: [], partial: false };
  const visited = new Set<number>();

  const readIfd = (offset: number): ExifEntry[] => {
    if (visited.has(offset)) {
      result.partial = true; // 同じ IFD をたどり直している（循環）
      return [];
    }
    visited.add(offset);
    const n = r.u16(offset, little);
    if (n === undefined || n > MAX_ENTRIES || !r.has(offset + 2, n * 12)) {
      result.partial = true;
      return [];
    }
    const entries: ExifEntry[] = [];
    for (let i = 0; i < n; i++) {
      const e = offset + 2 + i * 12;
      const tag = r.u16(e, little)!;
      const type = r.u16(e + 2, little)!;
      const count = r.u32(e + 4, little)!;
      const unit = TYPE_SIZE[type];
      if (!unit) {
        result.partial = true;
        continue;
      }
      const size = unit * count;
      let value: Uint8Array | undefined;
      if (size <= 4) value = r.slice(e + 8, size);
      else {
        const vo = r.u32(e + 8, little)!;
        value = r.slice(vo, size);
      }
      if (!value) {
        result.partial = true;
        continue;
      }
      entries.push({ tag, type, count, value });
    }
    return entries;
  };

  const pointerOf = (entries: ExifEntry[], tag: number): number | undefined => {
    const e = entries.find((x) => x.tag === tag);
    if (!e || e.count < 1) return undefined;
    const v = new ByteReader(e.value);
    if (e.type === 4 || e.type === 13) return v.u32(0, little);
    if (e.type === 3) return v.u16(0, little);
    return undefined;
  };

  result.ifd0 = readIfd(ifd0Offset);
  // 規格どおりでないファイルに備え、ポインターは IFD0・Exif IFD のどちらにあってもたどる
  const exifPtr = pointerOf(result.ifd0, TAG.ExifIFDPointer);
  if (exifPtr !== undefined) result.exif = readIfd(exifPtr);
  const gpsPtr = pointerOf(result.ifd0, TAG.GPSInfoIFDPointer) ?? pointerOf(result.exif, TAG.GPSInfoIFDPointer);
  if (gpsPtr !== undefined) result.gps = readIfd(gpsPtr);
  const interopPtr = pointerOf(result.exif, TAG.InteropIFDPointer) ?? pointerOf(result.ifd0, TAG.InteropIFDPointer);
  if (interopPtr !== undefined) result.interop = readIfd(interopPtr);
  return result;
}

/** IFD0 の Orientation（なければ 1。1〜8 以外も 1） */
export function getOrientation(p: ParsedExif): number {
  const e = p.ifd0.find((x) => x.tag === TAG.Orientation) ?? p.exif.find((x) => x.tag === TAG.Orientation);
  if (!e || e.type !== 3 || e.count < 1) return 1;
  const v = new ByteReader(e.value).u16(0, p.little) ?? 1;
  return v >= 1 && v <= 8 ? v : 1;
}

export interface RewriteOptions {
  keep: ReadonlySet<ExifCategory>;
  width: number;
  height: number;
  dropMakerNote?: boolean;
}

/**
 * 設定に従ってタグを取捨選択し、TIFF を組み立て直す。残すものがなければ null。
 * Orientation は 1、幅・高さは変換後の値に書き換える（元にあるときだけ）。IFD1（サムネイル）は出力しない。
 */
export function rewriteExif(p: ParsedExif, opt: RewriteOptions): Uint8Array | null {
  if (opt.keep.size === 0) return null;
  const little = p.little;

  const short = (v: number) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v, little);
    return b;
  };
  const long = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, little);
    return b;
  };

  const filter = (entries: ExifEntry[]): ExifEntry[] => {
    const out: ExifEntry[] = [];
    for (const e of entries) {
      const c = classifyTag(e.tag);
      if (c.kind === 'category') {
        if (!opt.keep.has(c.category)) continue;
        if (opt.dropMakerNote && e.tag === TAG.MakerNote) continue;
        out.push(e);
        continue;
      }
      switch (c.system) {
        case 'base':
          out.push(e);
          break;
        case 'orientation':
          out.push({ tag: e.tag, type: 3, count: 1, value: short(1) });
          break;
        case 'dimension': {
          const v = e.tag === TAG.ImageWidth || e.tag === TAG.PixelXDimension ? opt.width : opt.height;
          out.push({ tag: e.tag, type: 4, count: 1, value: long(v) });
          break;
        }
        // pointer は作り直す、drop は捨てる
      }
    }
    return out;
  };

  const ifd0 = filter(p.ifd0);
  const exif = filter(p.exif);
  const gps = opt.keep.has('gps') ? p.gps.filter((e) => e.tag !== TAG.GPSInfoIFDPointer) : [];
  const interop = p.interop.filter((e) => e.tag !== TAG.InteropIFDPointer);

  // ポインター（値は後で埋める）。中身が空の IFD は、それを指すタグごと出さない
  const needInterop = interop.length > 0;
  const needExif = exif.length > 0 || needInterop;
  const needGps = gps.length > 0;
  const placeholder = () => ({ type: 4, count: 1, value: new Uint8Array(4) });
  const exifPtr: ExifEntry = { tag: TAG.ExifIFDPointer, ...placeholder() };
  const gpsPtr: ExifEntry = { tag: TAG.GPSInfoIFDPointer, ...placeholder() };
  const interopPtr: ExifEntry = { tag: TAG.InteropIFDPointer, ...placeholder() };
  if (needExif) ifd0.push(exifPtr);
  if (needGps) ifd0.push(gpsPtr);
  if (needInterop) exif.push(interopPtr);
  if (ifd0.length === 0) return null;

  const ifds = [ifd0, needExif ? exif : null, needGps ? gps : null, needInterop ? interop : null];
  for (const ifd of ifds) ifd?.sort((a, b) => a.tag - b.tag);

  // 配置: ヘッダー(8) → IFD0 → Exif → GPS → Interop → 値の領域
  const ifdSize = (n: number) => 2 + n * 12 + 4;
  const offsets: number[] = [];
  let pos = 8;
  for (const ifd of ifds) {
    offsets.push(pos);
    if (ifd) pos += ifdSize(ifd.length);
  }
  if (needExif) exifPtr.value = long(offsets[1]);
  if (needGps) gpsPtr.value = long(offsets[2]);
  if (needInterop) interopPtr.value = long(offsets[3]);

  // 値の領域の大きさを先に求める（偶数境界にそろえる）
  let dataSize = 0;
  for (const ifd of ifds) for (const e of ifd ?? []) if (e.value.length > 4) dataSize += e.value.length + (e.value.length & 1);
  const out = new Uint8Array(pos + dataSize);
  const v = new DataView(out.buffer);
  out.set(little ? [0x49, 0x49] : [0x4d, 0x4d], 0);
  v.setUint16(2, 42, little);
  v.setUint32(4, 8, little);

  let dataPos = pos;
  ifds.forEach((ifd, i) => {
    if (!ifd) return;
    let o = offsets[i];
    v.setUint16(o, ifd.length, little);
    o += 2;
    for (const e of ifd) {
      v.setUint16(o, e.tag, little);
      v.setUint16(o + 2, e.type, little);
      v.setUint32(o + 4, e.count, little);
      if (e.value.length <= 4) {
        out.set(e.value, o + 8);
      } else {
        v.setUint32(o + 8, dataPos, little);
        out.set(e.value, dataPos);
        dataPos += e.value.length + (e.value.length & 1);
      }
      o += 12;
    }
    v.setUint32(o, 0, little); // 次の IFD なし（IFD1 は出力しない）
  });
  return out;
}

/** 設定の 3 モードから「残すカテゴリ」を決める（設計書 4.7.2） */
export function keepCategories(
  mode: 'keep-all' | 'custom' | 'remove-all',
  custom: Record<ExifCategory, boolean>,
): Set<ExifCategory> {
  if (mode === 'remove-all') return new Set();
  if (mode === 'keep-all') return new Set<ExifCategory>(['datetime', 'gps', 'camera', 'shooting', 'other']);
  return new Set((Object.keys(custom) as ExifCategory[]).filter((k) => custom[k]));
}
