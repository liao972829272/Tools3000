import { describe, expect, it } from 'vitest';
import { parseMenu } from './menu';
import { convert, identify } from './engine';
import { jsonView, type JsonMode } from './jsonTools';

const input = '{"z":9007199254740993,"a":[1.2300,1e+76,{"v":true,"u":"万国码🌏"}],"s":"x y","k":null}';
function value(source: string, mode: JsonMode) {
  const result = jsonView(source, mode);
  expect(result.problem).toBeUndefined();
  return result.output!;
}

describe('JSON', () => {
  it('auto-detects JSON before URL and Unicode, without taking over GUIDs', () => {
    expect(identify('{"a":"%20","b":"\\u4e07"}').tool).toBe('json');
    expect(identify('[1,2,3]').tool).toBe('json');
    expect(identify('{61111111-1122-4533-8455-66778899ABCD}').tool).toBe('uuid');
    expect(convert(identify(input)).rows[0].value).toContain('9007199254740993');
  });

  it('preserves numeric spellings, sensitive property names and key order', () => {
    expect(value(value(input, 'pretty'), 'minify')).toBe(input);
    expect(value('{"__proto__":0,"2":-0,"1":5.00e-7}', 'minify')).toBe('{"__proto__":0,"2":-0,"1":5.00e-7}');
    expect(value(input, 'sorted')).toMatch(/^\{\n {2}"a"/);
    expect(jsonView(input, 'pretty', 4).output).toContain('\n    "z"');
  });

  it('round-trips string escapes, wrapped or bare JSON, and UTF-16', () => {
    const escaped = value(input, 'escape');
    for (const text of [escaped, escaped.slice(1, -1)]) expect(value(text, 'unescape')).toBe(value(input, 'pretty'));
    const units = value(input, 'unicode');
    expect(units).toContain('\\u4e07');
    expect(value(units, 'chinese')).toBe(value(input, 'pretty'));
  });

  it.each(['{"key":}', '{"s":1,}', '{foo:1}', '[true,]', '1e', '/* x */[]', '[1 2]'])('rejects %s', source => {
    expect(jsonView(source).problem).toBeDefined();
  });

  it('locates the first malformed token and handles a UTF-8 BOM', () => {
    expect(jsonView('{\n  "a": 1,\n  "b": }').problem).toMatchObject({ line: 3, column: 8 });
    expect(value('\uFEFF[false]', 'minify')).toBe('[false]');
  });

  it('converts Python literals without interpreting quoted words or code', () => {
    const literal = "{'name':'True','ok': True, 'other': [None,False,],}";
    expect(JSON.parse(value(literal, 'dict'))).toEqual({ name: 'True', ok: true, other: [null,false] });
    expect(value(value(input,'python'), 'dict')).toBe(value(input,'pretty'));
    expect(jsonView("{'a':f()}",'dict').problem).toBeDefined();
  });

  it('outputs typed code, tabular data and escaped XML', () => {
    expect(value(input, 'ts')).toContain('"z": number;');
    expect(value(input, 'go')).toContain('type Root struct');
    expect(value(input, 'java')).toContain('public class Root');
    expect(value(input, 'py')).toContain('@dataclass');
    expect(value(input, 'kt')).toContain('data class Root');
    expect(value(input, 'swift')).toContain('struct Root');
    expect(value(input, 'cs')).toContain('public class Root');
    expect(value(input, 'dart')).toContain('class Root');
    expect(value(input, 'flow')).toContain('@flow');
    expect(value(input, 'js')).toContain('JSON.parse(');
    expect(JSON.parse(value(input, 'schema')).properties.a.type).toBe('array');
    expect(value('{"key":"<&>"}', 'xml')).toContain('&lt;&amp;&gt;');
    expect(value(input, 'yaml')).toContain('"z": 9007199254740993');
    expect(value('[{"a":"=3+4","b":"a,b"}]', 'csv')).toContain('"\'=3+4","a,b"');
    expect(new URLSearchParams(value(input, 'query')).get('s')).toBe('x y');
  });

  it('appends both tools to saved menus without resetting hidden modules', () => {
    const saved = parseMenu(JSON.stringify({ order: ['url','hash','base64','date','uuid','radix','unicode'], hidden: ['date'] }));
    expect(saved.visible).toEqual(['url','hash','base64','uuid','radix','unicode','json','qr']);
  });
});
