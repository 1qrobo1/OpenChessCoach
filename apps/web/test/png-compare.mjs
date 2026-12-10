// Minimal PNG reader and tolerant pixel comparison for the Summary baseline.
// Supports the 8-bit RGB/RGBA non-interlaced PNGs Chromium screenshots emit,
// so the visual test needs no image dependency.
import { inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function readPng(buffer) {
  if (!buffer.subarray(0, 8).equals(SIGNATURE)) throw new Error('Not a PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  let bitDepth = 0;
  let interlace = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (bitDepth !== 8 || interlace !== 0 || ![2, 6].includes(colorType)) {
    throw new Error(`Unsupported PNG (bit depth ${bitDepth}, color type ${colorType}, interlace ${interlace})`);
  }
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  const pixels = Buffer.alloc(stride * height);
  let cursor = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[cursor];
    cursor += 1;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[cursor + x];
      const left = x >= channels ? pixels[y * stride + x - channels] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[(y - 1) * stride + x - channels] : 0;
      let reconstructed;
      if (filter === 0) reconstructed = value;
      else if (filter === 1) reconstructed = value + left;
      else if (filter === 2) reconstructed = value + up;
      else if (filter === 3) reconstructed = value + Math.floor((left + up) / 2);
      else if (filter === 4) reconstructed = value + paeth(left, up, upLeft);
      else throw new Error(`Unknown PNG filter ${filter}`);
      pixels[y * stride + x] = reconstructed & 0xFF;
    }
    cursor += stride;
  }
  return { width, height, channels, pixels, stride };
}

/**
 * Count pixels whose largest channel difference exceeds `channelTolerance`.
 * Returns the mismatch ratio and the first differing coordinate for evidence.
 */
export function comparePng(actualBuffer, baselineBuffer, { channelTolerance = 10 } = {}) {
  const actual = readPng(actualBuffer);
  const baseline = readPng(baselineBuffer);
  if (actual.width !== baseline.width || actual.height !== baseline.height) {
    return {
      width: actual.width,
      height: actual.height,
      expectedWidth: baseline.width,
      expectedHeight: baseline.height,
      mismatchRatio: 1,
      mismatched: actual.width * actual.height,
      total: actual.width * actual.height,
      firstDifference: null,
      dimensionMismatch: true
    };
  }
  let mismatched = 0;
  let firstDifference = null;
  for (let i = 0; i < actual.width * actual.height; i += 1) {
    const a = i * actual.channels;
    const b = i * baseline.channels;
    const delta = Math.max(
      Math.abs(actual.pixels[a] - baseline.pixels[b]),
      Math.abs(actual.pixels[a + 1] - baseline.pixels[b + 1]),
      Math.abs(actual.pixels[a + 2] - baseline.pixels[b + 2])
    );
    if (delta > channelTolerance) {
      mismatched += 1;
      if (!firstDifference) {
        firstDifference = { x: i % actual.width, y: Math.floor(i / actual.width), delta };
      }
    }
  }
  return {
    width: actual.width,
    height: actual.height,
    expectedWidth: baseline.width,
    expectedHeight: baseline.height,
    mismatchRatio: mismatched / (actual.width * actual.height),
    mismatched,
    total: actual.width * actual.height,
    firstDifference,
    dimensionMismatch: false
  };
}
