// 上限値・同時処理数など（設計書 4.2・4.3）

/** 一覧に入る件数（完了・エラー・対象外を含む）の上限 */
export const MAX_FILES = 100;
/** 1 ファイルの大きさの上限（50 MB） */
export const MAX_FILE_SIZE = 50 * 1024 * 1024;
/** 画素数の上限（5,000 万画素） */
export const MAX_PIXELS = 50_000_000;
/** 同時に変換する枚数 */
export const CONCURRENCY = 2;
/** 1 枚の変換の制限時間 */
export const JOB_TIMEOUT_MS = 120_000;
/** この画素数を超える HEIF を処理した Worker は作り直す（wasm のメモリは縮まないため） */
export const RECYCLE_AFTER_HEIF_PIXELS = 20_000_000;
/** HEIF をこの枚数処理するごとに Worker を作り直す */
export const RECYCLE_AFTER_HEIF_COUNT = 20;
/**
 * 1 つの ZIP に入れる合計サイズの上限。超える分は別の ZIP に分ける。
 * 技術検証で、約 1.2 GB の ZIP を 1 つの Blob にまとめると失敗するブラウザがあったため（シークレットウィンドウ相当の環境）
 */
export const ZIP_PART_MAX_BYTES = 500 * 1024 * 1024;
