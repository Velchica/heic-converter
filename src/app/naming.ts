// 出力ファイル名の決定（設計書 4.8）

/** 元の名前から拡張子を付け替えた名前（重なりは考えない） */
export function baseOutputName(original: string, ext: 'jpg' | 'png'): { base: string; ext: string } {
  const nfc = original.normalize('NFC');
  const dot = nfc.lastIndexOf('.');
  let base = dot > 0 ? nfc.slice(0, dot) : dot === 0 ? '' : nfc;
  if (base === '') base = 'image';
  return { base, ext };
}

/**
 * 一覧の並び順（追加順）で、完了済みのファイルに出力名を付ける。
 * 名前が重なれば後のものに " (1)"、" (2)"…を付ける。番号はすでに使われている名前と重ならない最小のもの。
 * 比較は大文字・小文字を区別しない（Windows に合わせる）。
 */
export function assignOutputNames(items: { id: number; name: string; ext: 'jpg' | 'png' }[]): Map<number, string> {
  const used = new Set<string>();
  const out = new Map<number, string>();
  for (const it of items) {
    const { base, ext } = baseOutputName(it.name, it.ext);
    let name = `${base}.${ext}`;
    for (let n = 1; used.has(name.toLowerCase()); n++) name = `${base} (${n}).${ext}`;
    used.add(name.toLowerCase());
    out.set(it.id, name);
  }
  return out;
}
