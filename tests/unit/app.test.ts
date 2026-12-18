import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { splitBySize, zipFileName } from '../../src/app/download';
import { intake, type IntakeInput } from '../../src/app/intake';
import { MAX_FILES, MAX_FILE_SIZE } from '../../src/app/limits';
import { assignOutputNames } from '../../src/app/naming';
import { Scheduler, type WorkerLike } from '../../src/app/scheduler';
import {
  STORAGE_KEY,
  clampQuality,
  defaultSettings,
  loadSettings,
  saveSettings,
  settingsKey,
} from '../../src/app/settings';
import type { ConvertRequest, ConvertResponse } from '../../src/worker/messages';
import { buildPng } from '../helpers/builders';

describe('assignOutputNames', () => {
  const names = (list: [string, 'jpg' | 'png'][]) =>
    [...assignOutputNames(list.map(([name, ext], i) => ({ id: i, name, ext }))).values()];

  it('拡張子を付け替える。. がない名前にはそのまま付ける', () => {
    expect(names([['IMG_0001.HEIC', 'jpg'], ['photo.tar.heic', 'png'], ['noext', 'jpg']])).toEqual([
      'IMG_0001.jpg',
      'photo.tar.png',
      'noext.jpg',
    ]);
  });

  it('大文字・小文字違いの重複に番号を付ける', () => {
    expect(names([['IMG_0001.HEIC', 'jpg'], ['IMG_0001.heic', 'jpg']])).toEqual(['IMG_0001.jpg', 'IMG_0001 (1).jpg']);
  });

  it('すでに使われている番号付きの名前を避ける（設計書 4.8 の例）', () => {
    expect(names([['IMG (1).HEIC', 'jpg'], ['IMG.HEIC', 'jpg'], ['IMG.heic', 'jpg']])).toEqual([
      'IMG (1).jpg',
      'IMG.jpg',
      'IMG (2).jpg',
    ]);
  });

  it('形式が違えば重ならない', () => {
    expect(names([['a.heic', 'jpg'], ['a.png', 'png'], ['a.jpg', 'jpg']])).toEqual(['a.jpg', 'a.png', 'a (1).jpg']);
  });

  it('NFC に正規化する（Mac の濁点の分かれた名前）', () => {
    const nfd = 'がき.heic'; // 「が」を分けた形
    const [n] = names([[nfd, 'jpg']]);
    expect(n).toBe('がき.jpg');
    expect(n.normalize('NFC')).toBe(n);
    expect(names([[nfd, 'jpg'], ['がき.HEIC', 'jpg']])[1]).toBe('がき (1).jpg');
  });
});

describe('ZIP の分割とファイル名', () => {
  const f = (size: number) => ({ blob: { size } });
  it('合計サイズが上限以下になるように、順番を保って分ける', () => {
    const parts = splitBySize([f(300), f(150), f(100), f(600), f(50)], 500);
    expect(parts.map((p) => p.map((x) => x.blob.size))).toEqual([[300, 150], [100], [600], [50]]);
    expect(splitBySize([], 500)).toEqual([]);
    expect(splitBySize([f(1), f(2)], 500)).toHaveLength(1);
  });
  it('ZIP 名は作成時の現地時刻。分けたときは番号を付ける', () => {
    const d = new Date(2026, 11, 18, 9, 5, 7);
    expect(zipFileName(d)).toBe('heic-converter_20261218-090507.zip');
    expect(zipFileName(d, 2)).toBe('heic-converter_20261218-090507_2.zip');
  });
});

