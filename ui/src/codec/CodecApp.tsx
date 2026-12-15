import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft, ArrowRightLeft, Check, ChevronRight, CodeXml,
  Copy, Download, FileUp, History, ImagePlus, ListOrdered, Maximize2,
  Minimize2, Pin, PinOff, RefreshCw, Sparkles, Trash2, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppToaster } from '../components/AppToaster';
import { TOOLS, type Tool } from './detect';
import { convert, defaults, encodeImage, identify, MAX_IMAGE, newId, zoneLabel, type Options } from './engine';
import { icons } from './icons';
import { CodecMenuEditor } from './CodecMenuEditor';
import { useCodecMenu } from './menu';
import { useCodecHistory } from './history';
import { pluginHost, subscribePlugin } from './utools';
import HashWorker from './hash.worker?worker&inline';
import { JsonPanel } from './JsonPanel';
import { JSON_LIMIT } from './jsonTools';
import { QrPanel } from './QrPanel';
import type { Scan } from './qrTools';
import './CodecApp.css';
import './converters.css';

const examples: Record<Tool, string> = {
  base64: 'Hello, Tools3000!', date: '1624801003988', url: 'https%3A%2F%2Fexample.com%2Fa%20b',
  json: '', qr: '', uuid: '', hash: 'abc', radix: '0xFF', unicode: 'Unicode 🌏',
};
const numericBases = Array.from({ length: 35 }, (_, i) => i + 2);
const offsets = Array.from({ length: 27 }, (_, i) => (i - 12) * 60)
  .concat([-570, -210, 210, 270, 330, 345, 390, 525, 570, 630, 765]).sort((a, b) => a - b);
const meaningful = (o: Options) => Boolean(o.file || o.input || o.scans?.length);
const fileSize = (size: number) => size >= 1048576 ? (size / 1048576).toFixed(2) + ' MiB' : size.toLocaleString() + ' B';
const labels = ['seconds', 'millis', 'text', 'points', 'compact', 'dateOnly'] as const;
const isLabel = (key: string): key is typeof labels[number] => labels.some(label => label === key);

function IconButton({ label, onClick, active, children }: {
  label: string; onClick: () => void; active?: boolean; children: ReactNode;
}) {
  return <button type="button" className="co-icon" aria-label={label} title={label} aria-pressed={active}
    onClick={onClick}>{children}</button>;
}

export type WindowState = { pinned: boolean; maximized: boolean; input?: string; focus?: boolean };
type Host = {
  command: (name: string, data?: Record<string, unknown>) => void;
  Frame: ComponentType<{ maximized: boolean; onState: (state: WindowState) => void }>;
};

function initial(tool: Tool): Options {
  if (tool === 'uuid') return { ...defaults, tool, upper: false, input: newId() };
  if (tool === 'date') return { ...defaults, tool, input: String(Date.now()) };
  return { ...defaults, tool, upper: tool !== 'hash' };
}

