// 変換用 Worker の入口（設計書 4.3）
import { convert } from './convert';
import { ConvertError } from './errors';
import type { ConvertRequest, ConvertResponse } from './messages';

const post = (msg: ConvertResponse) => self.postMessage(msg);

self.onmessage = async (e: MessageEvent<ConvertRequest>) => {
  const req = e.data;
  if (req?.type !== 'convert') return;
  try {
    const r = await convert(req);
    post({ type: 'done', jobId: req.jobId, blob: r.blob, width: r.width, height: r.height, warnings: r.warnings });
  } catch (err) {
    // 詳細は開発者ツールのコンソールにだけ出す（設計書 7章）
    console.error('[convert]', req.file?.name, err instanceof ConvertError ? err.detail ?? err.code : err);
    const code = err instanceof ConvertError ? err.code : 'DECODE_FAILED';
    post({ type: 'error', jobId: req.jobId, code });
  }
};
