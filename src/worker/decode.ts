// 形式ごとの寸法・メタデータの取り出しとデコード（設計書 4.4.1 の 2〜4）
import type { InputFormat } from '../formats/detect';
import { parseHeif } from '../formats/isobmff';
import { extractJpegExif, extractJpegIcc, parseJpeg, readJpegSize } from '../formats/jpeg';
import { extractPngExif, extractPngIccCompressed, parsePng, readPngSize } from '../formats/png';
import { extractWebpExif, extractWebpIcc, parseWebp, readWebpSize } from '../formats/webp';
import { chooseHeifIcc, inflateZlib, isValidIcc } from '../metadata/icc';
import displayP3Url from '../assets/DisplayP3Compat-v4.icc?url';
import { ConvertError } from './errors';
import type { Source } from './encode';
import { decodeHeif } from './heif';
import { DECODE_OPTIONS, type BrowserCaps } from './probe';

export interface SourceInfo {
  /** ヘッダーから読んだ寸法（回転前） */
  size: { width: number; height: number } | null;
  /** EXIF（TIFF ヘッダーから） */
  exif: Uint8Array | null;
  /** EXIF はあるが取り出せなかった */
  exifBroken: boolean;
  /** 出力に埋め込む候補の ICC プロファイル */
  icc: Uint8Array | null;
  /** ICC プロファイルはあるが読めなかった */
  iccBroken: boolean;
}

let displayP3: Promise<Uint8Array> | null = null;
function loadDisplayP3(): Promise<Uint8Array> {
  displayP3 ??= fetch(displayP3Url)
    .then((r) => r.arrayBuffer())
    .then((b) => new Uint8Array(b));
  return displayP3;
}

export async function readSourceInfo(bytes: Uint8Array, format: InputFormat): Promise<SourceInfo> {
  const info: SourceInfo = { size: null, exif: null, exifBroken: false, icc: null, iccBroken: false };
  switch (format) {
    case 'jpeg': {
      const p = parseJpeg(bytes);
      info.size = readJpegSize(bytes, p);
      info.exif = extractJpegExif(bytes, p);
      const r = extractJpegIcc(bytes, p);
      info.icc = r.icc;
      info.iccBroken = r.broken;
      break;
    }
    case 'png': {
      const c = parsePng(bytes);
      info.size = readPngSize(bytes, c);
      info.exif = extractPngExif(bytes, c);
      const r = extractPngIccCompressed(bytes, c);
      info.iccBroken = r.broken;
      if (r.compressed) {
        try {
          info.icc = await inflateZlib(r.compressed);
        } catch {
          info.iccBroken = true;
        }
      }
      break;
    }
    case 'webp': {
      const c = parseWebp(bytes);
      info.size = readWebpSize(bytes, c);
      info.exif = extractWebpExif(bytes, c);
      info.icc = extractWebpIcc(bytes, c);
      break;
    }
    case 'heif': {
      const h = parseHeif(bytes);
      info.size = h.width && h.height ? { width: h.width, height: h.height } : null;
      info.exif = h.exif;
      info.exifBroken = h.exifBroken;
      const needsP3 = h.colr?.type === 'nclx' && h.colr.primaries === 12 && h.colr.transfer === 13;
      info.icc = chooseHeifIcc(h.colr, needsP3 ? await loadDisplayP3() : new Uint8Array(0));
      break;
    }
  }
  if (info.icc && !isValidIcc(info.icc)) {
    info.icc = null;
    info.iccBroken = true;
  }
  return info;
}

/**
 * デコードする。JPEG・PNG・WebP は、ブラウザがその形式の Orientation を適用しない場合だけ、
 * 自前で回転させるように orientation を返す（設計書 4.5）。
 */
export async function decode(
  file: Blob,
  bytes: Uint8Array,
  format: InputFormat,
  exifOrientation: number,
  caps: BrowserCaps,
): Promise<Source> {
  if (format === 'heif') {
    const { imageData, hasAlpha } = await decodeHeif(bytes);
    return { kind: 'imageData', imageData, hasAlpha };
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, DECODE_OPTIONS);
  } catch (e) {
    throw new ConvertError('DECODE_FAILED', e);
  }
  const orientation = caps.appliesOrientation[format] ? 1 : exifOrientation;
  return { kind: 'bitmap', bitmap, orientation };
}
