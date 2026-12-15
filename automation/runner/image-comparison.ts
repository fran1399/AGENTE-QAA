// M-08 — Visual regression engine.
//
// Pure Node.js implementation: reads PNG files, compares pixel data, generates
// diff images and quantitative metrics. No external image library is used; only
// `node:fs`, `node:path` and `node:zlib` (built-in) are required.
//
// Supported PNG color types:
//   - 2: RGB  (8-bit per channel)
//   - 6: RGBA (8-bit per channel)
// Other color types are reported as unsupported: the report states the
// limitation instead of inventing a comparison result.
//
// Design principles:
//   - Never modifies original screenshots or baseline images.
//   - Never auto-approves or auto-updates baselines.
//   - A missing baseline is "reference pending", not a PASS.
//   - Comparison is always against the baseline for the same Test Case,
//     browser, viewport and device scale factor — never across browsers.
//   - Metrics are quantitative; a visual difference does not confirm a Bug
//     (Failure Classification and Bug Analyst own that decision).

import { inflateSync, deflateSync } from 'node:zlib';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';

// --------------------------------------------------------------------------- //
// PNG parsing (minimal, dependency-free)
// --------------------------------------------------------------------------- //

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface PngChunk {
  type: string;
  data: Buffer;
}

interface PngHeader {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  compression: number;
  filter: number;
  interlace: number;
}

interface RawImage {
  width: number;
  height: number;
  // RGBA bytes, length = width * height * 4
  data: Buffer;
}

/** Read all PNG chunks from a Buffer. */
function readPngChunks(buf: Buffer): { header: PngHeader | null; chunks: PngChunk[] } {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { header: null, chunks: [] };
  }

  const chunks: PngChunk[] = [];
  let offset = 8;
  let header: PngHeader | null = null;

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    // CRC at offset + 8 + length (4 bytes) — ignored for parsing purposes.
    chunks.push({ type, data });

    if (type === 'IHDR' && length >= 13) {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12],
      };
    }

    offset += 12 + length;
    if (type === 'IEND') break;
  }

  return { header, chunks };
}

/** Concatenate all IDAT chunk data. */
function concatIdat(chunks: PngChunk[]): Buffer {
  const idats = chunks.filter((c) => c.type === 'IDAT').map((c) => c.data);
  return Buffer.concat(idats);
}

