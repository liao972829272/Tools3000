import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { it, expect } from 'vitest';
import { convert, defaults } from './engine';
import { digestStream, digestText } from './hash';

it('CODEC-04 matches six independent Node digests for text and multi-block files', () => {
  for (const text of ['', 'abc', '万国码']) {
    const hashes = digestText(text);
    expect(hashes).toHaveLength(6);
    for (const { label, value } of hashes) expect(value).toBe(createHash(label).update(text).digest('hex'));
  }
  const bytes = Buffer.alloc(1024 * 1024 + 5, 0xab);
  const stream = digestStream();
  stream.update(bytes.subarray(0, 1024 * 1024));
  stream.update(bytes.subarray(1024 * 1024));
  const hashes = stream.finish();
  for (const { label, value } of hashes) expect(value).toBe(createHash(label).update(bytes).digest('hex'));
  expect(convert({ ...defaults, tool: 'hash', file: { name: 'a', size: bytes.length, hashes } }).rows[0].value).toBe(hashes[0].value.toUpperCase());
});
