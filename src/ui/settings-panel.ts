// 変換の設定の欄（設計書 4.10・6.2）
import type { Controller } from '../app/controller';
import { clampQuality, type ExifMode, type OutputFormat } from '../app/settings';
import { EXIF_CATEGORIES, type ExifCategory } from '../metadata/exif-tags';

const CATEGORY_LABEL: Record<ExifCategory, string> = {
  datetime: '撮影日時',
  gps: '位置情報（GPS）',
  camera: 'カメラ・レンズ情報',
  shooting: '撮影設定',
  other: 'その他',
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function setupSettingsPanel(ctl: Controller): () => void {
  const fields = $<HTMLFieldSetElement>('settings-fields');
  const range = $<HTMLInputElement>('quality-range');
  const num = $<HTMLInputElement>('quality-number');
  const catTable = $<HTMLTableElement>('exif-categories');
  const pngNote = $('png-exif-note');
  const jpegNote = $('jpeg-note');

  // カテゴリの行を作る
  const tbody = catTable.tBodies[0];
  for (const cat of EXIF_CATEGORIES) {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = CATEGORY_LABEL[cat];
    th.id = `cat-${cat}`;
    const td = document.createElement('td');
    td.setAttribute('role', 'radiogroup');
    td.setAttribute('aria-labelledby', th.id);
    for (const [value, text] of [
      ['keep', '残す'],
      ['remove', '削除'],
    ] as const) {
      const label = document.createElement('label');
      const r = document.createElement('input');
      r.type = 'radio';
      r.name = `cat-${cat}`;
      r.value = value;
      r.addEventListener('change', () => {
        ctl.updateSettings({ exifCategories: { ...ctl.settings.exifCategories, [cat]: value === 'keep' } });
      });
      label.append(r, ` ${text}`);
      td.append(label);
    }
    tr.append(th, td);
    tbody.append(tr);
  }

  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="format"]')) {
    r.addEventListener('change', () => ctl.updateSettings({ format: r.value as OutputFormat }));
  }
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="exif-mode"]')) {
    r.addEventListener('change', () => ctl.updateSettings({ exifMode: r.value as ExifMode }));
  }
  range.addEventListener('input', () => {
    num.value = range.value;
    ctl.updateSettings({ jpegQuality: clampQuality(range.value, ctl.settings.jpegQuality) });
  });
  // 数値入力は入力欄から離れたときに 1〜100 の整数にそろえる（空なら直前の値に戻す）
  num.addEventListener('input', () => {
    const n = Number(num.value);
    if (num.value !== '' && Number.isInteger(n) && n >= 1 && n <= 100) {
      range.value = num.value;
      ctl.updateSettings({ jpegQuality: n });
    }
  });
  num.addEventListener('change', () => {
    const v = clampQuality(num.value, ctl.settings.jpegQuality);
    num.value = String(v);
    range.value = String(v);
    ctl.updateSettings({ jpegQuality: v });
  });
  $('reset-settings').addEventListener('click', () => ctl.resetSettings());

  const render = () => {
    const s = ctl.settings;
    const running = ctl.store.run.running;
    fields.disabled = running; // 実行中は設定をすべて無効にする（FR-16）
    for (const r of document.querySelectorAll<HTMLInputElement>('input[name="format"]')) r.checked = r.value === s.format;
    for (const r of document.querySelectorAll<HTMLInputElement>('input[name="exif-mode"]')) r.checked = r.value === s.exifMode;
    if (document.activeElement !== num) num.value = String(s.jpegQuality);
    range.value = String(s.jpegQuality);
    const qualityOff = s.format === 'png'; // PNG のときは画質を無効にする（FR-12）
    range.disabled = qualityOff;
    num.disabled = qualityOff;
    catTable.hidden = s.exifMode !== 'custom';
    for (const cat of EXIF_CATEGORIES) {
      for (const r of document.querySelectorAll<HTMLInputElement>(`input[name="cat-${cat}"]`)) {
        r.checked = (r.value === 'keep') === s.exifCategories[cat];
      }
    }
    const keepsAny = s.exifMode === 'keep-all' || (s.exifMode === 'custom' && Object.values(s.exifCategories).some(Boolean));
    pngNote.hidden = !(s.format === 'png' && keepsAny); // FR-25
    jpegNote.hidden = s.format !== 'jpeg'; // FR-05
  };
  ctl.onSettingsChange(render);
  return render;
}
