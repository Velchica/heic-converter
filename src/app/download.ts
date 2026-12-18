// 1 枚ずつ・ZIP のダウンロード（設計書 4.9）
import type { ZipRequest, ZipResponse } from '../worker/messages';

/** <a download> で保存させる。URL は 1 分後に解放する */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** heic-converter_YYYYMMDD-HHmmss.zip（PC の現地時刻） */
export function zipFileName(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `heic-converter_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.zip`;
}

let worker: Worker | null = null;
let seq = 0;

/** ZIP を Worker で作る。失敗したら null */
export function makeZip(files: { name: string; blob: Blob }[]): Promise<Blob | null> {
  worker ??= new Worker(new URL('../worker/zip.worker.ts', import.meta.url), { type: 'module' });
  const w = worker;
  const id = ++seq;
  return new Promise((resolve) => {
    const onMessage = (e: MessageEvent<ZipResponse>) => {
      if (e.data.id !== id) return;
      cleanup();
      resolve(e.data.ok ? e.data.blob : null);
    };
    const onError = (e: Event) => {
      e.preventDefault();
      cleanup();
      w.terminate();
      if (worker === w) worker = null;
      resolve(null);
    };
    const cleanup = () => {
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
    };
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    const req: ZipRequest = { id, files };
    w.postMessage(req);
  });
}
