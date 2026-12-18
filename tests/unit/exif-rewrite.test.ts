import exifr from 'exifr';
import { describe, expect, it } from 'vitest';
import { asciiBytes } from '../../src/formats/bytes';
import { ExifParseError, getOrientation, keepCategories, parseExif, rewriteExif } from '../../src/metadata/exif-rewrite';
import type { ExifCategory } from '../../src/metadata/exif-tags';
import { buildTiff } from '../helpers/builders';

/** iPhone の写真に近いタグ構成 */
function sampleTiff(little: boolean) {
  return buildTiff(
    {
      ifd0: [
        { tag: 0x010f, type: 2, value: 'Apple' }, // Make（カメラ）
        { tag: 0x0110, type: 2, value: 'iPhone 15 Pro' }, // Model（カメラ）
        { tag: 0x0112, type: 3, value: 6 }, // Orientation
        { tag: 0x011a, type: 5, value: [72, 1] }, // XResolution（基本）
        { tag: 0x0128, type: 3, value: 2 }, // ResolutionUnit（基本）
        { tag: 0x0132, type: 2, value: '2026:12:18 10:00:00' }, // DateTime（日時）
        { tag: 0x013b, type: 2, value: 'Someone' }, // Artist（その他）
        { tag: 0x0100, type: 3, value: 4032 }, // ImageWidth（寸法）
        { tag: 0x0103, type: 3, value: 6 }, // Compression（常に削除）
      ],
      exif: [
        { tag: 0x829a, type: 5, value: [1, 120] }, // ExposureTime（撮影設定）
        { tag: 0x9003, type: 2, value: '2026:12:18 10:00:00' }, // DateTimeOriginal（日時）
        { tag: 0x9000, type: 7, value: asciiBytes('0232') }, // ExifVersion（基本）
        { tag: 0xa002, type: 4, value: 4032 }, // PixelXDimension
        { tag: 0xa003, type: 4, value: 3024 }, // PixelYDimension
        { tag: 0xa434, type: 2, value: 'iPhone 15 Pro back camera' }, // LensModel（カメラ）
        { tag: 0x927c, type: 7, value: new Uint8Array(300).fill(0x41) }, // MakerNote（その他）
      ],
      gps: [
        { tag: 0x0001, type: 2, value: 'N' },
        { tag: 0x0002, type: 5, value: [35, 1, 40, 1, 0, 1] },
      ],
      interop: [{ tag: 0x0001, type: 2, value: 'R98' }],
      ifd1: [
        { tag: 0x0103, type: 3, value: 6 },
        { tag: 0x0201, type: 4, value: 1000 },
        { tag: 0x0202, type: 4, value: 10 },
      ],
    },
    little,
  );
}

async function read(tiff: Uint8Array) {
  return exifr.parse(Buffer.from(tiff), {
    tiff: true,
    ifd0: true,
    exif: true,
    gps: true,
    interop: true,
    ifd1: true,
    makerNote: true,
    translateKeys: false,
    translateValues: false,
    reviveValues: false,
    mergeOutput: false,
  } as never) as Promise<Record<string, Record<number, unknown>>>;
}

const all = keepCategories('keep-all', { datetime: true, gps: true, camera: true, shooting: true, other: true });

