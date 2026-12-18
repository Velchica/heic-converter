// ファイル追加時の判定（設計書 4.2）
import { DETECT_BYTES, detectFormat, type InputFormat } from '../formats/detect';
import type { RejectCode } from './codes';
import { MAX_FILE_SIZE, MAX_FILES } from './limits';

export type IntakeInput = { kind: 'file'; file: File } | { kind: 'folder'; name: string };

export interface IntakeResult {
  name: string;
  size: number;
  file: File | null;
  inputFormat?: InputFormat;
  rejected?: RejectCode;
}

export async function defaultReadHead(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, DETECT_BYTES).arrayBuffer());
}

/**
 * 追加されたものを判定する。判定の順は 枚数 → サイズ → 形式。
 * 結果は入力と同じ順（判定の速さで入れ替わらない）。overflow は一覧に入れなかった件数。
 */
export async function intake(
  inputs: IntakeInput[],
  currentCount: number,
  readHead: (f: File) => Promise<Uint8Array> = defaultReadHead,
): Promise<{ results: IntakeResult[]; overflow: number }> {
  const room = Math.max(0, MAX_FILES - currentCount);
  const taken = inputs.slice(0, room);
  const overflow = inputs.length - taken.length;
  const results = await Promise.all(
    taken.map(async (inp): Promise<IntakeResult> => {
      if (inp.kind === 'folder') return { name: inp.name, size: 0, file: null, rejected: 'NOT_A_FILE' };
      const f = inp.file;
      const base = { name: f.name, size: f.size, file: f };
      if (f.size > MAX_FILE_SIZE) return { ...base, rejected: 'FILE_TOO_LARGE' };
      let head: Uint8Array;
      try {
        head = await readHead(f);
      } catch {
        return { ...base, rejected: 'READ_FAILED' };
      }
      const fmt = detectFormat(head);
      return fmt ? { ...base, inputFormat: fmt } : { ...base, rejected: 'UNSUPPORTED_FORMAT' };
    }),
  );
  return { results, overflow };
}
