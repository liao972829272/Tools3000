import { jsonView, type JsonMode, type JsonView } from './jsonTools';
import type { Scan } from './qrTools';
import { decodeHTMLStrict } from 'entities';
import { digestText, type Digest } from './hash';
import { isImageInput, mime, recognize, UUID_INPUT, type Tool } from './detect';

export type Options = {
  tool: Tool;
  input: string;
  decode: boolean;
  upper: boolean;
  base: number;
  zone: 'local' | number;
  mode?: JsonMode;
  spaces?: number;
  scans?: Scan[];
  file?: { name: string; size: number; hashes: Digest[] };
};

export type Conversion = { rows: Digest[]; image?: string; json?: JsonView; error?: boolean };
export const MAX_IMAGE = 12 * 1024 * 1024;
export const defaults: Options = { tool: 'base64', input: '', decode: false, upper: true, base: 10, zone: 'local' };
const row = (label: string, value: string): Digest => ({ label, value });
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function base64(bytes: Uint8Array): string {
  // A multiple of three keeps all padding in the last chunk.
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 24576) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
  }
  return parts.join('');
}

function unbase64(input: string): Uint8Array {
  const clean = input.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!clean || clean.length % 4 === 1 || /[^a-zA-Z0-9+/=]/.test(clean)) throw Error('base64');
  const data = atob(clean);
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = data.charCodeAt(i);
  return bytes;
}

export function encodeImage(bytes: Uint8Array): string {
  const type = mime(bytes);
  if (!type || bytes.length > MAX_IMAGE) throw Error('image');
  return 'data:' + type + ';base64,' + base64(bytes);
}

function base64Output(input: string, decode: boolean): Conversion {
  const uri = /^data:image\/[\w.+-]+;base64,/i;
  const isUri = uri.test(input.trimStart());
  if (isUri || decode) {
    const bytes = unbase64(input.trim().replace(uri, ''));
    if (mime(bytes)) {
      const image = encodeImage(bytes);
      return { image, rows: [row('Base64', image.slice(image.indexOf(',') + 1)), row('Data URL', image)] };
    }
    if (isUri) throw Error('image');
    return { rows: [row('text', decoder.decode(bytes))] };
  }
  return { rows: [row('Base64', base64(encoder.encode(input)))] };
}

export function identify(input: string): Options {
  const text = input.trim();
  const tool = recognize(text) ?? 'base64';
  const base = /^[-+]?0b/i.test(text) ? 2 : /^[-+]?0o/i.test(text) ? 8 : 16;
  let decode = tool === 'unicode' || tool === 'url' || isImageInput(text);
  if (tool === 'base64' && !decode && text.length <= 65536 && !/\s/.test(text) && text.length >= 4) {
    try {
      const raw = unbase64(text);
      const plain = decoder.decode(raw);
      decode = base64(raw).replace(/=+$/, '') === text.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/') &&
        plain.length > 0 && Array.from(plain).every(ch =>
        ch.charCodeAt(0) >= 32 || ch === '\t' || ch === '\r' || ch === '\n');
    } catch { /* Ordinary plain text. */ }
  }
  return { ...defaults, tool, input, base: tool === 'radix' ? base : 10, decode };
}

const pad = (value: number) => String(value).padStart(2, '0');

export function displayTime(ms: number, offset: number) {
  const d = new Date(ms + offset * 60000);
  const date = [String(d.getUTCFullYear()).padStart(4, '0'), pad(d.getUTCMonth() + 1), pad(d.getUTCDate())].join('-');
  return date + ' ' + [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].map(pad).join(':');
}

export function zoneLabel(minutes: number) {
  return 'UTC' + (minutes >= 0 ? '+' : '-') + pad(Math.floor(Math.abs(minutes) / 60)) + ':' + pad(Math.abs(minutes) % 60);
}

export function parseTime(text: string, zone: Options['zone']): number {
  if (/^-?\d{1,13}$/.test(text)) {
    const n = Number(text);
    return text.replace('-', '').length <= 10 ? n * 1000 : n;
  }
  const m = /^(\d{4})[-/](\d\d)[-/](\d\d)(?:[ T](\d\d):(\d\d):(\d\d)(?:\.(\d{1,3}))?(Z|[+-]\d\d:?\d\d)?)?$/i.exec(text);
  if (!m) throw Error('date');
  const [, year, month, day, h = '00', min = '00', sec = '00', frac = '0', suffix] = m;
  const canon = year + '-' + month + '-' + day + 'T' + h + ':' + min + ':' + sec + '.' + frac.padEnd(3, '0');
  const wall = new Date(canon + 'Z');
  if (wall.toISOString().slice(0, 23) !== canon) throw Error('date');
  if (suffix) {
    const time = Date.parse(canon + suffix);
    if (!Number.isFinite(time)) throw Error('zone');
    return time;
  }
  if (zone !== 'local') return wall.getTime() - zone * 60000;
  const local = new Date(canon);
  if (local.getHours() !== Number(h) || local.getDate() !== Number(day)) throw Error('local');
  return local.getTime();
}

function dates(text: string, zone: Options['zone']) {
  const ms = parseTime(text, zone);
  const instant = new Date(ms);
  const offset = zone === 'local' ? -instant.getTimezoneOffset() : zone;
  const local = displayTime(ms, offset);
  const rows = [
    row(zoneLabel(offset), local), row('dateOnly', local.slice(0, 10)),
    row('seconds', String(Math.floor(ms / 1000))), row('millis', String(ms)),
    row('UTC', displayTime(ms, 0)), row('ISO 8601', instant.toISOString()),
  ];
  for (const other of [480, -420, -540]) {
    if (other !== offset) rows.push(row(zoneLabel(other), displayTime(ms, other)));
  }
  return rows;
}

