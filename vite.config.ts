/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import license from 'rollup-plugin-license';

// ライセンス一覧（設計書 9章）。
// Worker は別の設定でビルドされるため、本体・各 Worker のビルドで使われたパッケージを集め、
// 本体のビルドの最後に third-party-licenses.txt として 1 つにまとめて出力する。
interface Dep {
  name: string | null;
  version: string | null;
  license: string | null;
  licenseText: string | null;
  homepage?: string | null;
}
const collected = new Map<string, Dep>();

const collectLicenses = () =>
  license({
    thirdParty: {
      includePrivate: false,
      output: (deps: Dep[]) => {
        for (const d of deps) collected.set(`${d.name}@${d.version}`, d);
      },
    },
  }) as Plugin;

// 同梱しているが npm パッケージではないもの
const EXTRA = `----------------------------------------------------------------------
DisplayP3Compat-v4.icc (Compact-ICC-Profiles)
License: CC0-1.0
https://github.com/saucecontrol/Compact-ICC-Profiles

----------------------------------------------------------------------
libde265 (HEVC decoder, bundled in libheif-js)
License: LGPL-3.0
https://github.com/strukturag/libde265
`;

function emitLicenses(): Plugin {
  return {
    name: 'emit-third-party-licenses',
    apply: 'build',
    generateBundle() {
      const body = [...collected.values()]
        .sort((a, b) => String(a.name).localeCompare(String(b.name)))
        .map(
          (d) =>
            `----------------------------------------------------------------------\n` +
            `${d.name} ${d.version}\nLicense: ${d.license}\n${d.homepage ?? ''}\n\n${d.licenseText ?? '(license text not found)'}\n`,
        )
        .join('\n');
      this.emitFile({
        type: 'asset',
        fileName: 'third-party-licenses.txt',
        source: `Third-party software used by HEIC Converter\n\n${body}\n${EXTRA}`,
      });
    },
  };
}

export default defineConfig({
  build: {
    target: 'es2022',
  },
  worker: {
    format: 'es',
    plugins: () => [collectLicenses()],
  },
  plugins: [collectLicenses(), emitLicenses()],
  server: { host: '0.0.0.0', port: 5173 },
  preview: { host: '0.0.0.0', port: 4173 },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
