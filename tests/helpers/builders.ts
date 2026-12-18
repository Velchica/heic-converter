// テスト用に小さなファイル構造を組み立てる道具
import { asciiBytes, concat } from '../../src/formats/bytes';
import { makeChunk } from '../../src/formats/png';

export interface TagSpec {
  tag: number;
  type: number; // 2=ASCII 3=SHORT 4=LONG 5=RATIONAL 7=UNDEFINED
  value: number | number[] | string | Uint8Array;
}

/** IFD0・Exif・GPS・Interop・IFD1 を持つ TIFF を組み立てる */
export function buildTiff(
  spec: { ifd0: TagSpec[]; exif?: TagSpec[]; gps?: TagSpec[]; interop?: TagSpec[]; ifd1?: TagSpec[] },
  little = true,
): Uint8Array {
  const SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
  const encode = (t: TagSpec): { count: number; bytes: Uint8Array } => {
    if (t.type === 2) {
      const s = asciiBytes(String(t.value) + '\0');
      return { count: s.length, bytes: s };
    }
    if (t.value instanceof Uint8Array) return { count: t.value.length, bytes: t.value };
    const vals = Array.isArray(t.value) ? t.value : [t.value as number];
    const n = t.type === 5 ? vals.length / 2 : vals.length;
    const b = new Uint8Array(SIZE[t.type] * n);
    const v = new DataView(b.buffer);
    vals.forEach((x, i) => {
      if (t.type === 3) v.setUint16(i * 2, x, little);
      else if (t.type === 4 || t.type === 5) v.setUint32(i * 4, x, little);
      else b[i] = x;
    });
    return { count: n, bytes: b };
  };

  type Ifd = { tags: TagSpec[]; offset: number };
  const order: (keyof typeof spec)[] = ['ifd0', 'exif', 'gps', 'interop', 'ifd1'];
  const ifds = new Map<string, Ifd>();
  // ポインターのタグを先に足しておく（値は後で埋める）
  const ifd0 = [...spec.ifd0];
  const exif = spec.exif ? [...spec.exif] : undefined;
  if (exif) ifd0.push({ tag: 0x8769, type: 4, value: 0 });
  if (spec.gps) ifd0.push({ tag: 0x8825, type: 4, value: 0 });
  if (spec.interop && exif) exif.push({ tag: 0xa005, type: 4, value: 0 });
  const lists: Record<string, TagSpec[] | undefined> = { ifd0, exif, gps: spec.gps, interop: spec.interop, ifd1: spec.ifd1 };

  let pos = 8;
  for (const k of order) {
    const tags = lists[k];
    if (!tags) continue;
    tags.sort((a, b) => a.tag - b.tag);
    ifds.set(k, { tags, offset: pos });
    pos += 2 + tags.length * 12 + 4;
  }
  const ptr = (k: string) => ifds.get(k)?.offset ?? 0;
  for (const t of ifd0) {
    if (t.tag === 0x8769) t.value = ptr('exif');
    if (t.tag === 0x8825) t.value = ptr('gps');
  }
  for (const t of exif ?? []) if (t.tag === 0xa005) t.value = ptr('interop');

  const chunks: Uint8Array[] = [];
  let dataPos = pos;
  const head = new Uint8Array(pos);
  const v = new DataView(head.buffer);
  head.set(little ? [0x49, 0x49] : [0x4d, 0x4d]);
  v.setUint16(2, 42, little);
  v.setUint32(4, 8, little);
  for (const [k, ifd] of ifds) {
    let o = ifd.offset;
    v.setUint16(o, ifd.tags.length, little);
    o += 2;
    for (const t of ifd.tags) {
      const { count, bytes } = encode(t);
      v.setUint16(o, t.tag, little);
      v.setUint16(o + 2, t.type, little);
      v.setUint32(o + 4, count, little);
      if (bytes.length <= 4) head.set(bytes, o + 8);
      else {
        v.setUint32(o + 8, dataPos, little);
        const padded = new Uint8Array(bytes.length + (bytes.length & 1));
        padded.set(bytes);
        chunks.push(padded);
        dataPos += padded.length;
      }
      o += 12;
    }
    v.setUint32(o, k === 'ifd0' && ifds.has('ifd1') ? ifds.get('ifd1')!.offset : 0, little);
  }
  return concat([head, ...chunks]);
}

