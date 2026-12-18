// 画面に出す文言（設計書 6.4）
import type { ReasonCode, WarningCode } from '../app/codes';
import type { ItemStatus } from '../app/store';
import { MAX_FILES } from '../app/limits';

export const REASON: Record<ReasonCode, string> = {
  UNSUPPORTED_FORMAT: '対応していない形式です（HEIC・HEIF・JPG・PNG・WebP のみ）',
  FILE_TOO_LARGE: 'ファイルサイズが上限（50 MB）を超えています',
  NOT_A_FILE: 'フォルダーは追加できません。中の画像を選んで追加してください',
  READ_FAILED: 'ファイルを読み込めませんでした',
  TOO_MANY_PIXELS: '画像が大きすぎます（上限 5,000 万画素）',
  DECODE_FAILED: '画像を読み込めませんでした。ファイルが壊れている可能性があります',
  ENCODE_FAILED: '画像の書き出しに失敗しました',
  HEIF_LOAD_FAILED: 'HEIC の変換機能を読み込めませんでした。ページを再読み込みしてください',
  WORKER_CRASHED: '変換中に問題が起きました。メモリが足りない可能性があります',
  TIMEOUT: '時間がかかりすぎたため中断しました',
};

export const WARNING: Record<WarningCode, string> = {
  EXIF_MAKERNOTE_DROPPED: 'EXIF が大きすぎるため、メーカー独自情報を省きました',
  EXIF_DROPPED: 'EXIF が大きすぎるため書き込めませんでした',
  METADATA_READ_FAILED: 'EXIF または色の情報の一部を読み取れなかったため、省いて出力しました',
};

export const STATUS: Record<ItemStatus, string> = {
  pending: '待機中',
  converting: '変換中',
  done: '完了',
  error: 'エラー',
  rejected: '対象外',
};

export const overflowNotice = (n: number) => `一度に扱えるのは ${MAX_FILES} 枚までです。${n} 件は追加しませんでした。`;
export const ZIP_FAILED = 'ZIP を作れませんでした。枚数を減らして試すか、1 枚ずつ保存してください。';
export const zipFailedNotice = (saved: number, total: number) =>
  saved === 0
    ? ZIP_FAILED
    : `ZIP を ${total} つに分けて保存しようとしましたが、${saved + 1} つ目以降を作れませんでした（${saved} つ目までは保存済み）。メモリが足りない可能性があります。残りは 1 枚ずつ保存してください。`;
export const zipSplitNotice = (n: number) =>
  `変換結果が大きいため、ZIP を ${n} つに分けて保存しました（1 つあたり 500 MB まで）。ブラウザが複数のダウンロードの許可を求めた場合は、許可してください。`;
export const ZIPPING = 'ZIP を作成中…';

export function progressText(total: number, finished: number, failed: number): string {
  return `${total} 枚中 ${finished} 枚終了${failed > 0 ? `（うちエラー ${failed}）` : ''}`;
}

export const outdatedNotice = (n: number) => `設定が変わりました。完了済みの ${n} 件は前の設定で変換されています。`;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