describe.each([true, false])('rewriteExif（little=%s）', (little) => {
  const tiff = sampleTiff(little);
  const parsed = parseExif(tiff);

  it('解析: Orientation と各 IFD を読める', () => {
    expect(parsed.little).toBe(little);
    expect(getOrientation(parsed)).toBe(6);
    expect(parsed.gps).toHaveLength(2);
    expect(parsed.interop).toHaveLength(1);
    expect(parsed.partial).toBe(false);
  });

  it('すべて残す: Orientation=1、寸法の書き換え、IFD1・構造タグの削除', async () => {
    const out = rewriteExif(parsed, { keep: all, width: 3024, height: 4032 })!;
    const r = await read(out);
    expect(r.ifd0[0x0112]).toBe(1);
    expect(r.ifd0[0x0100]).toBe(3024);
    expect(r.exif[0xa002]).toBe(3024);
    expect(r.exif[0xa003]).toBe(4032);
    expect(r.ifd0[0x010f]).toBe('Apple');
    expect(r.ifd0[0x0103]).toBeUndefined();
    expect(r.ifd1).toBeUndefined();
    expect(r.gps[0x0001]).toBe('N');
    expect(r.interop[0x0001]).toBe('R98');
    expect(r.ifd0[0x013b]).toBe('Someone');
    // MakerNote は exifr の結果に出ないため、自前の解析で確かめる
    expect(parseExif(out).exif.some((e) => e.tag === 0x927c && e.value.length === 300)).toBe(true);
  });

  it('位置情報だけ削除: GPS IFD と GPSInfo が消える', async () => {
    const keep = keepCategories('custom', { datetime: true, gps: false, camera: true, shooting: true, other: true });
    const out = rewriteExif(parsed, { keep, width: 1, height: 1 })!;
    const r = await read(out);
    expect(r.gps).toBeUndefined();
    expect(r.ifd0[0x8825]).toBeUndefined();
    expect(r.ifd0[0x010f]).toBe('Apple');
    expect(r.exif[0x9003]).toBe('2026:12:18 10:00:00');
  });

  it.each<[ExifCategory, number, 'ifd0' | 'exif']>([
    ['datetime', 0x9003, 'exif'],
    ['camera', 0xa434, 'exif'],
    ['shooting', 0x829a, 'exif'],
    ['other', 0x013b, 'ifd0'],
  ])('%s だけ削除すると、そのカテゴリのタグ（0x%s）だけ消える', async (cat, tag, ifd) => {
    const custom = { datetime: true, gps: true, camera: true, shooting: true, other: true };
    custom[cat] = false;
    const out = rewriteExif(parsed, { keep: keepCategories('custom', custom), width: 1, height: 1 })!;
    const r = await read(out);
    expect(r[ifd][tag]).toBeUndefined();
    expect(r.ifd0[0x0112]).toBe(1); // 基本情報は残る
    expect(r.exif[0x9000]).toBeDefined();
  });

  it('日時だけ残す: 基本情報と日時だけになる', async () => {
    const keep = keepCategories('custom', { datetime: true, gps: false, camera: false, shooting: false, other: false });
    const out = rewriteExif(parsed, { keep, width: 1, height: 1 })!;
    const r = await read(out);
    expect(r.exif[0x9003]).toBeDefined();
    // ポインターのタグは exifr の結果に出ないため、自前の解析で確かめる
    const p = parseExif(out);
    expect(p.ifd0.map((e) => e.tag)).toEqual([0x0100, 0x0112, 0x011a, 0x0128, 0x0132, 0x8769]);
    expect(p.exif.map((e) => e.tag)).toEqual([0x9000, 0x9003, 0xa002, 0xa003, 0xa005]);
    expect(p.gps).toEqual([]);
  });

  it('すべて削除・全部「削除」の個別選択は EXIF なし', () => {
    expect(rewriteExif(parsed, { keep: keepCategories('remove-all', { datetime: true, gps: true, camera: true, shooting: true, other: true }), width: 1, height: 1 })).toBeNull();
    expect(rewriteExif(parsed, { keep: keepCategories('custom', { datetime: false, gps: false, camera: false, shooting: false, other: false }), width: 1, height: 1 })).toBeNull();
  });

  it('dropMakerNote で MakerNote だけを省ける', async () => {
    const full = rewriteExif(parsed, { keep: all, width: 1, height: 1 })!;
    const small = rewriteExif(parsed, { keep: all, width: 1, height: 1, dropMakerNote: true })!;
    expect(small.length).toBeLessThan(full.length - 290);
    expect((await read(small)).exif[0x927c]).toBeUndefined();
  });

  it('組み直した結果をもう一度解析しても同じ（値の位置が正しい）', () => {
    const out = rewriteExif(parsed, { keep: all, width: 1, height: 1 })!;
    const again = parseExif(out);
    expect(again.partial).toBe(false);
    expect(again.ifd0.length + again.exif.length + again.gps.length + again.interop.length).toBeGreaterThan(15);
    expect(rewriteExif(again, { keep: all, width: 1, height: 1 })).toEqual(out);
  });
});

describe('壊れた EXIF', () => {
  it('TIFF ヘッダーがなければ ExifParseError', () => {
    expect(() => parseExif(asciiBytes('hello'))).toThrow(ExifParseError);
    expect(() => parseExif(new Uint8Array(0))).toThrow(ExifParseError);
  });

  it('範囲外を指すタグは捨てて partial にする', () => {
    const tiff = buildTiff({ ifd0: [{ tag: 0x010e, type: 2, value: 'a long description here' }, { tag: 0x0112, type: 3, value: 3 }] });
    const broken = tiff.slice();
    // 1 つ目のタグ（0x010E）の値の位置を範囲外にする
    new DataView(broken.buffer).setUint32(8 + 2 + 8, 0xffff, true);
    const p = parseExif(broken);
    expect(p.partial).toBe(true);
    expect(p.ifd0.map((e) => e.tag)).toEqual([0x0112]);
  });

  it('循環する IFD・途中で切れたデータでも止まらない', () => {
    const tiff = buildTiff({ ifd0: [{ tag: 0x0112, type: 3, value: 1 }], exif: [{ tag: 0x9003, type: 2, value: 'x' }] });
    const loop = tiff.slice();
    // Exif IFD へのポインターを IFD0 自身（8）に向ける
    const v = new DataView(loop.buffer);
    for (let i = 0; i < 2; i++) {
      const e = 8 + 2 + i * 12;
      if (v.getUint16(e, true) === 0x8769) v.setUint32(e + 8, 8, true);
    }
    expect(parseExif(loop).partial).toBe(true);
    for (let n = 8; n < tiff.length; n++) expect(() => parseExif(tiff.subarray(0, n))).not.toThrow();
  });

  it('不明な型のタグは捨てる', () => {
    const tiff = buildTiff({ ifd0: [{ tag: 0x0112, type: 3, value: 1 }, { tag: 0x0131, type: 2, value: 'x' }] });
    const t = tiff.slice();
    new DataView(t.buffer).setUint16(8 + 2 + 12 + 2, 99, true);
    const p = parseExif(t);
    expect(p.ifd0.map((e) => e.tag)).toEqual([0x0112]);
    expect(p.partial).toBe(true);
  });
});
