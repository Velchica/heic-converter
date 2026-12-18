import type { ErrorCode } from '../app/codes';

/** 変換の失敗。code が画面に出す理由になる。cause は開発者ツールのコンソールにだけ出す */
export class ConvertError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly detail?: unknown,
  ) {
    super(code);
  }
}