describe('intake', () => {
  const file = (name: string, bytes: Uint8Array, size?: number) => {
    const f = new File([bytes as BlobPart], name);
    if (size !== undefined) Object.defineProperty(f, 'size', { value: size });
    return { kind: 'file', file: f } as IntakeInput;
  };
  const png = buildPng(1, 1);

  it('枚数 → サイズ → 形式の順に判定し、入力の順を保つ', async () => {
    let n = 0;
    // 先に追加したものほど読み込みが遅いようにして、順番が入れ替わらないことを確かめる
    const slowRead = async (f: File) => {
      await new Promise((r) => setTimeout(r, 30 - n++ * 10));
      return new Uint8Array(await f.arrayBuffer()).subarray(0, 4096);
    };
    const { results, overflow } = await intake(
      [
        file('a.png', png),
        file('big.heic', png, MAX_FILE_SIZE + 1),
        file('memo.txt', new TextEncoder().encode('hello')),
        { kind: 'folder', name: 'photos' },
      ],
      0,
      slowRead,
    );
    expect(overflow).toBe(0);
    expect(results.map((r) => [r.name, r.inputFormat ?? r.rejected])).toEqual([
      ['a.png', 'png'],
      ['big.heic', 'FILE_TOO_LARGE'],
      ['memo.txt', 'UNSUPPORTED_FORMAT'],
      ['photos', 'NOT_A_FILE'],
    ]);
  });

  it('拡張子ではなく中身で判定する', async () => {
    const { results } = await intake([file('photo.jpg', png)], 0);
    expect(results[0].inputFormat).toBe('png');
  });

  it('上限を超えた分は入れず、件数を返す', async () => {
    const inputs = Array.from({ length: 5 }, (_, i) => file(`${i}.png`, png));
    const { results, overflow } = await intake(inputs, MAX_FILES - 3);
    expect(results).toHaveLength(3);
    expect(overflow).toBe(2);
  });

  it('先頭を読めなければ READ_FAILED', async () => {
    const { results } = await intake([file('x.png', png)], 0, () => Promise.reject(new Error('gone')));
    expect(results[0].rejected).toBe('READ_FAILED');
  });
});

describe('settings', () => {
  it('画質を 1〜100 の整数にそろえる', () => {
    expect(clampQuality('85.6', 90)).toBe(86);
    expect(clampQuality(0, 90)).toBe(1);
    expect(clampQuality(1000, 90)).toBe(100);
    expect(clampQuality('', 77)).toBe(77);
    expect(clampQuality('abc', 77)).toBe(77);
  });

  it('壊れた保存データは初期値に戻す', () => {
    const storage = (v: string) => ({ getItem: () => v });
    expect(loadSettings(storage('not json'))).toEqual(defaultSettings());
    const s = loadSettings(storage(JSON.stringify({ format: 'gif', jpegQuality: 55.2, exifMode: 'custom', exifCategories: { gps: false, datetime: 'x' } })));
    expect(s.format).toBe('jpeg');
    expect(s.jpegQuality).toBe(55);
    expect(s.exifMode).toBe('custom');
    expect(s.exifCategories).toEqual({ datetime: true, gps: false, camera: true, shooting: true, other: true });
  });

  it('保存できない環境でも例外にならない', () => {
    expect(() => saveSettings(defaultSettings(), { setItem: () => { throw new Error('denied'); } })).not.toThrow();
    expect(loadSettings({ getItem: () => { throw new Error('denied'); } })).toEqual(defaultSettings());
    const saved: Record<string, string> = {};
    saveSettings(defaultSettings(), { setItem: (k, v) => (saved[k] = v) });
    expect(JSON.parse(saved[STORAGE_KEY]).format).toBe('jpeg');
  });

  it('設定キー: 結果を左右する設定だけで決まる', () => {
    const a = defaultSettings();
    const png = { ...a, format: 'png' as const };
    expect(settingsKey({ ...png, jpegQuality: 10 })).toBe(settingsKey(png)); // PNG では画質は関係ない
    expect(settingsKey({ ...a, jpegQuality: 80 })).not.toBe(settingsKey(a));
    // 「個別に選ぶ」で全部残す ＝「すべて残す」
    expect(settingsKey({ ...a, exifMode: 'custom' })).toBe(settingsKey(a));
    // 「個別に選ぶ」で全部削除 ＝「すべて削除」
    const none = { datetime: false, gps: false, camera: false, shooting: false, other: false };
    expect(settingsKey({ ...a, exifMode: 'custom', exifCategories: none })).toBe(settingsKey({ ...a, exifMode: 'remove-all' }));
  });
});

