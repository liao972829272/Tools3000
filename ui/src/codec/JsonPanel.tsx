import { useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Check, Copy, Download, FileUp, ListOrdered, Pencil, X } from 'lucide-react';
import type { Node } from 'jsonc-parser';
import { languages } from './modelCode';
import { jsonView, raw, sampleJson, type JsonMode, type JsonView } from './jsonTools';
import { downloadText } from './downloads';

type Props = {
  value: string; mode: JsonMode; spaces: number; view?: JsonView; copied: boolean;
  field: RefObject<HTMLTextAreaElement | null>; onInput: (value: string) => void;
  onMode: (mode: JsonMode, spaces: number) => void; onLoad: (file: File) => void;
  onCopy: () => void; onFlush: () => void;
};

function Tree({ node, source, name, expand, onEdit, level = 0 }: {
  onEdit: (value: string) => void;
  node: Node; source: string; name?: string; expand: boolean; level?: number;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [count, setCount] = useState(80);
  const [open, setOpen] = useState(expand || level === 0);
  const title = name === undefined ? null : <b>{name} </b>;
  if (!node.children?.length) {
    const start = () => { setDraft(raw(source, node)); setError(false); };
    const commit = () => {
      if (draft === null) return;
      if (!jsonView(draft).root) { setError(true); return; }
      onEdit(source.slice(0, node.offset) + draft + source.slice(node.offset + node.length));
      setDraft(null);
    };
    return <div className="cj-leaf">{title}
      {draft === null ? <>
        <span data-value={node.type} onDoubleClick={start}>{raw(source, node)}</span>
        <button className="cj-edit" title={t('common.edit')} aria-label={t('common.edit')} onClick={start}><Pencil /></button>
      </> : <>
        <input autoFocus value={draft} aria-label={t('common.edit')} aria-invalid={error}
          onChange={e => { setDraft(e.target.value); setError(false); }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(null); }
          }} />
        <button title={t('common.confirm')} onClick={commit}><Check /></button>
        <button title={t('common.cancel')} onClick={() => setDraft(null)}><X /></button>
      </>}
    </div>;
  }
  return <details open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{title}<em>{node.type === 'array' ? '[' : '{'} {node.children.length} {node.type === 'array' ? ']' : '}'}</em></summary>
    {open && node.children.slice(0, count).map((child, i) => {
      const pair = child.type === 'property' ? child.children : undefined;
      return <Tree key={child.offset} node={pair?.[1] ?? child} source={source}
        name={pair ? JSON.stringify(pair[0].value) : String(i)} expand={expand} onEdit={onEdit} level={level + 1} />;
    })}
    {open && node.children.length > count && <button type="button" onClick={() => setCount(count + 80)}>+ {node.children.length - count}</button>}
  </details>;
}

const formats = {
  query: 'GET', python: 'JSON → Python Dict', dict: 'Python Dict → JSON',
  yaml: 'YAML', xml: 'XML', csv: 'CSV', schema: 'JSON Schema', ...languages,
};
const ext: Partial<Record<JsonMode, string>> = { query: 'txt', python: 'py', yaml: 'yaml', xml: 'xml', csv: 'csv', ts: 'ts', go: 'go', java: 'java', js: 'js', flow: 'js', py: 'py', cs: 'cs', swift: 'swift', kt: 'kt', dart: 'dart' };

