// M-08 — Test helpers for visual regression tests.
//
// Shared utilities for creating synthetic PNG files used by M-08 unit tests.

import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput) >>> 0, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Write a solid-color PNG (RGBA, no filtering, no interlace). */
export function writeSolidPng(file: string, width: number, height: number, r: number, g: number, b: number, a = 255): void {
  const bytesPerPixel = 4;
  const stride = width * bytesPerPixel;
  // Each scanline: 1 filter byte + stride data bytes.
  const filtered = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    filtered[y * (stride + 1)] = 0; // filter byte = None
    for (let x = 0; x < width; x++) {
      const base = x * bytesPerPixel; // offset within scanline (not including y offset)
      filtered[y * (stride + 1) + 1 + base] = r;
      filtered[y * (stride + 1) + 1 + base + 1] = g;
      filtered[y * (stride + 1) + 1 + base + 2] = b;
      filtered[y * (stride + 1) + 1 + base + 3] = a;
    }
  }
  const compressed = deflateSync(filtered, { level: 6 });

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // color type RGBA
  ihdr[10] = 0;  // compression
  ihdr[11] = 0;  // filter
  ihdr[12] = 0;  // interlace

  const chunks = [
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ];
  const fileBuf = Buffer.concat([PNG_SIGNATURE, ...chunks]);
  writeFileSync(file, fileBuf);
}
