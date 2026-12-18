// ドロップ領域とファイル選択（設計書 6.2）
import type { IntakeInput } from '../app/intake';

export function setupDropZone(zone: HTMLElement, input: HTMLInputElement, onAdd: (inputs: IntakeInput[]) => void): void {
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    input.value = ''; // 同じファイルをもう一度選べるようにする
    onAdd(files.map((file) => ({ kind: 'file', file })));
  });

  let depth = 0;
  const setActive = (on: boolean) => zone.classList.toggle('dragging', on);

  // ページ全体でドロップを受け付ける（領域の外に落としても、ブラウザが画像を開かないようにする）
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    setActive(true);
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) setActive(false);
  });
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    setActive(false);
    onAdd(collect(e.dataTransfer!));
  });
}

function hasFiles(e: DragEvent): boolean {
  return !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
}

/** ドロップされたものを、落とした順に並べる。フォルダーは中を探さず「対象外」にする */
function collect(dt: DataTransfer): IntakeInput[] {
  const out: IntakeInput[] = [];
  const items = [...dt.items].filter((i) => i.kind === 'file');
  if (items.length > 0) {
    for (const item of items) {
      const entry = item.webkitGetAsEntry?.();
      if (entry?.isDirectory) {
        out.push({ kind: 'folder', name: entry.name });
        continue;
      }
      const f = item.getAsFile();
      if (f) out.push({ kind: 'file', file: f });
    }
    return out;
  }
  return [...dt.files].map((file) => ({ kind: 'file', file }));
}
