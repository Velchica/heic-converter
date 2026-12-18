// エラー・警告・対象外の理由のコード（設計書 6.4）。表示する文言は ui/messages.ts

export type RejectCode = 'UNSUPPORTED_FORMAT' | 'FILE_TOO_LARGE' | 'NOT_A_FILE' | 'READ_FAILED';

export type ErrorCode =
  | 'TOO_MANY_PIXELS'
  | 'DECODE_FAILED'
  | 'ENCODE_FAILED'
  | 'HEIF_LOAD_FAILED'
  | 'WORKER_CRASHED'
  | 'TIMEOUT';

export type WarningCode = 'EXIF_MAKERNOTE_DROPPED' | 'EXIF_DROPPED' | 'METADATA_READ_FAILED';

export type ReasonCode = RejectCode | ErrorCode;
