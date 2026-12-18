// ファイル一覧（設計書 6.2）。ファイル名など利用者のファイルから来る文字列は必ず textContent で表示する
import type { Controller } from '../app/controller';
import type { FileItem } from '../app/store';
import { REASON, STATUS, WARNING, formatSize } from './messages';

export function setupFileList(ctl: Controller): () => void {
  const tbody = document.getElementById('file-rows') as HTMLTableSectionElement;
  const empty = document.getElementById('empty')!;
  const rows = new Map<number, { tr: HTMLTableRowElement; sig: string }>();

  tbody.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]');
    if (!btn) return;
    const id = Number(btn.closest('tr')?.dataset.id);
    if (btn.dataset.action === 'save') ctl.saveOne(id);
    else if (btn.dataset.action === 'remove') ctl.remove(id);
  });

  return () => {
    const { items, run } = ctl.store;
    empty.hidden = items.length > 0;
    const alive = new Set(items.map((x) => x.id));
    for (const [id, r] of rows) {
      if (!alive.has(id)) {
        r.tr.remove();
        rows.delete(id);
      }
    }
    let prev: HTMLTableRowElement | null = null;
    for (const it of items) {
      // 表示に関わる値が変わった行だけ作り直す
      const sig = `${it.status}|${it.reason ?? ''}|${it.result?.blob.size ?? ''}|${it.result?.warnings.join(',') ?? ''}|${run.running}`;
      let r = rows.get(it.id);
      if (!r || r.sig !== sig) {
        const tr = renderRow(it, run.running);
        if (r) r.tr.replaceWith(tr);
        r = { tr, sig };
        rows.set(it.id, r);
      }
      // 並び順を保つ
      const expected: ChildNode | null = prev ? prev.nextSibling : tbody.firstChild;
      if (expected !== r.tr) tbody.insertBefore(r.tr, expected);
      prev = r.tr;
    }
  };
}

function cell(text: string, className?: string): HTMLTableCellElement {
  const td = document.createElement('td');
  td.textContent = text;
  if (className) td.className = className;
  return td;
}

function renderRow(it: FileItem, running: boolean): HTMLTableRowElement {
  const tr = document.createElement('tr');
  tr.dataset.id = String(it.id);
  tr.className = `status-${it.status}`;

  const name = cell(it.name, 'name');
  name.title = it.name;

  const status = document.createElement('td');
  const badge = document.createElement('span');
  badge.className = `badge ${it.status}`;
  badge.textContent = STATUS[it.status];
  status.append(badge);

  // エラー・対象外・警告は理由を同じ行に表示する（FR-32）
  const detail = it.reason ? REASON[it.reason] : it.result?.warnings.map((w) => `⚠ ${WARNING[w]}`).join(' ');
  if (detail) {
    const p = document.createElement('div');
    p.className = it.reason ? 'reason' : 'warning';
    p.textContent = detail;
    status.append(p);
  }

  const after = cell(it.result ? formatSize(it.result.blob.size) : '', 'num');

  const ops = document.createElement('td');
  ops.className = 'ops';
  if (it.status === 'done' && it.result) {
    ops.append(button('save', '保存', `${it.name} の変換結果を保存`, false));
  }
  ops.append(button('remove', '×', `${it.name} を一覧から削除`, running));

  tr.append(name, cell(it.file || it.size ? formatSize(it.size) : '', 'num'), status, after, ops);
  return tr;
}

function button(action: string, text: string, label: string, disabled: boolean): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = action === 'save' ? 'button small' : 'button small ghost';
  b.dataset.action = action;
  b.textContent = text;
  b.setAttribute('aria-label', label);
  b.disabled = disabled;
  return b;
}