function seg(marker: number, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + data.length);
  out[0] = 0xff;
  out[1] = marker;
  out[2] = (data.length + 2) >> 8;
  out[3] = (data.length + 2) & 0xff;
  out.set(data, 4);
  return out;
}

/** 画像データは偽物だが、セグメントの構造は正しい JPEG */
export function buildJpeg(opts: { width: number; height: number; app0?: boolean; extra?: Uint8Array[] }): Uint8Array {
  const sof = new Uint8Array([8, opts.height >> 8, opts.height & 0xff, opts.width >> 8, opts.width & 0xff, 1, 1, 0x11, 0]);
  return concat([
    Uint8Array.of(0xff, 0xd8),
    ...(opts.app0 === false ? [] : [seg(0xe0, concat([asciiBytes('JFIF\0'), Uint8Array.of(1, 1, 0, 0, 1, 0, 1, 0, 0)]))]),
    ...(opts.extra ?? []),
    seg(0xdb, new Uint8Array(65)),
    seg(0xc0, sof),
    seg(0xc4, new Uint8Array(20)),
    seg(0xda, Uint8Array.of(1, 1, 0, 0, 63, 0)),
    Uint8Array.of(0x12, 0x34, 0x56, 0xff, 0x00, 0x78),
    Uint8Array.of(0xff, 0xd9),
  ]);
}

export function jpegSegment(marker: number, data: Uint8Array): Uint8Array {
  return seg(marker, data);
}

export function iccApp2(seq: number, count: number, body: Uint8Array): Uint8Array {
  return seg(0xe2, concat([asciiBytes('ICC_PROFILE\0'), Uint8Array.of(seq, count), body]));
}

export function buildPng(width: number, height: number, extra: Uint8Array[] = [], afterIdat: Uint8Array[] = []): Uint8Array {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    makeChunk('IHDR', ihdr),
    ...extra,
    makeChunk('IDAT', Uint8Array.of(1, 2, 3)),
    makeChunk('IDAT', Uint8Array.of(4, 5)),
    ...afterIdat,
    makeChunk('IEND', new Uint8Array(0)),
  ]);
}

export function riffChunk(type: string, data: Uint8Array): Uint8Array {
  const head = new Uint8Array(8);
  head.set(asciiBytes(type));
  new DataView(head.buffer).setUint32(4, data.length, true);
  return concat([head, data, data.length & 1 ? new Uint8Array(1) : new Uint8Array(0)]);
}

export function buildWebp(chunks: Uint8Array[]): Uint8Array {
  const body = concat([asciiBytes('WEBP'), ...chunks]);
  const head = new Uint8Array(8);
  head.set(asciiBytes('RIFF'));
  new DataView(head.buffer).setUint32(4, body.length, true);
  return concat([head, body]);
}

/** ISOBMFF のボックス */
export function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const data = concat(payload);
  const head = new Uint8Array(8);
  const v = new DataView(head.buffer);
  v.setUint32(0, 8 + data.length);
  head.set(asciiBytes(type), 4);
  return concat([head, data]);
}

export function fullBox(type: string, version: number, flags: number, ...payload: Uint8Array[]): Uint8Array {
  return box(type, Uint8Array.of(version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255), ...payload);
}

export function u16(...vals: number[]): Uint8Array {
  const b = new Uint8Array(vals.length * 2);
  vals.forEach((x, i) => new DataView(b.buffer).setUint16(i * 2, x));
  return b;
}

export function u32(...vals: number[]): Uint8Array {
  const b = new Uint8Array(vals.length * 4);
  vals.forEach((x, i) => new DataView(b.buffer).setUint32(i * 4, x));
  return b;
}
