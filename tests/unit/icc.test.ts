import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chooseHeifIcc, deflateZlib, iccDescription, inflateZlib, isSrgbProfile, isValidIcc } from '../../src/metadata/icc';

const p3 = new Uint8Array(readFileSync(new URL('../../src/assets/DisplayP3Compat-v4.icc', import.meta.url)));

describe('icc', () => {
  it('同梱の Display P3 プロファイルは正しい形で、sRGB ではない', () => {
    expect(isValidIcc(p3)).toBe(true);
    expect(iccDescription(p3)).toMatch(/P3/);
    expect(isSrgbProfile(p3)).toBe(false);
  });

  it('壊れたプロファイルを見分ける', () => {
    expect(isValidIcc(new Uint8Array(10))).toBe(false);
    expect(isValidIcc(p3.subarray(0, 200))).toBe(false);
  });

  it('HEIF の colr から埋め込むものを決める（設計書 4.6）', () => {
    const icc = Uint8Array.of(1, 2, 3);
    expect(chooseHeifIcc({ type: 'icc', icc }, p3)).toBe(icc);
    expect(chooseHeifIcc({ type: 'nclx', primaries: 12, transfer: 13, matrix: 6, fullRange: true }, p3)).toBe(p3);
    expect(chooseHeifIcc({ type: 'nclx', primaries: 1, transfer: 13, matrix: 6, fullRange: true }, p3)).toBeNull();
    expect(chooseHeifIcc({ type: 'nclx', primaries: 9, transfer: 16, matrix: 9, fullRange: false }, p3)).toBeNull();
    expect(chooseHeifIcc(null, p3)).toBeNull();
  });

  it('zlib の圧縮と展開が往復する', async () => {
    const z = await deflateZlib(p3);
    expect(z[0]).toBe(0x78); // zlib のヘッダー
    expect(await inflateZlib(z)).toEqual(p3);
  });

  it('展開できないデータは例外（呼び出し側で警告にする）', async () => {
    await expect(inflateZlib(Uint8Array.of(1, 2, 3, 4))).rejects.toThrow();
  });
});
