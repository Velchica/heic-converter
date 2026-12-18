// ファイル一覧と実行状態の管理、変更通知（設計書 5.1）
import type { ReasonCode, WarningCode } from './codes';
import type { InputFormat } from '../formats/detect';

export type ItemStatus = 'pending' | 'converting' | 'done' | 'error' | 'rejected';

export interface FileItem {
  id: number;
  name: string;
  size: number;
  file: File | null; // フォルダーなどは null
  inputFormat?: InputFormat;
  status: ItemStatus;
  reason?: ReasonCode;
  result?: {
    blob: Blob;
    ext: 'jpg' | 'png';
    settingsKey: string;
    warnings: WarningCode[];
  };
}

export interface RunState {
  running: boolean;
  total: number;
  finished: number;
  failed: number;
}

export type Notice =
  | { kind: 'overflow'; count: number }
  | { kind: 'zip-failed'; saved: number; total: number }
  | { kind: 'zip-split'; count: number }
  | null;

export class Store {
  items: FileItem[] = [];
  run: RunState = { running: false, total: 0, finished: 0, failed: 0 };
  /** 直近の実行の結果を表示するか（最初の実行まで非表示） */
  hasRun = false;
  zipping = false;
  notice: Notice = null;
  private nextId = 1;
  private listeners = new Set<() => void>();

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 変更をまとめて通知する（同じタスク内の変更は 1 回にまとめる） */
  private scheduled = false;
  notify(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      for (const fn of this.listeners) fn();
    });
  }

  newId(): number {
    return this.nextId++;
  }

  add(items: FileItem[]): void {
    this.items.push(...items);
    this.notify();
  }

  get(id: number): FileItem | undefined {
    return this.items.find((x) => x.id === id);
  }

  update(id: number, patch: Partial<FileItem>): void {
    const it = this.get(id);
    if (!it) return;
    Object.assign(it, patch);
    this.notify();
  }

  remove(id: number): void {
    if (this.run.running) return;
    this.items = this.items.filter((x) => x.id !== id);
    this.notify();
  }

  clear(): void {
    if (this.run.running) return;
    this.items = [];
    this.hasRun = false;
    this.notice = null;
    this.notify();
  }

  setNotice(n: Notice): void {
    this.notice = n;
    this.notify();
  }

  countBy(status: ItemStatus): number {
    return this.items.filter((x) => x.status === status).length;
  }
}
