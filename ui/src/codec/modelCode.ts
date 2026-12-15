import type { Node } from 'jsonc-parser';

export const languages = {
  ts: 'TypeScript', js: 'JavaScript', flow: 'Flow', java: 'Java', go: 'Go',
  py: 'Python dataclass', cs: 'C#', swift: 'Swift', kt: 'Kotlin', dart: 'Dart',
};
export type Language = keyof typeof languages;
type ClassLanguage = Exclude<Language, 'ts' | 'js' | 'flow'>;
type Field = { name: string; type: string; key: string };
const reserved = new Set(('abstract as assert async await boolean break byte case catch char class const continue ' +
  'default def del do double dynamic else enum extends false final finally float for from fun func if implements ' +
  'import in init int interface is let long native new null object package pass private protected public raise ' +
  'return self short static string struct super switch this throw throws true try type typeof val var void when while with yield').split(' '));
const types = {
  java: ['String', 'java.math.BigDecimal', 'java.math.BigDecimal', 'Boolean', 'Object'],
  go: ['string', 'int64', 'float64', 'bool', 'any'],
  py: ['str', 'int', 'float', 'bool', 'object'],
  cs: ['string', 'long', 'decimal', 'bool', 'object'],
  swift: ['String', 'Int64', 'Double', 'Bool', 'Any'],
  kt: ['String', 'Long', 'Double', 'Boolean', 'Any?'],
  dart: ['String', 'int', 'double', 'bool', 'dynamic'],
};
function fieldNames(keys: string[], go: boolean) {
  const used = new Set<string>();
  return keys.map((key, i) => {
    let id = key.replace(/[^a-zA-Z0-9_]/g, '_');
    if (!/^[A-Za-z]/.test(id) || reserved.has(id) || id === 'Root') id = 'field' + (i + 1) + '_' + id;
    if (go) id = id[0].toUpperCase() + id.slice(1);
    let result = id;
    for (let n = 2; used.has(result); n++) result = id + '_' + n;
    used.add(result);
    return result;
  });
}

function declaration(language: ClassLanguage, name: string, fields: Field[]) {
  const lines = fields.map(({ name: id, type, key }) => {
    const original = JSON.stringify(key);
    switch (language) {
      case 'java': return 'public ' + type + ' ' + id + ';';
      case 'go': return id + ' ' + type + ' ' + JSON.stringify('json:' + original);
      case 'py': return id + ': ' + type;
      case 'cs': return 'public ' + type + ' ' + id + ' { get; set; }';
      case 'swift': return 'let ' + id + ': ' + type;
      case 'kt': return 'val ' + id + ': ' + type;
      case 'dart': return 'final ' + type + ' ' + id + ';';
    }
  });
  const body = lines.map(line => '    ' + line).join('\n');
  switch (language) {
    case 'java': return (name === 'Root' ? 'public ' : '') + 'class ' + name + ' {\n' + body + '\n}';
    case 'go': return 'type ' + name + ' struct {\n' + body + '\n}';
    case 'py': return '@dataclass\nclass ' + name + ':\n' + (body || '    pass');
    case 'cs': return 'public class ' + name + ' {\n' + body + '\n}';
    case 'swift': return 'struct ' + name + ' {\n' + body + '\n}';
    case 'kt': return lines.length ? 'data class ' + name + '(\n    ' + lines.join(',\n    ') + '\n)' : 'class ' + name;
    case 'dart': return 'class ' + name + ' {\n' + body + '\n    ' + name + '(' +
      (fields.length ? '{' + fields.map(f => 'required this.' + f.name).join(', ') + '}' : '') + ');\n}';
  }
}

export function modelCode(root: Node, source: string, language: ClassLanguage) {
  const declarations: string[] = [];
  const [str, integer, decimal, bool, any] = types[language];
  let serial = 0;
  function infer(node: Node, name: string, depth: number): string {
    if (depth > 32) return any;
    if (node.type === 'number') return /[eE.]/.test(source.slice(node.offset, node.offset + node.length)) ? decimal : integer;
    if (node.type === 'string') return str;
    if (node.type === 'boolean') return bool;
    if (node.type === 'array') {
      const items = node.children ?? [];
      const first = items[0];
      const uniform = first && items.every(item => item.type === first.type);
      const type = !uniform ? any : first.type === 'number' && items.some(item => infer(item, name, depth + 1) === decimal)
        ? decimal : infer(first, name + 'Item', depth + 1);
      if (language === 'go') return '[]' + type;
      if (language === 'swift') return '[' + type + ']';
      if (language === 'py') return 'list[' + type + ']';
      const list = language === 'java' ? 'java.util.List' : language === 'cs' ? 'System.Collections.Generic.List' : 'List';
      return list + '<' + type + '>';
    }
    if (node.type !== 'object') return any;
    const props = node.children ?? [];
    const keys = props.map(prop => String(prop.children![0].value));
    const ids = fieldNames(keys, language === 'go');
    const fields = props.map((prop, i) => {
      const id = ids[i];
      const childName = id[0].toUpperCase() + id.slice(1) + 'Model' + ++serial;
      return { name: id, key: keys[i], type: infer(prop.children![1], childName, depth + 1) };
    });
    declarations.push(declaration(language, name, fields));
    return name;
  }
  if (root.type === 'object') infer(root, 'Root', 0);
  else {
    const type = infer(root, 'RootValue', 0);
    declarations.push(declaration(language, 'Root', [{ name: language === 'go' ? 'Value' : 'value', type, key: 'value' }]));
  }
  const prefix = language === 'py' ? 'from dataclasses import dataclass\n\n' : language === 'go' ? 'package model\n\n' : '';
  return prefix + declarations.join('\n\n');
}