describe('Scheduler', () => {
  class FakeWorker implements WorkerLike {
    static all: FakeWorker[] = [];
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;
    received: ConvertRequest[] = [];
    terminated = false;
    constructor() {
      FakeWorker.all.push(this);
    }
    postMessage(msg: unknown) {
      this.received.push(msg as ConvertRequest);
    }
    terminate() {
      this.terminated = true;
    }
    reply(resp: ConvertResponse) {
      this.onmessage?.({ data: resp } as MessageEvent);
    }
    get current() {
      return this.received[this.received.length - 1];
    }
  }

  const job = (id: number, fmt: 'heif' | 'jpeg' = 'jpeg') => ({
    jobId: id,
    file: new File([], `${id}`),
    inputFormat: fmt,
    settings: defaultSettings(),
  });
  const done = (id: number, w = 100, h = 100): ConvertResponse => ({ type: 'done', jobId: id, blob: new Blob([]), width: w, height: h, warnings: [] });

  let results: ConvertResponse[];
  let started: number[];
  const make = (opts: Partial<ConstructorParameters<typeof Scheduler>[0]> = {}) =>
    new Scheduler({
      createWorker: () => new FakeWorker(),
      onStart: (id) => started.push(id),
      onResult: (r) => results.push(r),
      concurrency: 2,
      timeoutMs: 1000,
      recyclePixels: 20_000_000,
      recycleCount: 3,
      ...opts,
    });

  beforeEach(() => {
    FakeWorker.all = [];
    results = [];
    started = [];
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('2 並列で割り当て、終わったら次を渡す。Worker は使い回す', () => {
    const s = make();
    s.enqueue([job(1), job(2), job(3)]);
    expect(started).toEqual([1, 2]);
    expect(FakeWorker.all).toHaveLength(2);
    FakeWorker.all[0].reply(done(1));
    expect(started).toEqual([1, 2, 3]);
    expect(FakeWorker.all).toHaveLength(2);
    expect(FakeWorker.all[0].current.jobId).toBe(3);
  });

  it('1 件の失敗で止まらない', () => {
    const s = make();
    s.enqueue([job(1), job(2), job(3)]);
    FakeWorker.all[0].reply({ type: 'error', jobId: 1, code: 'DECODE_FAILED' });
    FakeWorker.all[1].reply(done(2));
    FakeWorker.all[0].reply(done(3));
    expect(results.map((r) => r.type)).toEqual(['error', 'done', 'done']);
    expect(s.pending).toBe(0);
  });

  it('時間切れ: Worker を終了して作り直し、TIMEOUT にする', () => {
    const s = make({ concurrency: 1 });
    s.enqueue([job(1), job(2)]);
    vi.advanceTimersByTime(1001);
    expect(results).toEqual([{ type: 'error', jobId: 1, code: 'TIMEOUT' }]);
    expect(FakeWorker.all[0].terminated).toBe(true);
    expect(FakeWorker.all).toHaveLength(2);
    expect(FakeWorker.all[1].current.jobId).toBe(2);
    // 終了させた Worker から遅れて届いた返事は無視する
    FakeWorker.all[0].reply(done(1));
    expect(results).toHaveLength(1);
  });

  it('異常終了: 作り直して WORKER_CRASHED にし、残りを続ける', () => {
    const s = make({ concurrency: 1 });
    s.enqueue([job(1), job(2)]);
    FakeWorker.all[0].onerror?.(new Event('error'));
    expect(results[0]).toEqual({ type: 'error', jobId: 1, code: 'WORKER_CRASHED' });
    expect(FakeWorker.all[1].current.jobId).toBe(2);
    expect(s.workerCount).toBe(1);
  });

  it('大きな HEIF の後と、HEIF を一定枚数処理するごとに作り直す', () => {
    const s = make({ concurrency: 1 });
    s.enqueue([job(1, 'heif')]);
    FakeWorker.all[0].reply(done(1, 8064, 6048));
    expect(FakeWorker.all[0].terminated).toBe(true);

    s.enqueue([job(2, 'heif'), job(3, 'heif'), job(4, 'heif'), job(5, 'jpeg')]);
    const w = FakeWorker.all[1];
    w.reply(done(2));
    w.reply(done(3));
    expect(w.terminated).toBe(false);
    w.reply(done(4)); // 3 枚目
    expect(w.terminated).toBe(true);
    expect(FakeWorker.all[2].current.jobId).toBe(5);
  });

  it('JPEG などは何枚処理しても作り直さない', () => {
    const s = make({ concurrency: 1 });
    s.enqueue([job(1), job(2), job(3), job(4)]);
    for (let i = 1; i <= 4; i++) FakeWorker.all[0].reply(done(i, 9000, 5000));
    expect(FakeWorker.all).toHaveLength(1);
  });
});
