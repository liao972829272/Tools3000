import { modelCode, type Language } from './modelCode';
import { parseTree, printParseErrorCode, type Node, type ParseError } from 'jsonc-parser';

export type JsonMode = 'pretty' | 'minify' | 'escape' | 'unescape' | 'unicode' | 'chinese'
  | 'sorted' | 'dict' | 'python' | 'query' | 'xml' | 'csv' | 'yaml' | 'schema' | Language;
export type JsonView = { source: string; root?: Node; output?: string;
  problem?: { offset: number; line: number; column: number; reason: string } };
export const JSON_LIMIT = 1024 * 1024;
export const sampleJson = '{"project":"Tools3000","active":true,"id":9007199254740993,"items":[{"name":"JSON","count":2},{"name":"QR","count":3}]}';

const quote = (value: string) => JSON.stringify(value);
const children = (node: Node) => node.children ?? [];
const pairs = (node: Node) => children(node).map(prop => {
  const [key, value] = children(prop);
  return [String(key.value), value] as const;
});
export function raw(source: string, node: Node) {
  return source.slice(node.offset, node.offset + node.length);
}

// Convert literal tokens only. Text inside quotes must stay untouched.
function fromDict(source: string) {
  return source.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:True|False|None)\b|,(?=\s*[}\]])/gs, token => {
    if (token.startsWith("'")) {
      const value = token.slice(1, -1).replace(/\\.|"/gs, ch => ch === "\\'" ? "'" : ch === '"' ? '\\"' : ch);
      return '"' + value + '"';
    }
    if (token === ',') return '';
    if (token === 'None') return 'null';
    return token.startsWith('"') ? token : token.toLowerCase();
  });
}

function unescapeJson(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('"')) {
    const unquoted: unknown = JSON.parse(trimmed);
    if (typeof unquoted === 'string') return unquoted;
  }
  return JSON.parse('"' + trimmed.replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"');
}

function issue(source: string, offset: number, reason: string): JsonView {
  const lines = source.slice(0, offset).split(/\r\n?|\n/);
  return { source, problem: { offset, reason, line: lines.length, column: lines[lines.length - 1].length + 1 } };
}

function typed(node: Node, schema: boolean, depth = 0): string {
  const pad = '  '.repeat(depth);
  if (depth > 32) return schema ? '{}' : 'unknown';
  if (node.type === 'array') {
    const types = [...new Set(children(node).map(child => typed(child, schema, depth + 1)))];
    if (schema) return '{"type":"array","items":' + (types.length === 1 ? types[0]
      : types.length ? '{"anyOf":[' + types.join(',') + ']}' : '{}') + '}';
    return 'Array<' + (types.join(' | ') || 'unknown') + '>';
  }
  if (node.type === 'object') {
    const fields = pairs(node);
    if (schema) return '{"type":"object","properties":{' + fields.map(([k, v]) =>
      quote(k) + ':' + typed(v, true, depth + 1)).join(',') + '}}';
    return '{\n' + fields.map(([k,v]) => pad + '  ' + quote(k) + ': ' + typed(v, false, depth + 1) + ';').join('\n') + '\n' + pad + '}';
  }
  return schema ? '{"type":' + quote(node.type) + '}' : node.type;
}

