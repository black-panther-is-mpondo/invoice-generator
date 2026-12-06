import { z } from 'zod';
import type { LedgerDatabase } from './database';
import type { Row } from './schema';
import { failure } from './database';
import { sha256 } from './core';

export async function binaryOf(db: LedgerDatabase, document: Row<'documents'>) {
  if (document.artifact !== 'original')
    failure('invalid_state', 'original unavailable');
  const raw = await db.rows('document_blobs').get(document.id);
  if (!raw) failure('corrupt_record', 'missing original bytes');
  const { blob } = db.owned('document_blobs', raw, document.businessId);
  if (blob.type !== document.mime || blob.size !== document.byteLength)
    failure('corrupt_record', 'binary metadata');
  return blob;
}

export async function verifyOriginal<
  T extends { metadata: Row<'documents'>; blob: Blob },
>(result: T) {
  if (
    (await sha256(await result.blob.arrayBuffer())) !== result.metadata.sha256
  ) {
    failure('corrupt_record', 'original digest');
  }
  return result;
}

export const pdfLimit = 32 * 1024 * 1024;
const logoLimit = 4 * 1024 * 1024;
const rasterTypes = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const logoMime = z.enum(rasterTypes);
type LogoMime = z.infer<typeof logoMime>;

function png(data: DataView): [number, number] | undefined {
  if (
    data.byteLength < 33 ||
    data.getUint32(0) !== 0x89504e47 ||
    data.getUint32(4) !== 0x0d0a1a0a ||
    data.getUint32(8) !== 13 ||
    data.getUint32(12) !== 0x49484452
  )
    return;
  return [data.getUint32(16), data.getUint32(20)];
}

function jpeg(data: DataView): [number, number] | undefined {
  if (
    data.byteLength < 12 ||
    data.getUint16(0) !== 0xffd8 ||
    data.getUint16(data.byteLength - 2) !== 0xffd9
  )
    return;
  let offset = 2;
  while (offset + 4 <= data.byteLength) {
    if (data.getUint8(offset++) !== 0xff) return;
    while (offset < data.byteLength && data.getUint8(offset) === 0xff) offset++;
    if (offset + 3 > data.byteLength) return;
    const marker = data.getUint8(offset++);
    if (marker === 0xda || marker === 0xd9) return;
    const length = data.getUint16(offset);
    if (length < 2 || offset + length > data.byteLength) return;
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    ) {
      if (length < 8) return;
      return [data.getUint16(offset + 5), data.getUint16(offset + 3)];
    }
    offset += length;
  }
}

function webp(data: DataView): [number, number] | undefined {
  if (
    data.byteLength < 30 ||
    data.getUint32(0) !== 0x52494646 ||
    data.getUint32(8) !== 0x57454250 ||
    data.getUint32(4, true) + 8 !== data.byteLength
  )
    return;
  const tag = data.getUint32(12);
  const chunkLength = data.getUint32(16, true);
  if (20 + chunkLength > data.byteLength) return;
  if (tag === 0x56503858 && chunkLength === 10) {
    const triple = (offset: number) =>
      data.getUint16(offset, true) + data.getUint8(offset + 2) * 65536;
    return [1 + triple(24), 1 + triple(27)];
  }
  if (tag === 0x5650384c && chunkLength >= 5 && data.getUint8(20) === 0x2f) {
    const packed = data.getUint32(21, true);
    return [1 + (packed & 0x3fff), 1 + ((packed >>> 14) & 0x3fff)];
  }
  if (
    tag === 0x56503820 &&
    chunkLength >= 10 &&
    data.getUint8(23) === 0x9d &&
    data.getUint16(24) === 0x012a
  ) {
    return [
      data.getUint16(26, true) & 0x3fff,
      data.getUint16(28, true) & 0x3fff,
    ];
  }
}
const raster = { 'image/png': png, 'image/jpeg': jpeg, 'image/webp': webp };

async function readBlob(blob: Blob, limit: number) {
  if (blob.size < 1 || blob.size > limit)
    failure('validation', 'binary length');
  let bytes: ArrayBuffer;
  try {
    bytes = await Blob.prototype.arrayBuffer.call(blob);
  } catch {
    failure('validation', 'unreadable binary');
  }
  if (bytes.byteLength !== blob.size || bytes.byteLength > limit)
    failure('validation', 'binary length');
  return bytes;
}

export async function prepareLogo(blob: Blob) {
  const type = logoMime.safeParse(blob.type);
  if (!type.success) failure('validation', 'logo MIME');
  const bytes = await readBlob(blob, logoLimit);
  const size = raster[type.data](new DataView(bytes));
  if (
    !size ||
    size.some((value) => value < 1 || value > 4096) ||
    size[0] * size[1] > 8_000_000
  ) {
    failure('validation', 'logo dimensions or signature');
  }
  const mime: LogoMime = type.data;
  const original = new Blob([bytes], { type: mime });
  if (typeof window !== 'undefined') await decodeRaster(original);
  return {
    mime,
    blob: original,
    byteLength: bytes.byteLength,
    sha256: await sha256(bytes),
  };
}

async function decodeRaster(blob: Blob) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (
      image.naturalWidth < 1 ||
      image.naturalWidth > 4096 ||
      image.naturalHeight < 1 ||
      image.naturalHeight > 4096 ||
      image.naturalWidth * image.naturalHeight > 8_000_000
    )
      failure('validation', 'decoded logo dimensions');
  } catch {
    failure('validation', 'unreadable logo image');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function preparePdf(blob: Blob, claimed?: string) {
  const mime = 'application/pdf' as const;
  if (blob.type !== mime) failure('validation', 'PDF MIME');
  const bytes = await readBlob(blob, pdfLimit);
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-')
    failure('validation', 'PDF signature');
  const digest = await sha256(bytes);
  if (claimed !== undefined && claimed !== digest)
    failure('validation', 'PDF digest');
  return {
    mime,
    blob: new Blob([bytes], { type: mime }),
    byteLength: bytes.byteLength,
    sha256: digest,
  };
}