export default function CodecApp({ embedded = false, host }: { embedded?: boolean; host?: Host }) {
  const { t } = useTranslation();
  const native = !!host;
  const command = host?.command;
  const { visible } = useCodecMenu();
  const [options, setOptions] = useState<Options>(() => initial(visible[0]));
  const [editingMenu, setEditingMenu] = useState(false);
  const [auto, setAuto] = useState(true);
  const [pinned, setPinned] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [fileError, setFileError] = useState('');
  const [copied, setCopied] = useState(-1);
  const field = useRef<HTMLTextAreaElement>(null);
  const tabs = useRef<HTMLElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | null>(null);
  const generation = useRef(0);
  const copyTimer = useRef<number | undefined>(undefined);
  const drafts = useRef(new Map<Tool, Options>());
  const history = useCodecHistory();
  const { flush, schedule } = history;
  const { tool, input, decode, upper, base, zone, file } = options;
  useEffect(() => {
    tabs.current?.querySelector('[aria-pressed=true]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [tool, visible]);
  const imageData = tool === 'base64' && /^data:image\//i.test(input.trimStart());
  const tooLarge = tool !== 'json' && tool !== 'qr' && input.length > (imageData || (tool === 'base64' && decode) ? MAX_IMAGE * 1.4 : 262144);
  const result = useMemo<ReturnType<typeof convert>>(() => tooLarge ? { rows: [], error: true } : convert(options), [options, tooLarge]);
  const { rows, image } = result;
  const bigImage = image && input.length > 4096;
  const canRemember = !fileError && !result.error && rows.length > 0 && meaningful(options);
  const current = useRef(options);
  useEffect(() => {
    current.current = options;
    schedule(canRemember ? options : null);
  }, [options, canRemember, schedule]);

  const cancel = useCallback(() => {
    generation.current++;
    worker.current?.terminate();
    worker.current = null;
    setProgress(null);
  }, []);

  const replace = useCallback((draft: Options, automatic = false) => {
    cancel();
    setFileError('');
    setCopied(-1);
    setAuto(automatic);
    setOptions(draft);
  }, [cancel]);

  const focus = useCallback(() => requestAnimationFrame(() => {
    field.current?.focus();
    field.current?.select();
  }), []);

  const suggest = useCallback((text: string) => {
    const suggestion = identify(text);
    if (visible.includes(suggestion.tool) && (suggestion.tool !== 'base64' || suggestion.decode)) return suggestion;
    const first = visible[0];
    return { ...defaults, tool: first, input: text, upper: first !== 'hash' && first !== 'uuid' };
  }, [visible]);

  // A menu edit in Settings can remove a tab while its window is open.
  // Save the draft and cancel any file work before moving to the first visible tab.
  useEffect(() => {
    if (visible.includes(tool)) return;
    const frame = requestAnimationFrame(() => {
      flush();
      drafts.current.set(tool, current.current);
      replace(drafts.current.get(visible[0]) ?? initial(visible[0]), auto);
    });
    return () => cancelAnimationFrame(frame);
  }, [tool, visible, auto, flush, replace]);

  const selectTool = useCallback((next: Tool) => {
    if (!visible.includes(next)) { setEditingMenu(true); return; }
    flush();
    const prev = current.current;
    drafts.current.set(prev.tool, prev);
    replace(drafts.current.get(next) ?? initial(next));
    setDrawer(false);
    focus();
  }, [flush, replace, focus, visible]);

  const accept = useCallback((text: string) => {
    flush();
    drafts.current.set(current.current.tool, current.current);
    replace(suggest(text), true);
    setEditingMenu(false);
    setDrawer(false);
    focus();
  }, [flush, replace, focus, suggest]);

  const onState = (event: WindowState) => {
    setPinned(event.pinned);
    setMaximized(event.maximized);
    if (event.input) accept(event.input);
    else if (event.focus) focus();
  };
  useEffect(() => { focus(); }, [focus]);
  useEffect(() => {
    return subscribePlugin(({ code, payload, type }) => {
      if (type === 'img' && code === 'qr' && typeof payload === 'string' && visible.includes('qr')) {
        flush();
        replace({ ...defaults, tool: 'qr', input: payload });
        setEditingMenu(false);
        setDrawer(false);
      } else if ((type === 'regex' || type === 'img' || type === 'over') && typeof payload === 'string') accept(payload);
      else if (TOOLS.includes(code as Tool)) selectTool(code as Tool);
      else focus();
    });
  }, [accept, focus, selectTool, flush, replace, visible]);

  useEffect(() => () => {
    generation.current++;
    worker.current?.terminate();
    window.clearTimeout(copyTimer.current);
  }, []);

  const dismiss = useCallback(() => {
    if (editingMenu) { setEditingMenu(false); return; }
    if (confirmClear) { setConfirmClear(false); return; }
    if (drawer) { setDrawer(false); return; }
    flush();
    if (native) command?.('window.close');
    else pluginHost?.outPlugin();
  }, [editingMenu, drawer, confirmClear, flush, native, command]);

  const copy = useCallback(async (i: number) => {
    const value = rows[i]?.value;
    if (value === undefined || progress !== null || fileError) return;
    flush();
    try {
      await navigator.clipboard.writeText(value);
      window.clearTimeout(copyTimer.current);
      setCopied(i);
      copyTimer.current = window.setTimeout(() => setCopied(-1), 1400);
    } catch { toast.error(t('calculator.copyFailed')); }
  }, [rows, t, flush, fileError, progress]);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return;
      if (event.key === 'Escape' && (!embedded || drawer || editingMenu)) {
        event.preventDefault();
        dismiss();
      }
      if (drawer || editingMenu || event.ctrlKey || event.metaKey || !event.altKey || event.shiftKey) return;
      const n = Number(event.key);
      if (n >= 1 && n <= 9 && rows[n - 1]) {
        event.preventDefault();
        void copy(n - 1);
      }
    };
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  }, [rows, copy, dismiss, drawer, editingMenu, embedded]);

  const changeInput = (value: string) => {
    if (auto) {
      const next = suggest(value);
      if (next.tool !== tool && input) drafts.current.set(tool, options);
      replace({ ...next, upper, zone }, true);
    } else {
      const prefix = /^[-+]?0([xob])/i.exec(value.trim())?.[1]?.toLowerCase();
      const newBase = prefix === 'x' ? 16 : prefix === 'o' ? 8 : prefix === 'b' ? 2 : base;
      replace({ ...options, input: value, file: undefined, base: tool === 'radix' ? newBase : base });
    }
  };

  const showScans = useCallback((scans: Scan[]) => {
    if (current.current.tool !== 'qr') return;
    replace({ ...defaults, tool: 'qr', scans });
  }, [replace]);

  const loadJson = async (picked: File) => {
    flush();
    cancel();
    const token = generation.current;
    try {
      if (picked.size > JSON_LIMIT * 4) throw Error('limit');
      const text = await picked.text();
      if (token !== generation.current) return;
      if (text.length > JSON_LIMIT) throw Error('limit');
      replace({ ...defaults, tool: 'json', input: text });
    } catch (err) {
      if (token === generation.current) toast.error(err instanceof Error && err.message === 'limit'
        ? t('codec.limit') : t('codec.fileError'));
    }
  };

  const processFile = async (picked: File) => {
    flush();
    cancel();
    const token = generation.current;
    const asImage = tool !== 'hash' && (picked.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|avif|ico)$/i.test(picked.name));
    if (!visible.includes(asImage ? 'base64' : 'hash')) { setEditingMenu(true); return; }
    const fail = () => {
      if (token !== generation.current) return;
      cancel();
      setFileError(t('codec.fileError'));
    };
    setFileError('');
    setAuto(false);
    setCopied(-1);
    setProgress(0);
    setOptions({ ...defaults, tool: asImage ? 'base64' : 'hash', upper: false });
    try {
      if (asImage) {
        if (picked.size > MAX_IMAGE) throw Error('size');
        const bytes = new Uint8Array(await picked.arrayBuffer());
        if (token !== generation.current) return;
        replace({ ...defaults, input: encodeImage(bytes) });
      } else {
        const calc = new HashWorker();
        worker.current = calc;
        calc.onmessage = ({ data }) => {
          if (token !== generation.current) return;
          if (data.error) fail();
          else if (data.hashes) {
            replace({ ...defaults, tool: 'hash', upper: tool === 'hash' && upper,
              file: { name: picked.name, size: picked.size, hashes: data.hashes } });
          } else setProgress(data.progress);
        };
        calc.onerror = fail;
        calc.postMessage(picked);
      }
    } catch { fail(); }
  };

  const label = (key: string) => key.startsWith('base:') ? t('codec.base', { n: key.slice(5) })
    : isLabel(key) ? t(`codec.${key}`) : key;
  const toggleDrawer = () => {
    flush();
    setConfirmClear(false);
    setDrawer(!drawer);
  };
  const useSample = () => {
    flush();
    replace({ ...initial(tool), input: examples[tool], decode: tool === 'url', base: tool === 'radix' ? 16 : 10 });
    focus();
  };
  const clear = () => {
    flush();
    replace(auto ? { ...defaults, tool: visible[0] } : { ...options, file: undefined, input: '' }, auto);
    focus();
  };
  const empty = progress === null && !meaningful(options) && tool !== 'hash';
  const hasDirection = tool === 'base64' || tool === 'unicode' || tool === 'url';
  const hasCase = tool === 'unicode' || tool === 'hash' || tool === 'uuid' || tool === 'radix';
  const pinnedLabel = pinned ? t('clipboard.unpinWindow') : t('clipboard.pinWindow');
  const fullLabel = maximized ? t('window.restore') : t('window.maximize');
  const Icon = icons[tool];

  return (
    <main className="codec-app" data-embedded={embedded} onDragOver={(e) => e.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (tool === 'qr' || editingMenu || drawer) return;
        const f = event.dataTransfer.files[0];
        if (f && (tool === 'json' || (auto && visible.includes('json') && /\.json$/i.test(f.name)))) void loadJson(f);
        else if (f) void processFile(f);
      }}
      onPaste={(event) => {
        if (tool === 'qr' || editingMenu || drawer) return;
        const f = event.clipboardData.files[0];
        if (f) { event.preventDefault(); void processFile(f); }
      }}>
      <header className="co-title" onMouseDown={(e) => {
        if (!native || e.button !== 0 || (e.target as Element).closest('button')) return;
        e.preventDefault();
        command?.('window.dragMove');
      }} onDoubleClick={(e) => {
        if (native && !(e.target as Element).closest('button')) command?.('window.toggleMaximize');
      }}>
        <span className="co-brand"><CodeXml size={19} /></span><h1>{t('nav.codec')}</h1>
        <div className="co-window">
          <button type="button" className="co-menu-btn" aria-label={t('toolSettings.menu')} title={t('toolSettings.menu')}
            aria-haspopup="dialog" onClick={() => { flush(); setEditingMenu(true); }}>
            <ListOrdered /><span>{t('toolSettings.menu')}</span>
          </button>
          <button type="button" className="co-history-btn" aria-pressed={drawer} onClick={toggleDrawer}>
            <History />{t('codec.history')}{history.items.length > 0 && <b>{history.items.length}</b>}
          </button>
          {native && <>
            <IconButton label={pinnedLabel} active={pinned} onClick={() => command?.('codec.pin', { pinned: !pinned })}>
              {pinned ? <PinOff /> : <Pin />}
            </IconButton>
            <IconButton label={fullLabel} onClick={() => command?.('window.toggleMaximize')}>
              {maximized ? <Minimize2 /> : <Maximize2 />}
            </IconButton>
          </>}
          {(native || pluginHost) && <IconButton label={t('window.close')} onClick={dismiss}><X /></IconButton>}
        </div>
      </header>
      <nav ref={tabs} className="co-nav" aria-label={t('nav.codec')}>
        {visible.map((id) => {
          const Glyph = icons[id];
          return <button key={id} data-tool={id} type="button" aria-pressed={tool === id}
            onClick={() => selectTool(id)}><Glyph />{t(`codec.${id}`)}</button>;
        })}
      </nav>
      {tool === 'json' ? (
        <JsonPanel value={input} mode={options.mode ?? 'pretty'} spaces={options.spaces ?? 2} view={result.json}
          field={field} copied={copied === 0} onCopy={() => void copy(0)} onFlush={flush}
          onMode={(mode, spaces) => {
            setCopied(-1);
            setOptions(prev => ({ ...prev, mode, spaces }));
          }}
          onInput={value => {
            cancel();
            setAuto(false);
            setCopied(-1);
            setOptions(prev => ({ ...prev, input: value }));
          }}
          onLoad={picked => void loadJson(picked)} />
      ) : tool === 'qr' ? (
        <QrPanel scans={options.scans ?? []} payload={input} onChange={showScans} active={!editingMenu && !drawer}
          copied={copied} onCopy={i => void copy(i)} />
      ) : <>
      <div className="co-input-panel">
        <div className="co-field">
          {file || bigImage || progress !== null ? (
            <div className="co-file">
              {image ? <img alt="" src={image} /> : <FileUp />}
              <div>{file ? file.name : image ? image.slice(5, image.indexOf(';')) : progress + '%'}
                <small>{file ? fileSize(file.size) : bigImage ? fileSize(Math.floor(input.length * 0.75)) : t('common.loading')}</small>
              </div>
              {progress !== null && <progress max="100" value={progress} />}
            </div>
          ) : (
            <textarea ref={field} rows={tool === 'date' || tool === 'uuid' || tool === 'radix' ? 1 : 3}
              className="co-input" aria-label={t('codec.input')} autoComplete="off" spellCheck={false}
              placeholder={auto ? t('codec.input') : tool === 'date' ? 'YYYY-MM-DD hh:mm:ss / 1624801003988'
                : tool === 'uuid' ? 'UUID / GUID' : t('codec.text')}
              value={input} onChange={(e) => changeInput(e.target.value)}
              onPaste={() => flush()} />
          )}
          {(meaningful(options) || progress !== null) && <IconButton label={t('common.clear')} onClick={clear}><X /></IconButton>}
        </div>
        <div className="co-tools">
          <button type="button" className="co-auto" aria-pressed={auto} onClick={() => auto ? setAuto(false) : accept(input)}>
            <Sparkles />{t('codec.auto')}
          </button>
          {hasDirection && <div className="co-pair">
            <button type="button" aria-pressed={!decode} onClick={() => replace({ ...options, decode: false })}>{t('codec.encode')}</button>
            <button type="button" aria-pressed={decode} onClick={() => replace({ ...options, decode: true })}>{t('codec.decode')}</button>
          </div>}
          {hasCase && <div className="co-pair">
            {[false, true].map((flag) => <button key={String(flag)} type="button" aria-pressed={upper === flag}
              onClick={() => setOptions({ ...options, upper: flag })}>{flag ? t('codec.upper') : t('codec.lower')}</button>)}
          </div>}
          {tool === 'radix' && <label>{t('codec.source')}<select value={base} onChange={e =>
            replace({ ...options, base: Number(e.target.value) })}>
            {numericBases.map(r => <option key={r} value={r}>{r}</option>)}
          </select></label>}
          {tool === 'date' && <>
            <select aria-label={t('codec.zone')} value={zone} onChange={e =>
              setOptions({ ...options, zone: e.target.value === 'local' ? 'local' : Number(e.target.value) })}>
              <option value="local">{t('codec.local')}</option>
              {offsets.map(o => <option key={o} value={o}>{zoneLabel(o)}</option>)}
            </select>
            <button className="co-link" type="button" onClick={() => {
              flush();
              replace({ ...options, input: String(Date.now()) });
            }}><RefreshCw />{t('codec.now')}</button>
          </>}
          {tool === 'uuid' && <button className="co-link" type="button" onClick={() => {
            flush();
            replace({ ...options, input: newId() });
          }}><RefreshCw />{t('codec.generate')}</button>}
          {hasDirection && meaningful(options) && rows[0] && !image && (
            <IconButton label={t('codec.swap')} onClick={() => {
              flush();
              replace({ ...options, input: rows[0].value, decode: !decode });
            }}><ArrowRightLeft /></IconButton>
          )}
          {(tool === 'base64' || tool === 'hash') && <>
            <input ref={picker} type="file" hidden accept={tool === 'base64' ? 'image/png,image/jpeg,image/gif,image/webp,image/bmp,image/avif,image/x-icon' : undefined}
              onChange={(event) => {
                const picked = event.target.files?.[0];
                event.target.value = '';
                if (picked) void processFile(picked);
              }} />
            <button type="button" className="co-link co-upload" onClick={() => picker.current?.click()}>
              {tool === 'hash' ? <FileUp /> : <ImagePlus />}
              {tool === 'hash' ? t('codec.fileHash') : t('codec.image')}
            </button>
          </>}
        </div>
      </div>

      <div className="co-output" key={tool}>
        {fileError || result.error ? (
          <p className="co-error" role="alert">{fileError || (tooLarge ? t('codec.limit') : t('codec.invalid'))}</p>
        ) : progress !== null ? <div className="co-blank"><FileUp /><strong>{progress}%</strong></div>
          : empty ? (
            <div className="co-blank"><Icon /><strong>{t(`codec.${tool}`)}</strong>
              <p>{tool === 'base64' ? t('codec.imageHint') : t('codec.input')}</p>
              {tool !== 'uuid' && <button type="button" onClick={useSample}>{t('codec.example')}<ChevronRight /></button>}
            </div>
          ) : (
            <>
              {image && <div className="co-preview">
                <img src={image} alt={t('codec.image')} onError={() => setFileError(t('codec.fileError'))} />
                <a href={image} download={'image.' + image.slice(11, image.indexOf(';')).replace('x-icon', 'ico')}>
                  <Download />{t('common.save')}
                </a>
              </div>}
              {rows.map((item, i) => {
                const long = item.value.length > 160 || item.value.includes('\n');
                return (
                  <div className="co-row" data-long={long} key={item.label}>
                    <span className="co-label">{label(item.label)}</span>
                    <code dir="auto">{item.value.length > 4000 ? item.value.slice(0, 4000) + '…' : item.value}</code>
                    <button className="co-copy" type="button" onClick={() => void copy(i)}
                      title={t('common.copy') + ' · Alt+' + (i + 1)}
                      aria-label={t('common.copy') + ' ' + label(item.label)}>
                      <span>{copied === i ? t('common.done') : 'Alt+' + (i + 1)}</span>
                      {copied === i ? <Check /> : <Copy />}
                    </button>
                  </div>
                );
              })}
            </>
          )}
      </div>
      </>}
      <footer className="co-footer">
        <label><input type="checkbox" checked={history.record} onChange={history.toggle} />{t('codec.record')}</label>
        <span>{tool === 'qr' ? t('codec.qrPrivacy') : tool !== 'json' && rows.some(item => item.value.length > 4000)
          ? t('codec.truncated') : t('codec.localOnly')}</span>
      </footer>
      {editingMenu && (
        <div className="co-shade" onClick={e => { if (e.target === e.currentTarget) dismiss(); }}>
          <aside className="co-drawer co-menu-drawer" role="dialog" aria-label={t('toolSettings.menu')}>
            <div className="co-drawer-head">
              <IconButton label={t('common.close')} onClick={dismiss}><ArrowLeft /></IconButton>
              <strong>{t('toolSettings.menu')}</strong>
              <button type="button" className="co-link" onClick={dismiss}>{t('common.done')}</button>
            </div>
            <div className="co-list"><CodecMenuEditor /></div>
          </aside>
        </div>
      )}
      {drawer && (
        <div className="co-shade" onClick={e => { if (e.target === e.currentTarget) toggleDrawer(); }}>
          <aside className="co-drawer" aria-label={t('codec.history')}>
            <div className="co-drawer-head">
              <IconButton label={t('common.close')} onClick={toggleDrawer}><ArrowLeft /></IconButton>
              <strong>{t('codec.history')}</strong>
              {!!history.items.length && <button type="button" className="co-link" onClick={() => {
                if (confirmClear) history.remove('clear');
                setConfirmClear(!confirmClear);
              }}>{confirmClear ? t('common.confirm') : t('common.clear')}</button>}
            </div>
            <div className="co-list">
              {!history.items.length && <div className="co-blank"><History />{t('common.empty')}</div>}
              {history.items.map((item) => (
                <div className="co-entry" key={item.id}>
                  <button type="button" onClick={() => {
                    if (!visible.includes(item.tool)) {
                      toast(t('toolSettings.hidden'));
                      return;
                    }
                    void history.restore(item.id).then(value => {
                      if (!value) throw Error('missing');
                      replace(value);
                      setDrawer(false);
                      focus();
                    }).catch(() => toast.error(t('codec.invalid')));
                  }}>
                    <div><strong>{t(`codec.${item.tool}`)} {['base64', 'unicode', 'url'].includes(item.tool) ?
                      (item.decode ? t('codec.decode') : t('codec.encode')) : ''}</strong>
                      <time>{new Date(item.at).toLocaleString()}</time>
                    </div>
                    <p>{item.title}</p>
                  </button>
                  <IconButton label={t('common.delete')} onClick={() => history.remove(item.id)}><Trash2 /></IconButton>
                </div>
              ))}
            </div>
            <small>{t('codec.retention')}</small>
          </aside>
        </div>
      )}
      {host && <host.Frame maximized={maximized} onState={onState} />}
      {!embedded && <AppToaster theme="system" surface="search" />}
    </main>
  );
}
