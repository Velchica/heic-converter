// Worker の管理と変換ジョブの割り当て（設計書 4.3）
import type { ErrorCode } from './codes';
import type { InputFormat } from '../formats/detect';
import type { ConvertRequest, ConvertResponse } from '../worker/messages';
import type { Settings } from './settings';
import {
  CONCURRENCY,
  JOB_TIMEOUT_MS,
  RECYCLE_AFTER_HEIF_COUNT,
  RECYCLE_AFTER_HEIF_PIXELS,
} from './limits';

export interface WorkerLike {
  postMessage(msg: unknown): void;
  terminate(): void;
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: Event) => void) | null;
}

export interface Job {
  jobId: number;
  file: File;
  inputFormat: InputFormat;
  settings: Settings;
}

export interface SchedulerOptions {
  createWorker: () => WorkerLike;
  onStart: (jobId: number) => void;
  onResult: (resp: ConvertResponse) => void;
  concurrency?: number;
  timeoutMs?: number;
  recyclePixels?: number;
  recycleCount?: number;
}

interface Slot {
  worker: WorkerLike | null;
  heifCount: number;
  job: Job | null;
  timer: ReturnType<typeof setTimeout> | null;
}

export class Scheduler {
  private queue: Job[] = [];
  private slots: Slot[];
  private readonly timeoutMs: number;
  private readonly recyclePixels: number;
  private readonly recycleCount: number;

  constructor(private readonly opt: SchedulerOptions) {
    this.slots = Array.from({ length: opt.concurrency ?? CONCURRENCY }, () => ({
      worker: null,
      heifCount: 0,
      job: null,
      timer: null,
    }));
    this.timeoutMs = opt.timeoutMs ?? JOB_TIMEOUT_MS;
    this.recyclePixels = opt.recyclePixels ?? RECYCLE_AFTER_HEIF_PIXELS;
    this.recycleCount = opt.recycleCount ?? RECYCLE_AFTER_HEIF_COUNT;
  }

  enqueue(jobs: Job[]): void {
    this.queue.push(...jobs);
    this.pump();
  }

  /** 待ちのジョブと処理中のジョブの数 */
  get pending(): number {
    return this.queue.length + this.slots.filter((s) => s.job).length;
  }

  /** 開いている Worker の数（テスト用） */
  get workerCount(): number {
    return this.slots.filter((s) => s.worker).length;
  }

  dispose(): void {
    this.queue = [];
    for (const s of this.slots) {
      if (s.timer) clearTimeout(s.timer);
      s.job = null;
      this.recycle(s);
    }
  }

  private pump(): void {
    for (const slot of this.slots) {
      if (slot.job || this.queue.length === 0) continue;
      this.assign(slot, this.queue.shift()!);
    }
  }

  private assign(slot: Slot, job: Job): void {
    if (!slot.worker) {
      const w = this.opt.createWorker();
      w.onmessage = (e) => this.handleMessage(slot, w, e.data as ConvertResponse);
      w.onerror = (e) => {
        e.preventDefault?.();
        if (slot.worker === w) this.fail(slot, 'WORKER_CRASHED');
      };
      slot.worker = w;
    }
    slot.job = job;
    slot.timer = setTimeout(() => this.fail(slot, 'TIMEOUT'), this.timeoutMs);
    this.opt.onStart(job.jobId);
    const req: ConvertRequest = { type: 'convert', ...job };
    slot.worker.postMessage(req);
  }

  private handleMessage(slot: Slot, w: WorkerLike, resp: ConvertResponse): void {
    if (slot.worker !== w || !slot.job || resp?.jobId !== slot.job.jobId) return;
    const job = slot.job;
    this.finish(slot);
    if (job.inputFormat === 'heif') {
      slot.heifCount++;
      // wasm のメモリは縮まないため、大きな HEIF の後・一定枚数ごと・失敗の後は作り直す
      const big = resp.type === 'done' && resp.width * resp.height > this.recyclePixels;
      if (big || slot.heifCount >= this.recycleCount || resp.type === 'error') this.recycle(slot);
    }
    this.opt.onResult(resp);
    this.pump();
  }

  private fail(slot: Slot, code: ErrorCode): void {
    const job = slot.job;
    this.finish(slot);
    this.recycle(slot);
    if (job) this.opt.onResult({ type: 'error', jobId: job.jobId, code });
    this.pump();
  }

  private finish(slot: Slot): void {
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = null;
    slot.job = null;
  }

  private recycle(slot: Slot): void {
    slot.worker?.terminate();
    slot.worker = null;
    slot.heifCount = 0;
  }
}
