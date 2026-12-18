// メインスレッドと Worker のメッセージ（設計書 4.3・4.9）
import type { ErrorCode, WarningCode } from '../app/codes';
import type { Settings } from '../app/settings';
import type { InputFormat } from '../formats/detect';

export interface ConvertRequest {
  type: 'convert';
  jobId: number;
  file: File;
  inputFormat: InputFormat;
  settings: Settings;
}

export type ConvertResponse =
  | { type: 'done'; jobId: number; blob: Blob; width: number; height: number; warnings: WarningCode[] }
  | { type: 'error'; jobId: number; code: ErrorCode; detail?: string };

export interface ZipRequest {
  id: number;
  files: { name: string; blob: Blob }[];
}

export type ZipResponse = { id: number; ok: true; blob: Blob } | { id: number; ok: false };
