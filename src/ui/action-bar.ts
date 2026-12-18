// 操作欄: 変換する・進み具合・ZIP・すべてクリア・変換し直し・通知（設計書 4.11・6.2）
import type { Controller } from '../app/controller';
import { ZIPPING, outdatedNotice, overflowNotice, progressText, zipFailedNotice, zipSplitNotice } from './messages';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function setupActionBar(ctl: Controller): () => void {
  const convert = $<HTMLButtonElement>('convert');
  const progress = $('progress');
  const zip = $<HTMLButtonElement>('save-zip');
  const clear = $<HTMLButtonElement>('clear-all');
  const notice = $('notice');
  const outdated = $('outdated');
  const outdatedText = $('outdated-text');
  const reconvert = $<HTMLButtonElement>('reconvert');

  convert.addEventListener('click', () => ctl.convertPending());
  zip.addEventListener('click', () => void ctl.saveZip());
  clear.addEventListener('click', () => ctl.clearAll());
  reconvert.addEventListener('click', () => ctl.reconvertOutdated());

  return () => {
    const { store } = ctl;
    const { run } = store;
    const pending = store.countBy('pending');
    const done = store.countBy('done');
    convert.disabled = run.running || pending === 0;
    zip.disabled = run.running || done === 0 || store.zipping;
    clear.disabled = run.running || store.items.length === 0;
    zip.textContent = store.zipping ? ZIPPING : 'ZIP でまとめて保存';
    // 実行が終わった後も、次の実行まで表示を残す
    progress.textContent = store.hasRun ? progressText(run.total, run.finished, run.failed) : '';

    const n = store.notice;
    notice.hidden = !n;
    notice.textContent = !n
      ? ''
      : n.kind === 'overflow'
        ? overflowNotice(n.count)
        : n.kind === 'zip-split'
          ? zipSplitNotice(n.count)
          : zipFailedNotice(n.saved, n.total);

    const old = run.running ? 0 : ctl.outdatedItems().length;
    outdated.hidden = old === 0;
    outdatedText.textContent = old ? `⚠ ${outdatedNotice(old)}` : '';
    reconvert.disabled = store.zipping;
  };
}
