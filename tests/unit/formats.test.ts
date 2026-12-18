import { describe, expect, it } from 'vitest';
import { asciiBytes, concat } from '../../src/formats/bytes';
import { crc32 } from '../../src/formats/crc32';
import { detectFormat } from '../../src/formats/detect';
import {
  MAX_ICC_PER_APP2,
  extractJpegExif,
  extractJpegIcc,
  parseJpeg,
  readJpegSize,
  rebuildJpeg,
} from '../../src/formats/jpeg';
import { extractPngExif, extractPngIccCompressed, makeChunk, parsePng, readPngSize, rebuildPng } from '../../src/formats/png';
import { extractWebpExif, extractWebpIcc, readWebpSize } from '../../src/formats/webp';
import { buildJpeg, buildPng, buildTiff, buildWebp, iccApp2, jpegSegment, riffChunk } from '../helpers/builders';

describe('crc32', () => {
  it('既知の値と一致する', () => {
    expect(crc32(asciiBytes('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe('detectFormat', () => {
  const ftyp = (major: string, ...compat: string[]) => {
    const body = concat([asciiBytes(major), new Uint8Array(4), ...compat.map(asciiBytes)]);
    const head = new Uint8Array(8);
    new DataView(head.buffer).setUint32(0, 8 + body.length);
    head.set(asciiBytes('ftyp'), 4);
    return concat([head, body, new Uint8Array(16)]);
  };
  it('各形式を先頭バイトで判定する', () => {
    expect(detectFormat(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe('jpeg');
    expect(detectFormat(buildPng(1, 1))).toBe('png');
    expect(detectFormat(buildWebp([]))).toBe('webp');
    expect(detectFormat(ftyp('heic', 'mif1', 'heic'))).toBe('heif');
    expect(detectFormat(ftyp('mif1', 'heic'))).toBe('heif');
    expect(detectFormat(ftyp('isom', 'msf1'))).toBe('heif');
  });
  it('AVIF・不明な形式は対象外', () => {
    expect(detectFormat(ftyp('avif', 'mif1', 'avif'))).toBeNull();
    expect(detectFormat(ftyp('mif1', 'avif'))).toBeNull();
    expect(detectFormat(ftyp('isom', 'mp42'))).toBeNull();
    expect(detectFormat(asciiBytes('hello world, this is text'))).toBeNull();
    expect(detectFormat(new Uint8Array(0))).toBeNull();
  });
});

describe('jpeg', () => {
  const tiff = buildTiff({ ifd0: [{ tag: 0x0112, type: 3, value: 6 }] });
  const exifApp1 = jpegSegment(0xe1, concat([asciiBytes('Exif\0\0'), tiff]));

  it('寸法・EXIF・ICC を読む', () => {
    const icc = new Uint8Array(100).map((_, i) => i);
    const b = buildJpeg({ width: 4032, height: 3024, extra: [exifApp1, iccApp2(2, 2, icc.subarray(50)), iccApp2(1, 2, icc.subarray(0, 50))] });
    expect(readJpegSize(b)).toEqual({ width: 4032, height: 3024 });
    expect(extractJpegExif(b)).toEqual(tiff);
    const r = extractJpegIcc(b);
    expect(r.broken).toBe(false);
    expect(r.icc).toEqual(icc);
  });

  it('ICC の一部が欠けていれば broken', () => {
    const b = buildJpeg({ width: 1, height: 1, extra: [iccApp2(1, 2, new Uint8Array(10))] });
    expect(extractJpegIcc(b)).toEqual({ icc: null, broken: true });
  });

  it('ブラウザの出力から APP1〜APP15 を除き、APP0 の直後に APP1・APP2 を入れる', () => {
    const encoded = buildJpeg({ width: 10, height: 20, extra: [iccApp2(1, 1, new Uint8Array(30)), jpegSegment(0xee, new Uint8Array(5))] });
    const icc = new Uint8Array(MAX_ICC_PER_APP2 + 10).fill(7);
    const out = rebuildJpeg(encoded, tiff, icc);
    const markers = parseJpeg(out).segments.map((s) => s.marker);
    expect(markers).toEqual([0xe0, 0xe1, 0xe2, 0xe2, 0xdb, 0xc0, 0xc4]);
    expect(extractJpegExif(out)).toEqual(tiff);
    expect(extractJpegIcc(out)).toEqual({ icc, broken: false });
    // 画像データ（SOS 以降）はそのまま
    const tail = encoded.subarray(parseJpeg(encoded).sosOffset);
    expect(out.subarray(out.length - tail.length)).toEqual(tail);
  });

  it('APP0 がなければ SOI の直後に入れる', () => {
    const encoded = buildJpeg({ width: 10, height: 20, app0: false });
    const out = rebuildJpeg(encoded, tiff, null);
    expect(parseJpeg(out).segments[0].marker).toBe(0xe1);
  });

  it('壊れた JPEG でも例外にならない', () => {
    const b = buildJpeg({ width: 10, height: 20 });
    expect(readJpegSize(b.subarray(0, 30))).toBeNull();
    expect(parseJpeg(Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff)).segments).toEqual([]);
  });
});

describe('png', () => {
  const tiff = buildTiff({ ifd0: [{ tag: 0x0112, type: 3, value: 3 }] });

  it('寸法・eXIf・iCCP を読む', () => {
    const iccp = makeChunk('iCCP', concat([asciiBytes('ICC\0'), Uint8Array.of(0), Uint8Array.of(1, 2, 3)]));
    const b = buildPng(640, 480, [iccp, makeChunk('eXIf', concat([asciiBytes('Exif\0\0'), tiff]))]);
    expect(readPngSize(b)).toEqual({ width: 640, height: 480 });
    expect(extractPngExif(b)).toEqual(tiff); // 古い形式の "Exif\0\0" は取り除く
    expect(extractPngIccCompressed(b)).toEqual({ compressed: Uint8Array.of(1, 2, 3), broken: false });
  });

  it('不要なチャンクを除き、iCCP を IHDR の直後、eXIf を最初の IDAT の直前に入れる', () => {
    const encoded = buildPng(
      2,
      2,
      [makeChunk('sRGB', Uint8Array.of(0)), makeChunk('sBIT', Uint8Array.of(8, 8, 8, 8))],
      [makeChunk('deBG', Uint8Array.of(1))],
    );
    const out = rebuildPng(encoded, tiff, Uint8Array.of(9, 9));
    const chunks = parsePng(out);
    expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'iCCP', 'eXIf', 'IDAT', 'IDAT', 'IEND']);
    expect(extractPngExif(out)).toEqual(tiff);
    // CRC が正しい
    for (const c of chunks) {
      const crc = new DataView(out.buffer, out.byteOffset).getUint32(c.dataEnd);
      expect(crc).toBe(crc32(out.subarray(c.offset + 4, c.dataEnd)));
    }
  });
});

describe('webp', () => {
  it('VP8X・VP8・VP8L の寸法を読む', () => {
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x08 | 0x20; // EXIF・ICC あり
    vp8x.set([0x9f, 0x0f, 0x00], 4); // 幅 4000
    vp8x.set([0xb7, 0x0b, 0x00], 7); // 高さ 3000
    expect(readWebpSize(buildWebp([riffChunk('VP8X', vp8x)]))).toEqual({ width: 4000, height: 3000 });

    const vp8 = Uint8Array.of(0, 0, 0, 0x9d, 0x01, 0x2a, 0x80, 0x02, 0xe0, 0x01);
    expect(readWebpSize(buildWebp([riffChunk('VP8 ', vp8)]))).toEqual({ width: 640, height: 480 });

    // VP8L: 幅-1 と 高さ-1 を 14 ビットずつ
    const bits = (100 - 1) | ((50 - 1) << 14);
    const vp8l = Uint8Array.of(0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >> 24) & 255);
    expect(readWebpSize(buildWebp([riffChunk('VP8L', vp8l)]))).toEqual({ width: 100, height: 50 });
  });

  it('EXIF（"Exif\\0\\0" 付きも）と ICCP を読む', () => {
    const tiff = buildTiff({ ifd0: [{ tag: 0x0112, type: 3, value: 8 }] }, false);
    const b = buildWebp([riffChunk('VP8X', new Uint8Array(10)), riffChunk('ICCP', Uint8Array.of(5, 6, 7)), riffChunk('EXIF', concat([asciiBytes('Exif\0\0'), tiff]))]);
    expect(extractWebpExif(b)).toEqual(tiff);
    expect(extractWebpIcc(b)).toEqual(Uint8Array.of(5, 6, 7));
  });
});
