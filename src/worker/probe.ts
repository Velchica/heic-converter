// ブラウザの振る舞いを試験画像で調べる（設計書 4.5・4.6）。
// 試験画像: 16×8、EXIF の Orientation = 6、Display P3 のプロファイル付き、画素値 (200,100,50)
// - デコード結果が 8×16 なら、その形式の Orientation をブラウザが適用している
// - 画素値がそのままなら、色を変換していない（パススルーできる）

export type BitmapFormat = 'jpeg' | 'png' | 'webp';

export interface BrowserCaps {
  /** ブラウザが EXIF の Orientation を適用する */
  appliesOrientation: Record<BitmapFormat, boolean>;
  /** colorSpaceConversion: 'none' で画素値がそのまま */
  passthrough: Record<BitmapFormat, boolean>;
}

/** デコードのオプション（変換と試験で同じものを使う） */
export const DECODE_OPTIONS: ImageBitmapOptions = {
  imageOrientation: 'from-image',
  colorSpaceConversion: 'none',
  premultiplyAlpha: 'none',
};

const MIME: Record<BitmapFormat, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

// spike/fixtures/probe.sh で作成（ImageMagick・cwebp・ExifTool）
const PROBES: Record<BitmapFormat, string> = {
  jpeg:
    '/9j/4AAQSkZJRgABAQAAAAAAAAD/4QBiRXhpZgAATU0AKgAAAAgABQESAAMAAAABAAYAAAEaAAUAAAABAAAASgEbAAUAAAABAAAAUgEoAAMAAAABAAEAAAITAAMAAAABAAEAAAAAAAAAAAAAAAAAAQAAAAAAAAAB/+IB8ElDQ19QUk9GSUxFAAEBAAAB4GxjbXMEIAAAbW50clJHQiBYWVogB+IAAwAUAAkADgAdYWNzcE1TRlQAAAAAc2F3c2N0cmwAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1oYW5kguKocouKP/clPrmS7iTWrgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKZGVzYwAAAPwAAAAkY3BydAAAASAAAAAid3RwdAAAAUQAAAAUY2hhZAAAAVgAAAAsclhZWgAAAYQAAAAUZ1hZWgAAAZgAAAAUYlhZWgAAAawAAAAUclRSQwAAAcAAAAAgZ1RSQwAAAcAAAAAgYlRSQwAAAcAAAAAgbWx1YwAAAAAAAAABAAAADGVuVVMAAAAIAAAAHABzAFAAMwBDbWx1YwAAAAAAAAABAAAADGVuVVMAAAAGAAAAHABDAEMAMAAAWFlaIAAAAAAAAPbWAAEAAAAA0y1zZjMyAAAAAAABDEIAAAXe///zJQAAB5MAAP2Q///7of///k4AAAOaAADAFFhZWiAAAAAAAACD3wAAPb8AAAAAWFlaIAAAAAAAAEq/AACxNwAACrVYWVogAAAAAAAAKDgAABEKAADIeHBhcmEAAAAAAAMAAAACZmkAAPKnAAANWQAAE9AAAApb/9sAQwABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB/9sAQwEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB/8AAEQgACAAQAwERAAIRAQMRAf/EABUAAQEAAAAAAAAAAAAAAAAAAAAG/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/EABUBAQEAAAAAAAAAAAAAAAAAAAAJ/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8An0r1sAH/2Q==',
  png:
    'iVBORw0KGgoAAAANSUhEUgAAABAAAAAIAQMAAADKuO3UAAABP2lDQ1BpY20AAHicY2BgfJCTnFvMosDAkJtXUhTk7qQQERmlwP6IgZlBhIGTgY9BNjG5uMA32C2EAQiKE8uLk0uKchhQwLdrDIwg+rJuRmJeStOjFUXdXfbfVe12Tnqncm0dA37AlZJanAyk/wCxSnJBUQkDAyPQNQxK5SUFILYLkC2SnJGYAmRHANk6RUAHAtktIPF0CHsGiJ0EYa8BsYtCgpyB7ANAtkI6EjsJiZ2bU5oMdQPI9TypeaHBQJoDiGUYihkCGIwZnHGoYQOrcQZCAwYGUHihh0NxmrERRBePEwMD673//z+rMjCwT2Zg+Dvh///fC////+fHwMA8i4HhgAhCf/N9Bgbb/SAWQswLyN9oDgymrQgxDQsGBkEuBoYTFQWJRYlgIWYgZkrLZGD4tJyBgTeSgUH4AlBPNAB5X15BfQcAhwAAAANQTFRFyGQy8YAFAQAAAFplWElmTU0AKgAAAAgABQESAAMAAAABAAYAAAEaAAUAAAABAAAASgEbAAUAAAABAAAAUgEoAAMAAAABAAIAAAITAAMAAAABAAEAAAAAAAAAAABIAAAAAQAAAEgAAAABdGzlbwAAAAtJREFUCNdjYMAOAAAYAAFNB2pIAAAAAElFTkSuQmCC',
  webp:
    'UklGRoICAABXRUJQVlA4WAoAAAAoAAAADwAABwAASUNDUOABAAAAAAHgbGNtcwQgAABtbnRyUkdCIFhZWiAH4gADABQACQAOAB1hY3NwTVNGVAAAAABzYXdzY3RybAAAAAAAAAAAAAAAAAAA9tYAAQAAAADTLWhhbmSC4qhyi4o/9yU+uZLuJNauAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAApkZXNjAAAA/AAAACRjcHJ0AAABIAAAACJ3dHB0AAABRAAAABRjaGFkAAABWAAAACxyWFlaAAABhAAAABRnWFlaAAABmAAAABRiWFlaAAABrAAAABRyVFJDAAABwAAAACBnVFJDAAABwAAAACBiVFJDAAABwAAAACBtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUAAzAENtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAYAAAAcAEMAQwAwAABYWVogAAAAAAAA9tYAAQAAAADTLXNmMzIAAAAAAAEMQgAABd7///MlAAAHkwAA/ZD///uh///+TgAAA5oAAMAUWFlaIAAAAAAAAIPfAAA9vwAAAABYWVogAAAAAAAASr8AALE3AAAKtVhZWiAAAAAAAAAoOAAAEQoAAMh4cGFyYQAAAAAAAwAAAAJmaQAA8qcAAA1ZAAAT0AAACltWUDhMEQAAAC8PwAEAB1CyIlem/4GI6H8AAEVYSUZiAAAATU0AKgAAABBFeGlmTWV0YQAFARIAAwAAAAEABgAAARoABQAAAAEAAABSARsABQAAAAEAAABaASgAAwAAAAEAAgAAAhMAAwAAAAEAAQAAAAAAAAAAAEgAAAABAAAASAAAAAE=',
};

