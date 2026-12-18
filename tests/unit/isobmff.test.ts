import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { asciiBytes, concat } from '../../src/formats/bytes';
import { detectFormat } from '../../src/formats/detect';
import { parseHeif } from '../../src/formats/isobmff';
import { parseExif, getOrientation } from '../../src/metadata/exif-rewrite';
import { box, buildTiff, fullBox, u16, u32 } from '../helpers/builders';

/** 小さな HEIF の構造（画像データは偽物）。exifInIdat で Exif の置き場所を変える */
function buildHeif(opts: { exifInIdat?: boolean; colr?: Uint8Array[]; exifSkip?: number; largeMdat?: boolean } = {}) {
  const tiff = buildTiff({ ifd0: [{ tag: 0x0112, type: 3, value: 6 }, { tag: 0x010f, type: 2, value: 'Apple' }] });
  const skip = opts.exifSkip ?? 6;
  const exifPayload = concat([u32(skip), asciiBytes('Exif\0\0').subarray(0, skip), tiff]);
  const ftyp = box('ftyp', asciiBytes('heic'), u32(0), asciiBytes('mif1heic'));
  const infe = (id: number, type: string) => fullBox('infe', 2, 0, u16(id, 0), asciiBytes(type), asciiBytes('\0'));
  const makeMeta = (exifOffset: number) =>
    fullBox(
      'meta',
      0,
      0,
      fullBox('hdlr', 0, 0, u32(0), asciiBytes('pict'), new Uint8Array(13)),
      fullBox('pitm', 0, 0, u16(2)),
      fullBox('iinf', 0, 0, u16(3), infe(1, 'hvc1'), infe(2, 'hvc1'), infe(3, 'Exif')),
      // version 1: offset_size=4, length_size=4, base_offset_size=0, index_size=0
      fullBox(
        'iloc',
        1,
        0,
        Uint8Array.of(0x44, 0x00),
        u16(1),
        u16(3),
        u16(opts.exifInIdat ? 1 : 0), // construction_method
        u16(0),
        u16(1),
        u32(opts.exifInIdat ? 0 : exifOffset, exifPayload.length),
      ),
      fullBox('iref', 0, 0, box('cdsc', u16(3, 1, 2)), box('thmb', u16(1, 1, 2))),
      box(
        'iprp',
        box('ipco', fullBox('ispe', 0, 0, u32(8064, 6048)), fullBox('ispe', 0, 0, u32(320, 240)), ...(opts.colr ?? [])),
        // 画像 1 → ispe(2)、画像 2 → ispe(1)・colr…
        fullBox('ipma', 0, 0, u32(2), u16(1), Uint8Array.of(1, 0x82), u16(2), Uint8Array.of(1 + (opts.colr?.length ?? 0), 0x81, ...(opts.colr ?? []).map((_, i) => 0x83 + i))),
      ),
      ...(opts.exifInIdat ? [box('idat', exifPayload)] : []),
    );
  const meta0 = makeMeta(0);
  const mdatHeader = 8;
  const exifOffset = ftyp.length + meta0.length + mdatHeader;
  const meta = makeMeta(exifOffset);
  const mdat = box('mdat', opts.exifInIdat ? new Uint8Array(4) : exifPayload);
  return { bytes: concat([ftyp, meta, mdat]), tiff };
}

describe('parseHeif', () => {
  it('メイン画像の ispe・EXIF（mdat 内）を読む', () => {
    const { bytes, tiff } = buildHeif();
    expect(detectFormat(bytes)).toBe('heif');
    const info = parseHeif(bytes);
    expect(info.primaryId).toBe(2);
    expect([info.width, info.height]).toEqual([8064, 6048]);
    expect(info.exif).toEqual(tiff);
    expect(info.exifBroken).toBe(false);
    expect(getOrientation(parseExif(info.exif!))).toBe(6);
  });

  it('idat 内の EXIF も読む', () => {
    const { bytes, tiff } = buildHeif({ exifInIdat: true });
    expect(parseHeif(bytes).exif).toEqual(tiff);
  });

  it('colr: prof があれば ICC、nclx だけなら nclx', () => {
    const prof = box('colr', asciiBytes('prof'), Uint8Array.of(1, 2, 3, 4));
    const nclx = box('colr', asciiBytes('nclx'), u16(12, 13, 6), Uint8Array.of(0x80));
    expect(parseHeif(buildHeif({ colr: [nclx, prof] }).bytes).colr).toEqual({ type: 'icc', icc: Uint8Array.of(1, 2, 3, 4) });
    expect(parseHeif(buildHeif({ colr: [nclx] }).bytes).colr).toEqual({
      type: 'nclx',
      primaries: 12,
      transfer: 13,
      matrix: 6,
      fullRange: true,
    });
  });

  it('EXIF の位置がおかしければ exifBroken', () => {
    const { bytes } = buildHeif({ exifSkip: 6 });
    // iloc の長さを壊す（ファイルの外を指す）
    const broken = bytes.slice();
    const at = findAscii(broken, 'iloc') + 4 + 4 + 2 + 2 + 2 + 2 + 2 + 2 + 4;
    new DataView(broken.buffer).setUint32(at, 0x7fffffff);
    const info = parseHeif(broken);
    expect(info.exif).toBeNull();
    expect(info.exifBroken).toBe(true);
  });

  it('途中で切れた・ゴミのデータでも例外にならない', () => {
    const { bytes } = buildHeif();
    for (let n = 0; n < bytes.length; n += 7) expect(() => parseHeif(bytes.subarray(0, n))).not.toThrow();
    expect(() => parseHeif(new Uint8Array(100).fill(0xff))).not.toThrow();
    // サイズ 0（末尾まで）と 1（64bit サイズ）のボックス
    const size0 = concat([u32(0), asciiBytes('mdat'), new Uint8Array(5)]);
    expect(() => parseHeif(size0)).not.toThrow();
    const size1 = concat([u32(1), asciiBytes('mdat'), u32(0, 16)]);
    expect(() => parseHeif(size1)).not.toThrow();
  });
});

function findAscii(b: Uint8Array, s: string): number {
  outer: for (let i = 0; i + s.length <= b.length; i++) {
    for (let k = 0; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) continue outer;
    return i;
  }
  return -1;
}

// 公開サンプル（test-images/public、Git の管理外）があるときだけ実行する
const dir = new URL('../../test-images/public/', import.meta.url);
const sample = (name: string) => new URL(name, dir);
describe.runIf(existsSync(sample('libheif_example.heic')))('実際の HEIF ファイル', () => {
  const read = (name: string) => new Uint8Array(readFileSync(sample(name)));
  it('libheif の例: 寸法', () => {
    const info = parseHeif(read('libheif_example.heic'));
    expect([info.width, info.height]).toEqual([1280, 854]);
  });
  it('メイン画像が 5 枚目のファイル（C007）', () => {
    const info = parseHeif(read('conformance_C007.heic'));
    expect([info.width, info.height]).toEqual([2560, 1440]);
  });
  it('ICC 付きの大きな画像（cc0_3B）', () => {
    const info = parseHeif(read('cc0_3B_HEIC_SDR.heic'));
    expect([info.width, info.height]).toEqual([8256, 5504]);
    expect(info.colr?.type).toBe('icc');
  });
  it('すべてのサンプルで例外にならない', async () => {
    const { readdirSync } = await import('node:fs');
    for (const f of readdirSync(dir)) if (f.endsWith('.heic')) expect(() => parseHeif(read(f))).not.toThrow();
  });
});