function highlight(text: string) {
  if (text.length > 50000) return text;
  return text.split(/("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\btrue\b|\bfalse\b|\bnull\b)/g)
    .map((token, i, all) => {
      if (i % 2 === 0) return token;
      const type = token.startsWith('"') ? (all[i + 1]?.trimStart().startsWith(':') ? 'key' : 'string') :
        /^[-\d]/.test(token) ? 'number' : 'literal';
      return <span key={i} data-value={type}>{token}</span>;
    });
}

export function JsonPanel({ value, mode, spaces, view, copied, field, onInput, onMode, onLoad, onCopy, onFlush }: Props) {
  const { t } = useTranslation();
  const picker = useRef<HTMLInputElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const [numbers, setNumbers] = useState(true);
  const [tree, setTree] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [revision, setRevision] = useState(0);
  const [width, setWidth] = useState(() => {
    try { return Math.max(24, Math.min(76, Number(localStorage.getItem('tools3000:json-split')) || 50)); }
    catch { return 50; }
  });
  const resize = (value: number) => {
    setWidth(value);
    try { localStorage.setItem('tools3000:json-split', String(value)); } catch { /* Session-only layout. */ }
  };
  const split = useRef<HTMLDivElement>(null);
  const options = {
    pretty: t('codec.pretty'), minify: t('codec.minify'), sorted: t('codec.sorted'),
    escape: t('codec.escape'), unescape: t('codec.unescape'),
    unicode: t('codec.text') + ' → Unicode', chinese: 'Unicode → ' + t('codec.text'), ...formats,
  };
  const choose = (next: JsonMode) => { onMode(next, spaces); setTree(false); };
  const problem = view?.problem;
  const output = view?.output;
  const update = (text: string) => {
    onFlush();
    onMode('pretty', spaces);
    onInput(text);
    field.current?.focus();
  };
  const lineCount = value.split('\n').length;
  const canApply = output !== undefined && output !== value;
  const syntax = ['pretty', 'minify', 'sorted', 'unicode', 'chinese', 'dict', 'unescape', 'schema'].includes(mode);
  return (
    <section className="cj-panel" aria-label={t('codec.json')}>
      <div className="cx-bar cj-bar">
        {(['pretty', 'minify'] as const).map(key => <button type="button" key={key}
          aria-pressed={!tree && mode === key} onClick={() => choose(key)}>{options[key]}</button>)}
        <select aria-label={t('codec.transform')} value={mode === 'pretty' || mode === 'minify' ? '' : mode}
          onChange={e => choose(e.target.value as JsonMode)}>
          <option disabled value="">{t('codec.transform')}</option>
          {Object.entries(options).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select aria-label={t('codec.indent')} value={spaces} onChange={e => onMode(mode, Number(e.target.value))}>
          {[2,4].map(n => <option key={n} value={n}>{t('codec.indent')} {n}</option>)}
        </select>
        <button type="button" className="cx-link" onClick={() => update(sampleJson)}>{t('codec.example')}</button>
        <input hidden type="file" ref={picker} accept=".json,.txt,application/json,text/plain" onChange={e => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) onLoad(file);
        }} />
        <button type="button" className="cx-link" onClick={() => picker.current?.click()}><FileUp />{t('codec.importFile')}</button>
      </div>
      <div className="cj-split" ref={split} style={{ gridTemplateColumns: 'minmax(0, ' + width + 'fr) 8px minmax(0, ' + (100 - width) + 'fr)' }}>
        <section className="cj-cell">
          <div className="cj-head">
            <strong>{t('codec.sourceText')}</strong>
            <button type="button" title={t('codec.lineNumbers')} aria-label={t('codec.lineNumbers')}
              aria-pressed={numbers} onClick={() => setNumbers(!numbers)}><ListOrdered /></button>
            <button type="button" title={t('common.clear')} onClick={() => update('')}><X /></button>
          </div>
          <div className="cj-editor" dir="ltr">
            {numbers && <div className="cj-lines" ref={gutter} aria-hidden="true">{Array.from({length: Math.min(lineCount, 50000)}, (_, i) => i + 1).join('\n')}</div>}
            <textarea ref={field} spellCheck={false} wrap="off" autoComplete="off" value={value}
              placeholder={t('codec.jsonHint')} aria-label={t('codec.sourceText')} aria-invalid={!!problem}
              onScroll={e => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
              onPaste={() => onFlush()} onChange={e => onInput(e.target.value)} />
          </div>
        </section>
        <div className="cj-resize" onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
          onDoubleClick={() => resize(50)}
          onPointerMove={e => {
            const box = split.current?.getBoundingClientRect();
            if (box && e.currentTarget.hasPointerCapture(e.pointerId)) {
              resize(Math.min(76, Math.max(24, 100 * (e.clientX - box.left) / box.width)));
            }
          }} />
        <section className="cj-cell">
          <div className="cj-head">
            <button type="button" aria-pressed={!tree} onClick={() => setTree(false)}>{t('codec.result')}</button>
            <button type="button" aria-pressed={tree} onClick={() => setTree(true)}>{t('codec.tree')}</button>
            <span className="cx-fill" />
            {tree ? <button type="button" disabled={!view?.root} onClick={() => {
              setExpanded(!expanded); setRevision(revision + 1);
            }}>{expanded ? t('codec.collapse') : t('codec.expand')}</button>
            : <button type="button" title={t('codec.apply')} aria-label={t('codec.apply')}
              disabled={!canApply} onClick={() => update(output ?? '')}><ArrowLeft /></button>}
            <button type="button" disabled={output === undefined} title={t('common.copy') + ' · Alt+1'}
              aria-label={t('common.copy')} onClick={onCopy}>{copied ? <Check /> : <Copy />}</button>
            <button type="button" disabled={output === undefined} title={t('common.save')} aria-label={t('common.save')}
              onClick={() => downloadText(mode === 'java' ? 'Root.java' : 'result.' + (ext[mode] ?? 'json'), output ?? '')}><Download /></button>
          </div>
          {problem ? <div className="cj-problem" role="alert">
            {problem.reason === 'limit' ? t('codec.limit') : <>
              <strong>{t('codec.badJson', { line: problem.line, col: problem.column })}</strong>
              <code>{problem.reason.replace(/([a-z])([A-Z])/g, '$1 $2')}</code>
              <button type="button" onClick={() => {
                field.current?.focus();
                field.current?.setSelectionRange(problem.offset, problem.offset + 1);
                if (field.current) field.current.scrollTop = Math.max(0, (problem.line - 3) * 22);
              }}>{t('codec.locate')}</button>
            </>}
          </div> : view?.root && tree ? <div className="cj-tree" dir="ltr">
            <Tree key={revision} node={view.root} source={view.source} expand={expanded}
              onEdit={text => { onFlush(); onMode('pretty', spaces); onInput(text); }} />
          </div> : <pre dir="ltr" className="cj-result">{output && syntax ? highlight(output) : output ?? ''}</pre>}
        </section>
      </div>
      <div className="cj-status">
        {view?.root && <span><Check size={14} />{t('codec.valid')}</span>}
        <span>{value.length.toLocaleString()} · {options[mode]}</span>
      </div>
    </section>
  );
}