/** 試験できなかったときの想定（Chromium・Firefox の振る舞い） */
const FALLBACK = {
  appliesOrientation: { jpeg: true, png: true, webp: false },
  passthrough: { jpeg: true, png: true, webp: true },
};

async function probeOne(fmt: BitmapFormat): Promise<{ orient: boolean; pass: boolean }> {
  const bytes = Uint8Array.from(atob(PROBES[fmt]), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bytes], { type: MIME[fmt] }), DECODE_OPTIONS);
  try {
    const orient = bmp.width === 8 && bmp.height === 16;
    const c = new OffscreenCanvas(1, 1);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, -Math.floor(bmp.width / 2), -Math.floor(bmp.height / 2));
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    const pass = Math.abs(r - 200) <= 3 && Math.abs(g - 100) <= 3 && Math.abs(b - 50) <= 3;
    return { orient, pass };
  } finally {
    bmp.close();
  }
}

let caps: Promise<BrowserCaps> | null = null;

/** Worker ごとに最初の 1 回だけ調べる */
export function getBrowserCaps(): Promise<BrowserCaps> {
  caps ??= (async () => {
    const out: BrowserCaps = {
      appliesOrientation: { ...FALLBACK.appliesOrientation },
      passthrough: { ...FALLBACK.passthrough },
    };
    for (const fmt of ['jpeg', 'png', 'webp'] as const) {
      try {
        const r = await probeOne(fmt);
        out.appliesOrientation[fmt] = r.orient;
        out.passthrough[fmt] = r.pass;
      } catch (e) {
        console.warn(`probe failed: ${fmt}`, e);
      }
    }
    return out;
  })();
  return caps;
}
