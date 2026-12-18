// バイト列を読むための小さな道具。範囲外を読もうとしたら例外ではなく undefined を返す。

export class ByteReader {
  readonly view: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get length(): number {
    return this.bytes.length;
  }
  has(offset: number, size: number): boolean {
    return Number.isInteger(offset) && offset >= 0 && size >= 0 && offset + size <= this.bytes.length;
  }
  u8(o: number): number | undefined {
    return this.has(o, 1) ? this.bytes[o] : undefined;
  }
  u16(o: number, little = false): number | undefined {
    return this.has(o, 2) ? this.view.getUint16(o, little) : undefined;
  }
  u24le(o: number): number | undefined {
    return this.has(o, 3) ? this.bytes[o] | (this.bytes[o + 1] << 8) | (this.bytes[o + 2] << 16) : undefined;
  }
  u32(o: number, little = false): number | undefined {
    return this.has(o, 4) ? this.view.getUint32(o, little) : undefined;
  }
  /** 64bit の符号なし整数。Number で安全に表せない値は undefined */
  u64(o: number): number | undefined {
    if (!this.has(o, 8)) return undefined;
    const v = this.view.getBigUint64(o);
    return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : undefined;
  }
  /** size バイトの符号なし整数（0・1・2・4・8 バイト） */
  uint(o: number, size: number): number | undefined {
    switch (size) {
      case 0:
        return 0;
      case 1:
        return this.u8(o);
      case 2:
        return this.u16(o);
      case 4:
        return this.u32(o);
      case 8:
        return this.u64(o);
      default:
        return undefined;
    }
  }
  ascii(o: number, size: number): string | undefined {
    if (!this.has(o, size)) return undefined;
    let s = '';
    for (let i = 0; i < size; i++) s += String.fromCharCode(this.bytes[o + i]);
    return s;
  }
  slice(o: number, size: number): Uint8Array | undefined {
    return this.has(o, size) ? this.bytes.subarray(o, o + size) : undefined;
  }
}

export function asciiBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

export function startsWith(bytes: Uint8Array, prefix: Uint8Array, offset = 0): boolean {
  if (offset + prefix.length > bytes.length) return false;
  for (let i = 0; i < prefix.length; i++) if (bytes[offset + i] !== prefix[i]) return false;
  return true;
}

export function concat(parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** "Exif\0\0" */
export const EXIF_HEADER = asciiBytes('Exif\0\0');

/** 先頭に "Exif\0\0" が付いていれば取り除く */
export function stripExifHeader(b: Uint8Array): Uint8Array {
  return startsWith(b, EXIF_HEADER) ? b.subarray(6) : b;
}