/** Unfilter scanlines (PNG filtering: None/Sub/Up/Average/Paeth). */
function unfilterScanlines(
  compressed: Buffer,
  width: number,
  height: number,
  bytesPerPixel: number,
): Buffer {
  const inflated = zlibInflate(compressed);
  const stride = width * bytesPerPixel;
  const out = Buffer.alloc(stride * height);

  let inOffset = 0;
  for (let y = 0; y < height; y++) {
    const filterType = inflated[inOffset];
    inOffset += 1;
    const lineStart = y * stride;
    const prevLineStart = y === 0 ? -stride : (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const raw = inOffset < inflated.length ? inflated[inOffset] : 0;
      inOffset += 1;
      const left = x >= bytesPerPixel ? out[lineStart + x - bytesPerPixel] : 0;
      const up =
        prevLineStart >= 0 ? out[prevLineStart + x] : 0;
      const upLeft =
        prevLineStart >= 0 && x >= bytesPerPixel
          ? out[prevLineStart + x - bytesPerPixel]
          : 0;

      let value = raw;
      switch (filterType) {
        case 0: // None
          value = raw;
          break;
        case 1: // Sub
          value = (raw + left) & 0xff;
          break;
        case 2: // Up
          value = (raw + up) & 0xff;
          break;
        case 3: // Average
          value = (raw + Math.floor((left + up) / 2)) & 0xff;
          break;
        case 4: // Paeth
          value = (raw + paethPredictor(left, up, upLeft)) & 0xff;
          break;
        default:
          value = raw;
      }
      out[lineStart + x] = value;
    }
  }

  return out;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function zlibInflate(buf: Buffer): Buffer {
  return inflateSync(buf);
}

/** Read a PNG file into a RawImage (RGBA). Supports color types 2 (RGB) and 6 (RGBA). */
export function readPng(file: string): RawImage | null {
  try {
    const buf = readFileSync(file);
    const { header, chunks } = readPngChunks(buf);
    if (!header) return null;

    // Only support uncompressed interlace (0), 8-bit depth, color types 2/6.
    if (header.interlace !== 0) return null;
    if (header.bitDepth !== 8) return null;

    let bytesPerPixel: number;
    switch (header.colorType) {
      case 2: bytesPerPixel = 3; break;  // RGB
      case 6: bytesPerPixel = 4; break;  // RGBA
      default: return null;             // unsupported color type
    }

    const idat = concatIdat(chunks);
    const unfiltered = unfilterScanlines(idat, header.width, header.height, bytesPerPixel);

    // Convert to RGBA (RGB -> pad alpha=255).
    const data = Buffer.alloc(header.width * header.height * 4);
    for (let i = 0; i < unfiltered.length; i += bytesPerPixel) {
      const outIdx = (i / bytesPerPixel) * 4;
      data[outIdx] = unfiltered[i];     // R
      data[outIdx + 1] = unfiltered[i + 1]; // G
      data[outIdx + 2] = unfiltered[i + 2]; // B
      data[outIdx + 3] = bytesPerPixel === 4 ? unfiltered[i + 3] : 255; // A
    }

    return { width: header.width, height: header.height, data };
  } catch {
    return null;
  }
}

// --------------------------------------------------------------------------- //
// Image comparison
// --------------------------------------------------------------------------- //

export interface PixelDiff {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface ComparisonMetrics {
  totalPixels: number;
  differentPixels: number;
  diffPercentage: number;
  maxChannelDiff: number;
  meanChannelDiff: number;
  diffBounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
}

export interface VisualComparisonResult {
  baselinePath: string;
  currentPath: string;
  diffPath: string | null;
  status: 'MATCH' | 'DIFF' | 'NO_BASELINE' | 'INVALID_IMAGE' | 'DIMENSION_MISMATCH';
  metrics: ComparisonMetrics | null;
  threshold: number;
  baseline: {
    test_case_id: string;
    browser: string;
    viewport: { width: number; height: number };
    device_scale_factor: number;
    approved: boolean;
    approved_at?: string;
    approved_by?: string;
  } | null;
  current: {
    test_case_id: string;
    browser: string;
    viewport: { width: number; height: number };
    device_scale_factor: number;
  };
  error?: string;
}

interface CompareOptions {
  threshold: number; // 0..100, percentage of different pixels allowed
  generateDiff: boolean;
}

/** Absolute difference between two color channels. */
function channelDiff(a: number, b: number): number {
  return Math.abs(a - b);
}

/** Per-pixel difference using Euclidean distance in RGB + alpha diff. */
function pixelIsDifferent(
  a: Buffer, b: Buffer, offset: number, channelTolerance: number,
): boolean {
  const dr = channelDiff(a[offset], b[offset]);
  const dg = channelDiff(a[offset + 1], b[offset + 1]);
  const db = channelDiff(a[offset + 2], b[offset + 2]);
  const da = channelDiff(a[offset + 3], b[offset + 3]);
  // A pixel is "different" if any channel exceeds the tolerance.
  return dr > channelTolerance || dg > channelTolerance || db > channelTolerance || da > 0;
}

/** Generate a diff image: red where pixels differ, grayscale original where they match. */
function generateDiffImage(
  a: RawImage, b: RawImage, diffOffsets: number[],
  outputFile: string,
): void {
  const width = a.width;
  const height = a.height;
  const diff = Buffer.alloc(width * height * 4, 0);

  const diffSet = new Set(diffOffsets);

  for (let i = 0; i < width * height * 4; i += 4) {
    const idx = i / 4;
    if (diffSet.has(idx)) {
      // Highlight difference in bright red.
      diff[i] = 255;     // R
      diff[i + 1] = 0;   // G
      diff[i + 2] = 0;   // B
      diff[i + 3] = 255; // A
    } else {
      // Show the current image (b) grayscale-ish where they match.
      diff[i] = b.data[i];
      diff[i + 1] = b.data[i + 1];
      diff[i + 2] = b.data[i + 2];
      diff[i + 3] = b.data[i + 3];
    }
  }

  writePng(diff, width, height, outputFile);
}

/** Write a minimal valid PNG (RGBA, no filtering, no interlace). */
function writePng(rgba: Buffer, width: number, height: number, outputFile: string): void {
  const bytesPerPixel = 4;
  const stride = width * bytesPerPixel;
  // Each scanline: 1 filter byte + stride data bytes.
  const filtered = Buffer.alloc(height * (stride + 1));

  for (let y = 0; y < height; y++) {
    filtered[y * (stride + 1)] = 0; // filter byte = None
    rgba.copy(filtered, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  // Compress with zlib (deflate).
  const compressed = zlibDeflateSync(filtered);

  // Build chunks.
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // color type RGBA
  ihdr[10] = 0;  // compression
  ihdr[11] = 0;  // filter
  ihdr[12] = 0;  // interlace

  const chunks: Buffer[] = [];
  chunks.push(makeChunk('IHDR', ihdr));
  chunks.push(makeChunk('IDAT', compressed));
  chunks.push(makeChunk('IEND', Buffer.alloc(0)));

  const file = Buffer.concat([
    PNG_SIGNATURE,
    ...chunks,
  ]);

  mkdirSync(dirname(outputFile), { recursive: true });
  writeFileSync(outputFile, file);
}

function makeChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput) >>> 0, 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

// CRC32 (IEEE, same as PNG/zlib).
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

function zlibDeflateSync(buf: Buffer): Buffer {
  return deflateSync(buf, { level: 6 });
}

// --------------------------------------------------------------------------- //
// Public API
// --------------------------------------------------------------------------- //

/**
 * Compare a current screenshot against a baseline image.
 *
 * Returns a VisualComparisonResult with:
 *   - status: MATCH / DIFF / NO_BASELINE / INVALID_IMAGE / DIMENSION_MISMATCH
 *   - metrics: pixel diff statistics (null when no comparison possible)
 *   - diffPath: path to generated diff image (null when not applicable)
 *   - baseline/current metadata for traceability
 *
 * The threshold is a percentage (0..100) of different pixels allowed.
 * If diffPercentage <= threshold -> MATCH; otherwise -> DIFF.
 */
export async function compareAgainstBaseline(
  baselinePath: string,
  currentPath: string,
  diffOutputPath: string,
  options: {
    test_case_id: string;
    browser: string;
    viewport: { width: number; height: number };
    device_scale_factor: number;
    threshold: number;
    generateDiff: boolean;
    baselineMeta?: {
      approved: boolean;
      approved_at?: string;
      approved_by?: string;
    };
  },
): Promise<VisualComparisonResult> {
  const {
    test_case_id,
    browser,
    viewport,
    device_scale_factor,
    threshold,
    generateDiff,
    baselineMeta,
  } = options;

  const result: VisualComparisonResult = {
    baselinePath,
    currentPath,
    diffPath: null,
    status: 'INVALID_IMAGE',
    metrics: null,
    threshold,
    baseline: null,
    current: {
      test_case_id,
      browser,
      viewport,
      device_scale_factor,
    },
  };

  // Check baseline exists.
  if (!existsSync(baselinePath)) {
    result.status = 'NO_BASELINE';
    return result;
  }

  // Read both images.
  const baseline = readPng(baselinePath);
  const current = readPng(currentPath);

  if (!baseline || !current) {
    result.error = !baseline ? 'No se pudo leer la imagen de referencia (baseline).' : 'No se pudo leer la captura actual.';
    result.status = 'INVALID_IMAGE';
    return result;
  }

  // Dimension check.
  if (baseline.width !== current.width || baseline.height !== current.height) {
    result.status = 'DIMENSION_MISMATCH';
    result.metrics = {
      totalPixels: 0,
      differentPixels: 0,
      diffPercentage: 0,
      maxChannelDiff: 0,
      meanChannelDiff: 0,
      diffBounds: null,
    };
    result.baseline = {
      test_case_id,
      browser,
      viewport,
      device_scale_factor,
      approved: baselineMeta?.approved ?? false,
      approved_at: baselineMeta?.approved_at,
      approved_by: baselineMeta?.approved_by,
    };
    return result;
  }

  // Pixel-by-pixel comparison.
  // channelTolerance maps the threshold percentage (0-100) to a 0-255 per-channel
  // tolerance: threshold=0 means exact match, threshold=100 means any difference OK.
  const channelTolerance = Math.round(threshold * 2.55);
  const diffOffsets: number[] = [];
  let maxChannelDiff = 0;
  let channelDiffSum = 0;
  let channelDiffCount = 0;

  const totalPixels = baseline.width * baseline.height;

  for (let i = 0; i < totalPixels * 4; i += 4) {
    const idx = i / 4;
    if (pixelIsDifferent(baseline.data, current.data, i, channelTolerance)) {
      diffOffsets.push(idx);
      // Track max channel diff among differing pixels.
      for (let ch = 0; ch < 4; ch++) {
        const d = Math.abs(baseline.data[i + ch] - current.data[i + ch]);
        if (d > maxChannelDiff) maxChannelDiff = d;
        channelDiffSum += d;
        channelDiffCount += 1;
      }
    }
  }

  const differentPixels = diffOffsets.length;
  const diffPercentage = totalPixels > 0 ? (differentPixels / totalPixels) * 100 : 0;
  const meanChannelDiff = channelDiffCount > 0 ? channelDiffSum / channelDiffCount : 0;

  // Compute bounds of differing region.
  let diffBounds: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
  if (diffOffsets.length > 0) {
    let minX = baseline.width, minY = baseline.height, maxX = 0, maxY = 0;
    for (const idx of diffOffsets) {
      const x = idx % baseline.width;
      const y = Math.floor(idx / baseline.width);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    diffBounds = { minX, minY, maxX, maxY };
  }

  const metrics: ComparisonMetrics = {
    totalPixels,
    differentPixels,
    diffPercentage,
    maxChannelDiff,
    meanChannelDiff,
    diffBounds,
  };

  result.metrics = metrics;
  result.baseline = {
    test_case_id,
    browser,
    viewport,
    device_scale_factor,
    approved: baselineMeta?.approved ?? false,
    approved_at: baselineMeta?.approved_at,
    approved_by: baselineMeta?.approved_by,
  };

  // Determine status.
  if (diffPercentage <= threshold) {
    result.status = 'MATCH';
  } else {
    result.status = 'DIFF';
    if (generateDiff) {
      generateDiffImage(baseline, current, diffOffsets, diffOutputPath);
      result.diffPath = diffOutputPath;
    }
  }

  return result;
}
