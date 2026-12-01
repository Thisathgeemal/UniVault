/**
 * A photograph for a credential (Decision 020): any JPEG or PNG becomes a small JPEG data URI that fits the schema's
 * maxLength, in the browser. Drawing it on a canvas and encoding it again leaves EXIF, GPS position, comments and
 * embedded thumbnails behind, and what the encoder itself adds is taken out. The file itself is never sent or kept.
 *
 * Nothing here decides what a valid portrait is: the limit comes from the schema, and the stored value goes through
 * the shared validator like every other claim.
 */
import { JPEG_DATA_URI_PREFIX } from '@univault/claims-validation';

/** What the file picker offers. */
export const PORTRAIT_ACCEPT = 'image/jpeg,image/png';
/** Longest side of the stored photo, in pixels; smaller ones are tried when even the lowest quality is too large. */
export const PORTRAIT_SIDES = [480, 400, 320, 240] as const;
export const PORTRAIT_QUALITIES = [0.9, 0.8, 0.7, 0.6, 0.5, 0.4] as const;
/** A photo from a phone is below this; a larger file is not read into memory. */
export const MAX_SOURCE_BYTES = 20 * 1024 * 1024;

export type PortraitProblem =
  /** Not a JPEG or PNG file (whatever its name says). */
  | 'type'
  /** The file is too large to read. */
  | 'source'
  /** A JPEG or PNG that cannot be decoded or drawn. */
  | 'unreadable'
  /** Still over the limit at the smallest size. */
  | 'tooLarge';

export class PortraitError extends Error {
  constructor(readonly problem: PortraitProblem) {
    super(problem);
    this.name = 'PortraitError';
  }
}

const startsWith = (bytes: Uint8Array, signature: readonly number[]) =>
  signature.every((byte, i) => bytes[i] === byte);
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** By content: a file name or the browser's type can be wrong. */
export function isJpegOrPng(bytes: Uint8Array): boolean {
  return startsWith(bytes, JPEG_SIGNATURE) || startsWith(bytes, PNG_SIGNATURE);
}

/**
 * A JPEG without every segment that can hold something about the photo: APP1 (EXIF with position and time, XMP), APP2 to
 * APP15 (colour profiles, IPTC, …) and comments. APP0 (JFIF) and the image itself stay. A canvas writes no EXIF, but
 * browsers differ (Chromium adds a colour profile), so it is taken out here, whatever the encoder did. null: not a JPEG
 * that can be read up to its image.
 */
export function withoutJpegMetadata(bytes: Uint8Array): Uint8Array | null {
  if (!startsWith(bytes, JPEG_SIGNATURE)) return null;
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let at = 2;
  while (at + 3 < bytes.length) {
    const marker = bytes[at + 1]!;
    if (bytes[at] !== 0xff) return null;
    if (marker === 0xda) {
      kept.push(bytes.subarray(at)); // the image from here to the end
      const result = new Uint8Array(kept.reduce((sum, part) => sum + part.length, 0));
      let next = 0;
      for (const part of kept) {
        result.set(part, next);
        next += part.length;
      }
      return result;
    }
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
    if (length < 2) return null;
    const metadata = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!metadata) kept.push(bytes.subarray(at, at + 2 + length));
    at += 2 + length;
  }
  return null;
}

export function dataUriBytes(dataUri: string): Uint8Array {
  const binary = atob(dataUri.slice(dataUri.indexOf(',') + 1));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function jpegDataUri(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return JPEG_DATA_URI_PREFIX + btoa(binary);
}

/** Scaled down so that the longer side is at most `side`; never up. */
export function fitWithin(width: number, height: number, side: number) {
  const scale = Math.min(1, side / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** The first size and quality (largest first) whose data URI has at most `maxLength` characters. */
export function encodeWithin(
  source: { width: number; height: number },
  maxLength: number,
  encode: (size: { width: number; height: number }, quality: number) => string,
): string {
  for (const side of PORTRAIT_SIDES) {
    const size = fitWithin(source.width, source.height, side);
    for (const quality of PORTRAIT_QUALITIES) {
      const dataUri = encode(size, quality);
      // a browser that cannot encode JPEG answers with another type
      if (!dataUri.startsWith(JPEG_DATA_URI_PREFIX)) throw new PortraitError('unreadable');
      const jpeg = withoutJpegMetadata(dataUriBytes(dataUri));
      if (!jpeg) throw new PortraitError('unreadable');
      const photo = jpegDataUri(jpeg);
      if (photo.length <= maxLength) return photo;
    }
  }
  throw new PortraitError('tooLarge');
}

/** A JPEG data URI of at most `maxLength` characters, without metadata. Rejects with PortraitError. */
export async function portraitFromFile(file: File, maxLength: number): Promise<string> {
  if (file.size > MAX_SOURCE_BYTES) throw new PortraitError('source');
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (!isJpegOrPng(head)) throw new PortraitError('type');

  let bitmap: ImageBitmap;
  try {
    // turned as the camera meant it: the EXIF orientation is lost with the rest
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new PortraitError('unreadable');
  }
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new PortraitError('unreadable');
    return encodeWithin(bitmap, maxLength, (size, quality) => {
      canvas.width = size.width;
      canvas.height = size.height;
      context.fillStyle = 'white'; // JPEG has no transparency
      context.fillRect(0, 0, size.width, size.height);
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      return canvas.toDataURL('image/jpeg', quality);
    });
  } finally {
    bitmap.close();
  }
}

/** Whole kilobytes of image data, rounded up. */
export const portraitKilobytes = (dataUri: string): number =>
  Math.ceil(dataUriBytes(dataUri).length / 1024);
