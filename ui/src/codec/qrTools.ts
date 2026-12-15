import { strToU8, zipSync } from 'fflate';
import { csvText } from './jsonTools';
import { downloadBlob, downloadText } from './downloads';
import Reader from './qr.worker?worker&inline';

export type Scan = { name: string; value: string; issue?: 'noCode' | 'fileError' | 'urlFailed' };
export type ExportKind = 'csv' | 'txt' | 'xlsx';

export function pixels(source: ImageBitmap | HTMLVideoElement): ImageData {
  const w = 'videoWidth' in source ? source.videoWidth : source.width;
  const h = 'videoHeight' in source ? source.videoHeight : source.height;
  if (!w || !h) throw Error('size');
  const scale = Math.min(1, 2400 / Math.max(w, h), Math.sqrt(3600000 / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw Error('canvas');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export function readPixels(data: ImageData, signal: AbortSignal) {
  return new Promise<string | null>((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Reader();
    const stop = () => {
      worker.terminate();
      signal.removeEventListener('abort', cancel);
      clearTimeout(timeout);
    };
    const cancel = () => { stop(); reject(Error('cancelled')); };
    const timeout = setTimeout(cancel, 15000);
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = cancel;
    worker.onmessage = ({ data: result }) => {
      stop();
      if (result.error) reject(Error('decode'));
      else resolve(result.value);
    };
    worker.postMessage(data, [data.data.buffer]);
  });
}

export async function scanBlob(blob: Blob, signal: AbortSignal) {
  if (!blob.size || blob.size > 12 * 1024 * 1024) throw Error('image size');
  const image = await createImageBitmap(blob);
  try {
    signal.throwIfAborted();
    return await readPixels(pixels(image), signal);
  } finally { image.close(); }
}

// Only a user-entered source URL is fetched. Decoded links are always plain text.
export async function remoteImage(address: string, signal: AbortSignal) {
  const url = new URL(address);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error('URL');
  const result = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
  if (!result.ok || !result.body) throw Error('image');
  const reader = result.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > 12 * 1024 * 1024) throw Error('image size');
      chunks.push(chunk.value.slice().buffer);
    }
  } finally { await reader.cancel(); }
  return new Blob(chunks, { type: result.headers.get('Content-Type') ?? '' });
}

const xml = (s: string) => Array.from(s).filter(ch => ch.charCodeAt(0) >= 32 || '\t\r\n'.includes(ch)).join('')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Inline strings preserve leading zeroes and prevent scanned text from becoming a formula.
export function workbook(rows: string[][]) {
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rels = (kind: string, target: string) => strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="' + office + '/' + kind + '" Target="' + target + '"/></Relationships>');
  const cells = rows.map((row, index) => '<row r="' + (index + 1) + '">' + row.map((text, col) =>
    '<c r="' + String.fromCharCode(65 + col) + (index + 1) + '" t="inlineStr"><is><t xml:space="preserve">' +
    xml(text) + '</t></is></c>').join('') + '</row>').join('');
  return zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': rels('officeDocument', 'xl/workbook.xml'),
    'xl/workbook.xml': strToU8('<workbook xmlns="' + main + '" xmlns:r="' + office +
      '"><sheets><sheet name="QR" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': rels('worksheet', 'worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet xmlns="' + main + '"><cols><col min="1" max="1" width="32" customWidth="1"/>' +
      '<col min="2" max="2" width="80" customWidth="1"/></cols><sheetData>' + cells + '</sheetData></worksheet>'),
  });
}

export function exportScans(rows: string[][], type: ExportKind) {
  const name = 'QR.' + type;
  if (type === 'xlsx') downloadBlob(name, new Blob([workbook(rows).slice().buffer],
    { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  else downloadText(name, type === 'csv' ? csvText(rows) : rows.slice(1).map(row => row[1]).join('\r\n'));
}
