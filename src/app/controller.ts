// 画面の操作と、一覧・設定・変換をつなぐ（設計書 4.1・4.9・4.11）
import { makeZip, saveBlob, splitBySize, zipFileName } from './download';
import { ZIP_PART_MAX_BYTES } from './limits';
import { intake, type IntakeInput } from './intake';
import { assignOutputNames } from './naming';
import { Scheduler, type WorkerLike } from './scheduler';
import { defaultSettings, loadSettings, saveSettings, settingsKey, type Settings } from './settings';
import type { FileItem, Store } from './store';

export class Controller {
  settings: Settings = loadSettings();
  private scheduler: Scheduler;
  private settingsListeners = new Set<() => void>();
  private runKey = '';

  constructor(
    readonly store: Store,
    createWorker: () => WorkerLike = () =>
      new Worker(new URL('../worker/convert.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
  ) {
    this.scheduler = new Scheduler({
      createWorker,
      onStart: (id) => store.update(id, { status: 'converting' }),
      onResult: (resp) => {
        const it = store.get(resp.jobId);
        const run = store.run;
        run.finished++;
        if (it) {
          if (resp.type === 'done') {
            store.update(it.id, {
              status: 'done',
              reason: undefined,
              result: {
                blob: resp.blob,
                ext: this.runKey.startsWith('png') ? 'png' : 'jpg',
                settingsKey: this.runKey,
                warnings: resp.warnings,
              },
            });
          } else {
            run.failed++;
            store.update(it.id, { status: 'error', reason: resp.code, result: undefined });
          }
        }
        if (run.finished >= run.total) run.running = false;
        store.notify();
      },
    });
  }

  // ---- 設定 ----
  onSettingsChange(fn: () => void): void {
    this.settingsListeners.add(fn);
  }

  updateSettings(patch: Partial<Settings>): void {
    if (this.store.run.running) return; // 実行中は変えられない（FR-16）
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);
    for (const fn of this.settingsListeners) fn();
    this.store.notify();
  }

  resetSettings(): void {
    if (this.store.run.running) return;
    this.settings = defaultSettings();
    saveSettings(this.settings);
    for (const fn of this.settingsListeners) fn();
    this.store.notify();
  }

  // ---- 追加 ----
  async addFiles(inputs: IntakeInput[]): Promise<void> {
    if (inputs.length === 0) return;
    const { results, overflow } = await intake(inputs, this.store.items.length);
    const items: FileItem[] = results.map((r) => ({
      id: this.store.newId(),
      name: r.name,
      size: r.size,
      file: r.file,
      inputFormat: r.inputFormat,
      status: r.rejected ? 'rejected' : 'pending',
      reason: r.rejected,
    }));
    this.store.add(items);
    this.store.setNotice(overflow > 0 ? { kind: 'overflow', count: overflow } : null);
  }

  // ---- 変換 ----
  /** 待機中のファイルを変換する（FR-38） */
  convertPending(): void {
    if (this.store.run.running) return;
    const targets = this.store.items.filter((x) => x.status === 'pending' && x.file && x.inputFormat);
    if (targets.length === 0) return;
    const settings = structuredClone(this.settings); // 設定はこの時点の内容に固定する
    this.runKey = settingsKey(settings);
    this.store.run = { running: true, total: targets.length, finished: 0, failed: 0 };
    this.store.hasRun = true;
    this.store.notify();
    this.scheduler.enqueue(
      targets.map((t) => ({ jobId: t.id, file: t.file!, inputFormat: t.inputFormat!, settings })),
    );
  }

  /** 前の設定で変換された完了済みファイル（FR-39） */
  outdatedItems(): FileItem[] {
    const key = settingsKey(this.settings);
    return this.store.items.filter((x) => x.status === 'done' && x.result && x.result.settingsKey !== key);
  }

  /** 前の設定で変換されたものを待機中に戻して変換し直す。古い結果はここで破棄する */
  reconvertOutdated(): void {
    if (this.store.run.running) return;
    for (const it of this.outdatedItems()) {
      it.status = 'pending';
      it.result = undefined;
    }
    this.convertPending();
  }

  // ---- 一覧の操作 ----
  remove(id: number): void {
    this.store.remove(id);
  }

  clearAll(): void {
    this.store.clear();
  }

  // ---- 保存 ----
  private outputNames(): Map<number, string> {
    const done = this.store.items.filter((x) => x.status === 'done' && x.result);
    return assignOutputNames(done.map((x) => ({ id: x.id, name: x.name, ext: x.result!.ext })));
  }

  outputName(id: number): string | undefined {
    return this.outputNames().get(id);
  }

  saveOne(id: number): void {
    const it = this.store.get(id);
    const name = this.outputName(id);
    if (!it?.result || !name) return;
    saveBlob(it.result.blob, name);
  }

  async saveZip(): Promise<void> {
    if (this.store.run.running || this.store.zipping) return;
    const names = this.outputNames();
    const files = this.store.items
      .filter((x) => x.status === 'done' && x.result && names.has(x.id))
      .map((x) => ({ name: names.get(x.id)!, blob: x.result!.blob }));
    if (files.length === 0) return;
    this.store.zipping = true;
    this.store.setNotice(null);
    try {
      // 大きすぎる ZIP は作れないブラウザがあるため、合計サイズで分ける
      const parts = splitBySize(files, ZIP_PART_MAX_BYTES);
      const now = new Date();
      for (let i = 0; i < parts.length; i++) {
        let zip = await makeZip(parts[i]);
        if (!zip) {
          this.store.setNotice({ kind: 'zip-failed', saved: i, total: parts.length });
          return;
        }
        saveBlob(zip, zipFileName(now, parts.length > 1 ? i + 1 : undefined));
        zip = null; // 次の ZIP を作る前に参照を手放す
      }
      if (parts.length > 1) this.store.setNotice({ kind: 'zip-split', count: parts.length });
    } finally {
      this.store.zipping = false;
      this.store.notify();
    }
  }

  hasResults(): boolean {
    return this.store.items.some((x) => x.status === 'done');
  }
}