function radix(text: string, base: number, upper: boolean) {
  const match = /^([+-]?)(.+)$/.exec(text);
  if (!match || text.length > 4096 || base < 2 || base > 36) throw Error('radix');
  const prefix = ({ 16: /^0x/i, 8: /^0o/i, 2: /^0b/i } as Record<number, RegExp>)[base];
  const digits = prefix ? match[2].replace(prefix, '') : match[2];
  if (!/^[a-z\d]+$/i.test(digits)) throw Error('radix');
  let value = 0n;
  for (const char of digits) {
    const digit = parseInt(char, 36);
    if (digit >= base) throw Error('digit');
    value = value * BigInt(base) + BigInt(digit);
  }
  if (match[1] === '-') value = -value;
  return [...new Set([10, 16, 2, 8, base, 32, 36])].map((r) => {
    const result = value.toString(r);
    return row('base:' + r, upper ? result.toUpperCase() : result);
  });
}

export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('').replace(
    /^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

function uuid(input: string, upper: boolean) {
  if (!UUID_INPUT.test(input)) throw Error('uuid');
  const raw = input.replace(/[{}-]/g, '');
  const compact = upper ? raw.toUpperCase() : raw.toLowerCase();
  const id = compact.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  return [row('UUID', id), row('GUID', '{' + id + '}'), row('compact', compact)];
}

export function decodeUnicode(input: string): string {
  let changed = false;
  const converted = input.replace(/(?:\\x[\da-f]{2})+|\\u\{[\da-f]{1,6}\}|\\u[\da-f]{4}|U\+[\da-f]{1,6}|&#(?:x[\da-f]+|\d+);|&[a-z][a-z0-9]+;/gi, token => {
    const lower = token.toLowerCase();
    let value: string;
    if (lower.startsWith('\\x')) {
      const bytes = lower.split('\\x').slice(1).map(v => parseInt(v, 16));
      value = decoder.decode(Uint8Array.from(bytes));
    } else if (lower.startsWith('&#')) {
      const hex = lower[2] === 'x';
      value = String.fromCodePoint(parseInt(token.slice(hex ? 3 : 2, -1), hex ? 16 : 10));
    } else if (token.startsWith('&')) {
      value = decodeHTMLStrict(token);
    } else if (lower.startsWith('\\u{')) {
      value = String.fromCodePoint(parseInt(token.slice(3, -1), 16));
    } else if (lower.startsWith('u+')) {
      value = String.fromCodePoint(parseInt(token.slice(2), 16));
    } else {
      value = String.fromCharCode(parseInt(token.slice(2), 16));
    }
    if (token !== value) changed = true;
    return value;
  });
  if (!changed || /[\uD800-\uDFFF]/u.test(converted)) throw Error('unicode');
  return converted;
}

function unicode(input: string, upper: boolean, decode: boolean) {
  const plain = decode ? decodeUnicode(input) : input;
  const hex = (n: number, width = 0) => {
    const value = n.toString(16).padStart(width, '0');
    return upper ? value.toUpperCase() : value;
  };
  const points = Array.from(plain, ch => ch.codePointAt(0)!);
  return [
    ...(decode ? [row('text', plain)] : []),
    row('points', points.map(n => 'U+' + hex(n, 4)).join('')),
    row('UTF-8', Array.from(encoder.encode(plain), n => '\\x' + hex(n, 2)).join('')),
    row('UTF-16', plain.split('').map(c => '\\u' + hex(c.charCodeAt(0), 4)).join('')),
    row('\\u{…}', points.map(n => '\\u{' + hex(n) + '}').join('')),
    row('HTML (10)', points.map(n => '&#' + n + ';').join('')),
    row('HTML (16)', points.map(n => '&#x' + hex(n) + ';').join('')),
  ];
}

function url(input: string, decode: boolean) {
  if (decode) {
    const rows = [row('text', decodeURIComponent(input))];
    if (input.includes('+')) rows.push(row('Form', decodeURIComponent(input.replace(/\+/g, ' '))));
    return rows;
  }
  return [row('URL', encodeURIComponent(input)), row('URI', encodeURI(input))];
}

export function convert(options: Options): Conversion {
  const { tool, input, file, decode, upper, base, zone } = options;
  if (tool === 'qr') return { rows: (options.scans ?? []).filter(s => !s.issue).map(s => row(s.name, s.value)) };
  if (tool === 'json') {
    const json = jsonView(input, options.mode, options.spaces);
    return { json, error: !!json.problem, rows: json.output === undefined ? [] : [row('JSON', json.output)] };
  }
  if (!input && !file && tool !== 'hash') return { rows: [] };
  try {
    const text = input.trim();
    switch (tool) {
      case 'base64': return base64Output(input, decode);
      case 'date': return { rows: dates(text, zone) };
      case 'uuid': return { rows: uuid(text, upper) };
      case 'hash': return { rows: (file?.hashes ?? digestText(input)).map(({ label, value }) =>
        row(label, upper ? value.toUpperCase() : value.toLowerCase())) };
      case 'url': return { rows: url(input, decode) };
      case 'radix': return { rows: radix(text, base, upper) };
      case 'unicode': return { rows: unicode(input, upper, decode) };
    }
  } catch {
    return { rows: [], error: true };
  }
}
