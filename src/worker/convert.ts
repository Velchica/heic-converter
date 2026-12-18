// 1 枚の変換の流れ（設計書 4.4.1）
import type { WarningCode } from '../app/codes';
import { MAX_PIXELS } from '../app/limits';
import { MAX_JPEG_EXIF_TIFF, rebuildJpeg } from '../formats/jpeg';
import { rebuildPng } from '../formats/png';
import { getOrientation, keepCategories, parseExif, rewriteExif, type ParsedExif } from '../metadata/exif-rewrite';
import { deflateZlib, isSrgbProfile } from '../metadata/icc';
import { decode, readSourceInfo } from './decode';
import { render, type Source } from './encode';
import { ConvertError } from './errors';
import type { ConvertRequest } from './messages';
import { getBrowserCaps } from './probe';

export interface ConvertOutput {
  blob: Blob;
  width: number;
  height: number;
  warnings: WarningCode[];
}

export async function convert(req: ConvertRequest): Promise<ConvertOutput> {
  const { file, inputFormat: format, settings } = req;
  const warnings = new Set<WarningCode>();
  const keep = keepCategories(settings.exifMode, settings.exifCategories);

  // 1. 読み込み
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (e) {
    throw new ConvertError('DECODE_FAILED', e);
  }

  // 2. 寸法チェック・3. メタデータの取り出し
  const info = await readSourceInfo(bytes, format);
  if (!info.size) throw new ConvertError('DECODE_FAILED', 'size not found');
  if (info.size.width * info.size.height > MAX_PIXELS) throw new ConvertError('TOO_MANY_PIXELS');

  let parsedExif: ParsedExif | null = null;
  let exifProblem = info.exifBroken;
  if (info.exif) {
    try {
      parsedExif = parseExif(info.exif);
      if (parsedExif.partial) exifProblem = true;
    } catch {
      exifProblem = true;
    }
  }
  // HEIF の EXIF の Orientation は使わない（libheif が irot・imir を適用済み）
  const exifOrientation = format !== 'heif' && parsedExif ? getOrientation(parsedExif) : 1;

  // 4. デコード・5〜6. 描画と書き出し
  const caps = format === 'heif' ? null : await getBrowserCaps();
  let source: Source;
  source = await decode(file, bytes, format, exifOrientation, caps!);
  let encoded: { bytes: Uint8Array; width: number; height: number };
  try {
    encoded = await render(source, settings.format, settings.jpegQuality);
  } catch (e) {
    throw new ConvertError('ENCODE_FAILED', e);
  } finally {
    if (source.kind === 'bitmap') source.bitmap.close();
    source = null as unknown as Source; // ImageData を早めに手放す
  }
  const { width, height } = encoded;

  // 7. メタデータ
  // ICC: 画素の値がそのまま（パススルー）のときだけ元のプロファイルを埋め込む（設計書 4.6）
  const passthrough = format === 'heif' || caps!.passthrough[format];
  let icc = passthrough ? info.icc : null;
  if (icc && settings.format === 'png' && isSrgbProfile(icc)) icc = null;
  if (info.iccBroken) warnings.add('METADATA_READ_FAILED');

  let tiff: Uint8Array | null = null;
  if (keep.size > 0) {
    if (exifProblem) warnings.add('METADATA_READ_FAILED');
    if (parsedExif) {
      tiff = rewriteExif(parsedExif, { keep, width, height });
      if (tiff && settings.format === 'jpeg' && tiff.length > MAX_JPEG_EXIF_TIFF) {
        tiff = rewriteExif(parsedExif, { keep, width, height, dropMakerNote: true });
        if (tiff && tiff.length <= MAX_JPEG_EXIF_TIFF) warnings.add('EXIF_MAKERNOTE_DROPPED');
        else {
          tiff = null;
          warnings.add('EXIF_DROPPED');
        }
      }
    }
  }

  let out: Uint8Array;
  try {
    if (settings.format === 'jpeg') out = rebuildJpeg(encoded.bytes, tiff, icc);
    else out = rebuildPng(encoded.bytes, tiff, icc ? await deflateZlib(icc) : null);
  } catch (e) {
    throw new ConvertError('ENCODE_FAILED', e);
  }
  return {
    blob: new Blob([out as BlobPart], { type: settings.format === 'jpeg' ? 'image/jpeg' : 'image/png' }),
    width,
    height,
    warnings: [...warnings],
  };
}
