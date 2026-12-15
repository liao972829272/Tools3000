import { describe, expect, it } from 'vitest';
import { convert, decodeUnicode, defaults, encodeImage, identify, newId, parseTime, zoneLabel, type Options } from './engine';
import { recognize } from './detect';
import { prune } from './history';

const run = (input: string, patch?: Partial<Options>) => convert({ ...identify(input), ...patch });
const map = (input: string, patch?: Partial<Options>) =>
  Object.fromEntries(run(input, patch).rows.map(({ label, value }) => [label, value]));

describe('CODEC-01 Base64 and binary images', () => {
  it.each(['万国码 🌏', 'abc', 'hello\nworld', '\uFEFFstart', 'BM', 'A'.repeat(24577)])('round-trips UTF-8 %#', text => {
    const code = btoa(String.fromCharCode(...new TextEncoder().encode(text)));
    expect(convert({ ...defaults, input: text }).rows[0].value).toBe(code);
    expect(map(code).text).toBe(text);
  });
  it('accepts URL-safe text and rejects broken input', () => {
    expect(map('8J-Mj_CfjI8').text).toBe('🌏🌏');
    expect(run('%%%', { decode: true }).error).toBe(true);
    expect(run('data:image/png;base64,SGVsbG8=').error).toBe(true);
    expect(identify('This is plain text').decode).toBe(false);
  });
  it.each([
    ['png', '89504e470d0a1a0a'], ['jpeg', 'ffd8ffe0'], ['gif', '474946383761'],
    ['gif', '474946383961'], ['webp', '524946461000000057454250'],
    ['bmp', '424d36000000000000003600'], ['x-icon', '000001000200'], ['avif', '0000001c6674797061766966'],
  ])('uses %s content signatures with and without a Data URL', (mime, head) => {
    const bytes = Uint8Array.from((head + '00'.repeat(16)).match(/../g)!, pair => parseInt(pair, 16));
    const raw = btoa(String.fromCharCode(...bytes));
    const data = encodeImage(bytes);
    expect(data).toBe('data:image/' + mime + ';base64,' + raw);
    expect(run(raw).image).toBe(data);
    expect(run(data).rows[0].value).toBe(raw);
  });
});

describe('CODEC-02 time', () => {
  it('resolves epoch seconds, milliseconds, explicit offsets and local time', () => {
    const ms = 1624801003988;
    const d = new Date(ms);
    const result = map(String(ms), { zone: 480 });
    expect(result.seconds).toBe('1624801003');
    expect(result['ISO 8601']).toBe(d.toISOString());
    expect(result.UTC).toBe(d.toISOString().slice(0, 19).replace('T', ' '));
    expect(result['UTC+08:00']).toBe(new Date(ms + 28800000).toISOString().slice(0, 19).replace('T', ' '));
    expect(parseTime(result['UTC+08:00'] + '.988', 480)).toBe(ms);
    expect(parseTime(result['UTC+08:00'] + '.988+08:00', -420)).toBe(ms);
    expect(parseTime(result.seconds, 'local')).toBe(ms - 988);
    expect(parseTime('2024/02/29 12:34:56', 'local')).toBe(new Date(2024, 1, 29, 12, 34, 56).getTime());
    expect(run(String(ms)).rows[0].label).toBe(zoneLabel(-d.getTimezoneOffset()));
    expect(zoneLabel(-210)).toBe('UTC-03:30');
    expect(map('0', { tool: 'date' }).UTC).toBe('1970-01-01 00:00:00');
  });
  it.each(['2023-02-29', '2026-13-01', '2025-12-01T24:00:00Z'])('rejects invalid dates %s', text => {
    expect(run(text).error).toBe(true);
  });
});

it('CODEC-03 formats UUID v4, compact form and GUID', () => {
  const id = newId();
  expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  expect(newId()).not.toBe(id);
  expect(map(id, { upper: false }).GUID).toBe('{' + id + '}');
  expect(map(map(id).compact).UUID).toBe(id.toUpperCase());
  expect(run('{' + id, { tool: 'uuid' }).error).toBe(true);
});

it('CODEC-05 preserves URL components, form spaces and manual choice', () => {
  const url = 'https://example.com/a b?q=万国码+🌏';
  const output = map(url, { tool: 'url', decode: false });
  expect(output.URI).toBe(encodeURI(url));
  expect(map(output.URL).text).toBe(url);
  expect(map('one+two%21').Form).toBe('one two!');
  expect(run('%FF').error).toBe(true);
  expect(recognize('notes.md')).toBeNull();
});

it('CODEC-06 handles signed prefixes and arbitrary precision bases 2..36', () => {
  expect(map('-0xff')['base:10']).toBe('-255');
  expect(map('0o77')['base:16']).toBe('3F');
  expect(map('0b101')['base:10']).toBe('5');
  const n = 2n ** 199n + 123n;
  for (let base = 2; base <= 36; base++) {
    expect(map(n.toString(base), { tool: 'radix', base })['base:10']).toBe(n.toString());
  }
  expect(run('2', { tool: 'radix', base: 2 }).error).toBe(true);
});

it('CODEC-07 reverses all six Unicode formats including surrogate pairs', () => {
  const text = '万国码🌏';
  const rows = run(text, { tool: 'unicode' }).rows;
  expect(rows).toHaveLength(6);
  expect(rows[0].value).toBe('U+4E07U+56FDU+7801U+1F30F');
  for (const { value } of rows) {
    expect(recognize(value)).toBe('unicode');
    expect(map(value).text).toBe(text);
  }
  expect(decodeUnicode('&lt;&amp;&gt;&copy;')).toBe('<&>©');
  expect(run('\\uD800').error).toBe(true);
  expect(run('U+110000').error).toBe(true);
});

it('CODEC-08 keeps the newest 100 records within the byte budget', () => {
  const items = Array.from({ length: 101 }, (_, id) => ({ ...defaults, id, title: '', at: 1, bytes: 1024 }));
  expect(prune(items)).toEqual([items[100]]);
  items[0].bytes = 64 * 1024 * 1024 - 1024;
  expect(prune(items)).toEqual(items.slice(2));
});
