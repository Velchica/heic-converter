// 設定の型・初期値・保存と読み込み（設計書 4.10）
import { EXIF_CATEGORIES, type ExifCategory } from '../metadata/exif-tags';
import { keepCategories } from '../metadata/exif-rewrite';

export type OutputFormat = 'jpeg' | 'png';
export type ExifMode = 'keep-all' | 'custom' | 'remove-all';

export interface Settings {
  version: 1;
  format: OutputFormat;
  jpegQuality: number; // 1〜100 の整数
  exifMode: ExifMode;
  exifCategories: Record<ExifCategory, boolean>; // true = 残す
}

export const STORAGE_KEY = 'heic-converter.settings';

export function defaultSettings(): Settings {
  return {
    version: 1,
    format: 'jpeg',
    jpegQuality: 90,
    exifMode: 'keep-all',
    exifCategories: { datetime: true, gps: true, camera: true, shooting: true, other: true },
  };
}

/** 画質を 1〜100 の整数にそろえる。数でなければ fallback */
export function clampQuality(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(1, Math.round(n)));
}

/** 保存されていた値を確かめ、おかしい項目は初期値に戻す */
export function sanitizeSettings(raw: unknown): Settings {
  const d = defaultSettings();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  const out = defaultSettings();
  if (r.format === 'jpeg' || r.format === 'png') out.format = r.format;
  if (typeof r.jpegQuality === 'number') out.jpegQuality = clampQuality(r.jpegQuality, d.jpegQuality);
  if (r.exifMode === 'keep-all' || r.exifMode === 'custom' || r.exifMode === 'remove-all') out.exifMode = r.exifMode;
  const cats = r.exifCategories;
  if (cats && typeof cats === 'object') {
    for (const k of EXIF_CATEGORIES) {
      const v = (cats as Record<string, unknown>)[k];
      if (typeof v === 'boolean') out.exifCategories[k] = v;
    }
  }
  return out;
}

/** localStorage が使えない環境（例外が出る場合）では保存せずに動く */
export function loadSettings(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Settings {
  try {
    const s = storage?.getItem(STORAGE_KEY);
    return s ? sanitizeSettings(JSON.parse(s)) : defaultSettings();
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(s: Settings, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // 保存できなくても動作は続ける
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * 変換結果を左右する設定だけを並べた文字列（設計書 4.11）。
 * 出力形式・画質（JPG のときのみ）・実際に残すカテゴリ。
 */
export function settingsKey(s: Settings): string {
  const keep = [...keepCategories(s.exifMode, s.exifCategories)].sort().join(',');
  return `${s.format}|${s.format === 'jpeg' ? s.jpegQuality : '-'}|${keep}`;
}
