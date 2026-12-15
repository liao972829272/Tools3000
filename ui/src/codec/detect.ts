export const TOOLS = ['base64', 'date', 'uuid', 'hash', 'url', 'radix', 'unicode', 'json', 'qr'] as const;
export type Tool = typeof TOOLS[number];

export const TIME_INPUT = /^(?:-?(?:\d{10}|\d{13})|\d{4}[-/]\d\d[-/]\d\d(?:[ T]\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:?\d\d)?)?)$/i;
export const UNICODE_INPUT = /\\u(?:\{[\da-f]{1,6}\}|[\da-f]{4})|\\x[\da-f]{2}|U\+[\da-f]{1,6}|&#(?:x[\da-f]+|\d+);|&(?:lt|gt|amp|quot|apos|nbsp);/i;
export const RADIX_INPUT = /^[+-]?0(?:x[\da-f]+|b[01]+|o[0-7]+)$/i;
export const URL_INPUT = /%[a-f\d]{2}/i;
export const UUID_INPUT = /^(?:[\da-f]{32}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|\{[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\})$/i;
export function mime(bytes: Uint8Array) {
  const starts = (...values: number[]) => values.every((v, i) => bytes[i] === v);
  const header = String.fromCharCode(...bytes.subarray(0, 12));
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return 'image/png';
  if (starts(255, 216, 255)) return 'image/jpeg';
  if (/^GIF8[79]a/.test(header)) return 'image/gif';
  if (header.startsWith('RIFF') && header.endsWith('WEBP')) return 'image/webp';
  if (bytes.length >= 14 && header.startsWith('BM') && bytes.slice(6, 10).every(b => b === 0)) return 'image/bmp';
  if (starts(0, 0, 1, 0)) return 'image/x-icon';
  if (header.slice(4, 12) === 'ftypavif') return 'image/avif';
  return null;
}

// Inspect only the header. WebP and BMP include a variable file size before the magic bytes.
export function isImageInput(text: string) {
  if (/^data:image\/[\w.+-]+;base64,/i.test(text)) return true;
  if (text.length < 16 || !/^(?:iVBO|[/_]9j[/_]|R0lG|UklG|Qk|AAA[AB])/.test(text)) return false;
  try {
    const header = text.slice(0, 48).replace(/\s/g, '').slice(0, 20).replace(/-/g, '+').replace(/_/g, '/');
    return mime(Uint8Array.from(atob(header), ch => ch.charCodeAt(0))) !== null;
  } catch { return false; }
}

// Keep this independent of the conversion libraries: global file search uses
// the same lightweight recognizer without loading the hash and image engines.
export function recognize(input: string): Tool | null {
  const text = input.trim();
  if (isImageInput(text)) return 'base64';
  if (!text || text.length > 65536) return null;
  if (TIME_INPUT.test(text)) return 'date';
  if (RADIX_INPUT.test(text)) return 'radix';
  if (!UUID_INPUT.test(text) && ((text.startsWith('{') && text.endsWith('}')) ||
    (text.startsWith('[') && text.endsWith(']')))) return 'json';
  if (UNICODE_INPUT.test(text)) return 'unicode';
  if (URL_INPUT.test(text)) return 'url';
  if (UUID_INPUT.test(text)) return 'uuid';
  return null;
}
