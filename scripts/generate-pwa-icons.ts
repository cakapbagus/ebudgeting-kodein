import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function generateBrandPng(size: number, maskable: boolean): Buffer {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const cx = size / 2;
  const cy = size / 2;
  const pad = maskable ? size * 0.2 : size * 0.1;
  const innerSize = size - pad * 2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      // Brand teal #00645C background
      let r = 0x00;
      let g = 0x64;
      let b = 0x5c;
      const a = 0xff;

      // Subtle lighter inner rounded square / diamond badge in #FFFFFF
      const nx = (x - cx) / (innerSize / 2);
      const ny = (y - cy) / (innerSize / 2);
      const dist = Math.abs(nx) + Math.abs(ny);
      if (dist < 0.72 && dist > 0.45) {
        r = 0xf4;
        g = 0xf7;
        b = 0xf8;
      } else if (Math.abs(nx) < 0.18 && Math.abs(ny) < 0.18) {
        r = 0xf5;
        g = 0x9e;
        b = 0x0b; // accent amber
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/icon-192.png', generateBrandPng(192, false));
writeFileSync('public/icons/icon-512.png', generateBrandPng(512, false));
writeFileSync('public/icons/icon-maskable-512.png', generateBrandPng(512, true));
console.log('Generated PWA icons in public/icons/');
