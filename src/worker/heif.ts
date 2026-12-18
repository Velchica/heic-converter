// libheif-js の遅延読み込みと、HEIF のメイン画像のデコード（設計書 4.4.1）
import wasmUrl from 'libheif-js/libheif-wasm/libheif.wasm?url';
import { ConvertError } from './errors';

// libheif-js の embind の関数（使うものだけ）
interface Libheif {
  heif_context_alloc(): unknown;
  heif_context_free(ctx: unknown): void;
  heif_context_read_from_memory(ctx: unknown, data: Uint8Array): { code: unknown; message: unknown };
  heif_js_context_get_primary_image_handle(ctx: unknown): (unknown & { code?: number }) | null;
  heif_image_handle_has_alpha_channel(handle: unknown): number;
  heif_image_handle_release(handle: unknown): void;
  heif_js_decode_image2(handle: unknown, colorspace: unknown, chroma: unknown): DecodedImage | { code: number } | null;
  heif_image_release(image: unknown): void;
  // 列挙型は数値ではなく embind のオブジェクト。比べるときは必ずこれらの値と比べる
  heif_error_code: { heif_error_Ok: unknown };
  heif_colorspace: { heif_colorspace_RGB: unknown };
  heif_chroma: { heif_chroma_interleaved_RGBA: unknown };
  heif_channel: { heif_channel_interleaved: unknown };
}

interface DecodedImage {
  image: unknown;
  channels: { id: unknown; width: number; height: number; stride: number; data: Uint8Array }[];
  code?: number;
}

let lib: Promise<Libheif> | null = null;

/** HEIF を初めて処理するときに読み込む（NFR-05）。wasm は自サイトの /assets/ から取得する */
export function loadLibheif(): Promise<Libheif> {
  lib ??= import('libheif-js/libheif-wasm/libheif.js')
    .then(
      (m) =>
        new Promise<Libheif>((resolve, reject) => {
          const factory = (m as unknown as { default: (o: object) => unknown }).default;
          // Emscripten は渡したオブジェクトそのものを Module として使う
          const moduleArg: Record<string, unknown> = {
            locateFile: () => wasmUrl,
            onAbort: (r: unknown) => reject(new Error(`libheif abort: ${String(r)}`)),
          };
          moduleArg.onRuntimeInitialized = () => resolve(moduleArg as unknown as Libheif);
          factory(moduleArg);
        }),
    )
    .catch((e) => {
      lib = null; // 次の機会に読み込み直せるようにする
      throw new ConvertError('HEIF_LOAD_FAILED', e);
    });
  return lib;
}

/** メイン画像を RGBA にデコードする。回転・反転・切り抜き（irot・imir・clap）は libheif が適用する */
export async function decodeHeif(bytes: Uint8Array): Promise<{ imageData: ImageData; hasAlpha: boolean }> {
  const m = await loadLibheif();
  const ctx = m.heif_context_alloc();
  if (!ctx) throw new ConvertError('DECODE_FAILED', 'heif_context_alloc');
  try {
    const err = m.heif_context_read_from_memory(ctx, bytes);
    if (err.code !== m.heif_error_code.heif_error_Ok) throw new ConvertError('DECODE_FAILED', `read: ${String(err.message)}`);
    const handle = m.heif_js_context_get_primary_image_handle(ctx);
    if (!handle || handle.code) throw new ConvertError('DECODE_FAILED', 'no primary image');
    try {
      const hasAlpha = !!m.heif_image_handle_has_alpha_channel(handle);
      const img = await m.heif_js_decode_image2(handle, m.heif_colorspace.heif_colorspace_RGB, m.heif_chroma.heif_chroma_interleaved_RGBA);
      if (!img || img.code || !('channels' in img)) throw new ConvertError('DECODE_FAILED', 'decode');
      try {
        const ch = img.channels.find((c) => c.id === m.heif_channel.heif_channel_interleaved);
        if (!ch) throw new ConvertError('DECODE_FAILED', 'no interleaved channel');
        const { width: w, height: h, stride } = ch;
        const out = new Uint8ClampedArray(w * h * 4);
        if (stride === w * 4) out.set(ch.data.subarray(0, w * h * 4));
        else for (let y = 0; y < h; y++) out.set(ch.data.subarray(y * stride, y * stride + w * 4), y * w * 4);
        return { imageData: new ImageData(out, w, h), hasAlpha };
      } finally {
        m.heif_image_release(img.image);
      }
    } finally {
      m.heif_image_handle_release(handle);
    }
  } finally {
    m.heif_context_free(ctx);
  }
}
