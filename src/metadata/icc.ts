// ICC プロファイルの検証・選択・圧縮（設計書 4.6）
import { ByteReader } from '../formats/bytes';
import type { Colr } from '../formats/isobmff';

/** ICC プロファイルとして最低限の形をしているか（サイズ欄と 'acsp' を確認） */
export function isValidIcc(icc: Uint8Array): boolean {
  const r = new ByteReader(icc);
  const size = r.u32(0);
  return icc.length >= 132 && size !== undefined && size <= icc.length && size >= 132 && r.ascii(36, 4) === 'acsp';
}

/** プロファイルの説明（desc タグ）。読めなければ null */
export function iccDescription(icc: Uint8Array): string | null {
  const r = new ByteReader(icc);
  const n = r.u32(128);
  if (n === undefined || n > 200) return null;
  for (let i = 0; i < n; i++) {
    const e = 132 + i * 12;
    if (r.ascii(e, 4) !== 'desc') continue;
    const off = r.u32(e + 4);
    const size = r.u32(e + 8);
    if (off === undefined || size === undefined || !r.has(off, size)) return null;
    const type = r.ascii(off, 4);
    if (type === 'desc') {
      // v2: 'desc' ＋ 予約 4 ＋ 長さ 4 ＋ ASCII
      const len = r.u32(off + 8);
      if (len === undefined || len > size) return null;
      return (r.ascii(off + 12, Math.max(0, len - 1)) ?? '').replace(/\0+$/, '');
    }
    if (type === 'mluc') {
      // v4: 'mluc' ＋ 予約 4 ＋ 件数 4 ＋ 1 件の大きさ 4 ＋ 各件（言語 2・国 2・長さ 4・位置 4）。最初の 1 件を読む
      const count = r.u32(off + 8);
      if (!count) return null;
      const len = r.u32(off + 16 + 4);
      const pos = r.u32(off + 16 + 8);
      if (len === undefined || pos === undefined || !r.has(off + pos, len)) return null;
      let s = '';
      for (let k = 0; k + 1 < len; k += 2) s += String.fromCharCode(r.u16(off + pos + k)!);
      return s;
    }
    return null;
  }
  return null;
}

/** sRGB のプロファイルか（説明に "sRGB" を含むか） */
export function isSrgbProfile(icc: Uint8Array): boolean {
  return /sRGB/i.test(iccDescription(icc) ?? '');
}

/**
 * HEIF の colr から埋め込むプロファイルを決める（設計書 4.6 の表）。
 * displayP3 には同梱の DisplayP3Compat-v4.icc を渡す。
 */
export function chooseHeifIcc(colr: Colr | null, displayP3: Uint8Array): Uint8Array | null {
  if (!colr) return null;
  if (colr.type === 'icc') return colr.icc;
  // nclx: 色域が Display P3（12）で、階調特性が sRGB 相当（13）のときだけ
  if (colr.primaries === 12 && colr.transfer === 13) return displayP3;
  return null;
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** PNG の iCCP（zlib）を展開する */
export function inflateZlib(data: Uint8Array): Promise<Uint8Array> {
  return pipe(data, new DecompressionStream('deflate'));
}

/** PNG の iCCP 用に zlib で圧縮する */
export function deflateZlib(data: Uint8Array): Promise<Uint8Array> {
  return pipe(data, new CompressionStream('deflate'));
}
