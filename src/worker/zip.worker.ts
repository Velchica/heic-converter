// ZIP 作成用の Worker（設計書 4.9）。無圧縮で格納し、ZIP 内の名前は UTF-8
import { downloadZip } from 'client-zip';
import type { ZipRequest, ZipResponse } from './messages';

const post = (msg: ZipResponse) => self.postMessage(msg);

self.onmessage = async (e: MessageEvent<ZipRequest>) => {
  const { id, files } = e.data;
  try {
    const now = new Date();
    const blob = await downloadZip(files.map((f) => ({ name: f.name, input: f.blob, lastModified: now }))).blob();
    post({ id, ok: true, blob });
  } catch (err) {
    console.error('[zip]', err);
    post({ id, ok: false });
  }
};
