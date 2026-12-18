// EXIF のタグとカテゴリの対応表（設計書 4.7.3）

export type ExifCategory = 'datetime' | 'gps' | 'camera' | 'shooting' | 'other';
export const EXIF_CATEGORIES: readonly ExifCategory[] = ['datetime', 'gps', 'camera', 'shooting', 'other'];

/** 選択の対象にしないタグの扱い */
export type SystemTagKind =
  | 'base' // 基本情報: どれか 1 つでもカテゴリを残すならそのまま残す
  | 'orientation' // 1 に書き換える
  | 'dimension' // 変換後の幅・高さに書き換える
  | 'pointer' // 組み立て直すときに作り直す
  | 'drop'; // 常に削除

export const TAG = {
  ImageWidth: 0x0100,
  ImageLength: 0x0101,
  Orientation: 0x0112,
  ExifIFDPointer: 0x8769,
  GPSInfoIFDPointer: 0x8825,
  InteropIFDPointer: 0xa005,
  PixelXDimension: 0xa002,
  PixelYDimension: 0xa003,
  MakerNote: 0x927c,
} as const;

const DATETIME = [0x0132, 0x9003, 0x9004, 0x9010, 0x9011, 0x9012, 0x9290, 0x9291, 0x9292];
const CAMERA = [0x010f, 0x0110, 0x0131, 0x013c, 0xa430, 0xa431, 0xa432, 0xa433, 0xa434, 0xa435];
const SHOOTING = [
  0x829a, 0x829d, 0x8822, 0x8824, 0x8827, 0x8830, 0x8832, 0x9201, 0x9202, 0x9203, 0x9204, 0x9205, 0x9206, 0x9207,
  0x9208, 0x9209, 0x920a, 0x9214, 0xa20e, 0xa20f, 0xa210, 0xa214, 0xa215, 0xa217, 0xa301, 0xa401, 0xa402, 0xa403,
  0xa404, 0xa405, 0xa406, 0xa407, 0xa408, 0xa409, 0xa40a, 0xa40c, 0xa460, 0xa461, 0xa462,
];
const BASE = [0x011a, 0x011b, 0x0128, 0x0213, 0x9000, 0x9101, 0xa000, 0xa001];
const DROP = [
  0x0201, 0x0202, // サムネイルの位置・長さ
  0x0103, 0x0102, 0x0106, 0x0111, 0x0115, 0x0116, 0x0117, 0x011c, 0x0144, 0x0145, 0x014a, // 画像データの構造
];

const categoryByTag = new Map<number, ExifCategory>();
for (const t of DATETIME) categoryByTag.set(t, 'datetime');
for (const t of CAMERA) categoryByTag.set(t, 'camera');
for (const t of SHOOTING) categoryByTag.set(t, 'shooting');

const systemByTag = new Map<number, SystemTagKind>();
for (const t of BASE) systemByTag.set(t, 'base');
for (const t of DROP) systemByTag.set(t, 'drop');
systemByTag.set(TAG.Orientation, 'orientation');
for (const t of [TAG.ImageWidth, TAG.ImageLength, TAG.PixelXDimension, TAG.PixelYDimension]) systemByTag.set(t, 'dimension');
for (const t of [TAG.ExifIFDPointer, TAG.GPSInfoIFDPointer, TAG.InteropIFDPointer]) systemByTag.set(t, 'pointer');

export type TagClass = { kind: 'category'; category: ExifCategory } | { kind: 'system'; system: SystemTagKind };

/**
 * IFD0・Exif IFD の中のタグを分類する（どちらの IFD にあってもタグ番号で分類する）。
 * GPS IFD は丸ごと gps、Interop IFD は丸ごと base として呼び出し側で扱う。
 */
export function classifyTag(tag: number): TagClass {
  const sys = systemByTag.get(tag);
  if (sys) return { kind: 'system', system: sys };
  return { kind: 'category', category: categoryByTag.get(tag) ?? 'other' };
}