function render(root: Node, source: string, mode: JsonMode, spaces: number) {
  // Read number lexemes directly from the source, including long integers and exponents.
  const pad = (depth: number) => ' '.repeat(spaces * depth);
  const string = (value: string) => {
    const encoded = quote(value);
    if (mode !== 'unicode') return encoded;
    return encoded.replace(/[\u0080-\uFFFF]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
  };
  const emit = (node: Node, level: number, compact = false): string => {
    if (node.type === 'string') return string(String(node.value));
    if (node.type !== 'array' && node.type !== 'object') {
      const token = raw(source, node);
      if (mode === 'python') {
        if (token === 'true') return 'True';
        if (token === 'false') return 'False';
        if (token === 'null') return 'None';
      }
      return token;
    }
    const list = node.type === 'array';
    const [start, end] = list ? ['[', ']'] : ['{', '}'];
    if (!children(node).length) return start + end;
    const fields = list ? [] : pairs(node);
    if (mode === 'sorted') fields.sort(([ka], [kb]) => {
      return ka === kb ? 0 : ka < kb ? -1 : 1;
    });
    const parts = list ? children(node).map(child => emit(child, level + 1, compact))
      : fields.map(([key, value]) => string(key) + (compact ? ':' : ': ') + emit(value, level + 1, compact));
    if (compact) return start + parts.join(',') + end;
    const next = '\n' + pad(level + 1);
    return start + next + parts.join(',' + next) + '\n' + pad(level) + end;
  };
  const scalar = (v: Node) => v.type === 'string' ? String(v.value) : emit(v, 0, true);
  if (mode === 'escape') return quote(emit(root, 0, true));
  if (mode === 'query') {
    const entries = root.type === 'object' ? pairs(root) : [[ 'value', root ] as const];
    return new URLSearchParams(entries.map(([k, v]) => [k, scalar(v)])).toString();
  }
  if (mode === 'csv') {
    const rows = root.type === 'array' ? children(root) : [root];
    const records = rows.map(v => new Map(v.type === 'object' ? pairs(v) : [['value', v] as const]));
    const keys = [...new Set(records.flatMap(record => [...record.keys()]))];
    if (keys.length * records.length > 500000) throw RangeError('size');
    return csvText([keys, ...records.map(record => keys.map(k => {
      const value = record.get(k);
      return value ? scalar(value) : '';
    }))]);
  }
  if (mode === 'xml') {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const xml = (v: Node, level: number, name?: string): string => {
      const tag = level === 0 ? 'root' : name === undefined ? 'item' : 'field';
      const attr = name === undefined ? '' : ' name="' + esc(name) + '"';
      const parts = v.type === 'object' ? pairs(v).map(([k, child]) => xml(child, level + 1, k))
        : v.type === 'array' ? children(v).map(child => xml(child, level + 1)) : [];
      const body = parts.length ? '\n' + parts.join('\n') + '\n' + pad(level) : esc(scalar(v));
      return pad(level) + '<' + tag + attr + ' type="' + v.type + '">' + body + '</' + tag + '>';
    };
    return xml(root, 0);
  }
  if (mode === 'yaml') {
    const yaml = (v: Node, depth: number): string => {
      if (!v.children?.length) return emit(v, 0, true);
      const block = (child: Node) => (child.children?.length ? '\n' : ' ') + yaml(child, depth + 1);
      const rows = v.type === 'array' ? children(v).map(child => '-' + block(child))
        : pairs(v).map(([k, child]) => quote(k) + ':' + block(child));
      return rows.map(row => pad(depth) + row).join('\n');
    };
    return yaml(root, 0);
  }
  if (mode === 'schema') return JSON.stringify(JSON.parse(typed(root, true)), null, spaces);
  if (mode === 'ts' || mode === 'flow') return (mode === 'flow' ? '// @flow\n' : '') + 'export type Root = ' + typed(root, false) + ';';
  if (mode === 'js') return 'export const data = JSON.parse(' + quote(emit(root, 0, true)) + ');';
  if (mode === 'go' || mode === 'java' || mode === 'cs' || mode === 'py' || mode === 'kt' || mode === 'swift' || mode === 'dart')
    return modelCode(root, source, mode);
  return emit(root, 0, mode === 'minify');
}

export function csvText(rows: string[][]): string {
  return rows.map(row => row.map(text => {
    const safe = /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  }).join(',')).join('\r\n');
}

export function jsonView(input: string, mode: JsonMode = 'pretty', spaces = 2): JsonView {
  let source = input.replace(/^\uFEFF/, '');
  if (!source.trim()) return { source };
  if (input.length > JSON_LIMIT) return issue(source, 0, 'limit');
  try {
    if (mode === 'dict') source = fromDict(source);
    if (mode === 'unescape') source = unescapeJson(source);
    const errors: ParseError[] = [];
    const root = parseTree(source, errors, { disallowComments: true, allowTrailingComma: false });
    if (errors.length) return issue(source, errors[0].offset, printParseErrorCode(errors[0].error));
    if (!root) return issue(source, 0, 'ValueExpected');
    JSON.parse(source);
    const stack: [Node, number][] = [[root, 0]];
    let count = 0;
    while (stack.length) {
      const [node, level] = stack.pop()!;
      if (level > 160 || ++count > 100000) return issue(source, node.offset, 'limit');
      for (const child of children(node)) stack.push([child, level + 1]);
    }
    return { source, root, output: render(root, source, mode, spaces === 4 ? 4 : 2) };
  } catch (err) {
    return issue(source, 0, err instanceof RangeError ? 'limit' : 'InvalidSymbol');
  }
}
