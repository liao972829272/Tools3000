import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check, Delete, EllipsisVertical, FilePlus2, History, Images, LockKeyhole,
  LockKeyholeOpen, Maximize2, Menu, Minimize2, Palette, PencilLine, Plus, Trash2, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { paperTint, tintLabels, tints, usePaperTint } from './config/toolPreferences';
import { AppToaster } from './components/AppToaster';
import { WindowResizeHandles } from './components/WindowResizeHandles';
import { bridgeRequest, useBridgeEvent } from './hooks/useBridge';
import { useAppearance } from './hooks/useAppearance';
import { useScratchpad, type Scratchpad } from './calculator/useScratchpad';
import { evaluateLine, MAX_SHEETS } from './calculator/scratchpadModel';
import { copyLineImage } from './calculator/copyLineImage';
import './ScratchpadApp.css';

function command(method: string, params?: Record<string, unknown>) {
  void bridgeRequest(method, params).catch(console.error);
}

function PaperMark() {
  return (
    <svg className="paper-mark" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="4" fill="currentColor" />
      <path d="M7 24 25 7M7 11h7m-3.5-3.5v7M18 19.5h7M18 24h7"
        stroke="white" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

type Popup = 'options' | 'keypad' | 'colors' | 'clear' | 'delete' | 'clearHistory';

function stamp(time: number) {
  const d = new Date(time);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${two(d.getMonth() + 1)}/${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

function Tool({ label, onClick, children, pressed, disabled, className }: {
  label: string; onClick: () => void; children: ReactNode; pressed?: boolean; disabled?: boolean; className?: string;
}) {
  return (
    <button type="button" title={label} aria-label={label} aria-pressed={pressed} disabled={disabled}
      className={className} onClick={onClick}>{children}</button>
  );
}

function SheetRail({ pad, onClear }: { pad: Scratchpad; onClear: () => void }) {
  const { t } = useTranslation();
  const { activeSheet, state, history, historyOpen, setHistoryOpen } = pad;
  const activeTab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!historyOpen) activeTab.current?.scrollIntoView?.({ block: 'nearest' });
  }, [activeSheet.id, historyOpen]);

  return (
    <aside className="paper-rail" aria-label={t('calculator.sheetsAria')}>
      {historyOpen ? (
        <div className="paper-history">
          <div className="paper-history-title">
            {t('calculator.historyTitle')}
            <Tool label={t('calculator.historyClear')} onClick={onClear} disabled={!history.length}><Trash2 /></Tool>
          </div>
          {!history.length && <p>{t('calculator.historyEmpty')}</p>}
          {history.map((entry) => (
            <div className="paper-history-item" key={entry.id}>
              <button type="button" title={t('calculator.historyInsertTip')} onClick={() => pad.restoreHistoryEntry(entry)}>
                <span>{entry.expression}</span>
                <strong>= {entry.displayValue}</strong>
                {entry.note && <small>{entry.note}</small>}
              </button>
              <Tool label={t('calculator.historyDeleteTip')} onClick={() => pad.removeHistory(entry.id)}><X /></Tool>
            </div>
          ))}
        </div>
      ) : (
        <div className="paper-sheets" role="tablist" aria-orientation="vertical" aria-label={t('calculator.sheetsAria')}>
          {state.sheets.map((sheet, index) => {
            const current = sheet.id === activeSheet.id;
            const date = stamp(sheet.createdAt);
            const name = sheet.name && sheet.name !== 'Scratchpad' ? sheet.name : '';
            return (
              <button key={sheet.id} type="button" role="tab" aria-selected={current}
                ref={current ? activeTab : null} title={pad.sheetLabel(sheet, index)}
                aria-label={pad.sheetLabel(sheet, index) + ' ' + date}
                onClick={() => current ? pad.focusLineInput(sheet.lines.at(-1)!.id) : pad.selectSheet(sheet.id)}>
                <time dir="ltr">{date}</time>
                {name && <span>{name}</span>}
              </button>
            );
          })}
        </div>
      )}
      <div className="paper-rail-bottom">
        <button type="button" className="paper-add" title={t('calculator.newSheetTip')}
          disabled={state.sheets.length >= MAX_SHEETS} onClick={() => { setHistoryOpen(false); pad.addSheet(); }}>
          <Plus /><span>{t('calculator.newSheet')}</span>
        </button>
        <Tool label={historyOpen ? t('calculator.sheetsAria') : t('calculator.historyTitle')}
          pressed={historyOpen} onClick={() => setHistoryOpen(!historyOpen)}>
          {historyOpen ? <History /> : <Menu />}
        </Tool>
      </div>
    </aside>
  );
}

const KEYS = ['(', ')', '%', '⌫', '7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', '.', '=', '+'];

export default function ScratchpadApp() {
  useAppearance();
  const { t } = useTranslation();
  const pad = useScratchpad(true);
  const { activeSheet, focusLineInput, inputRefs, copyLine, setHistoryOpen } = pad;
  const [pinned, setPinned] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [popup, setPopup] = useState<Popup | null>(null);
  const tint = usePaperTint();
  const [focusedId, setFocusedId] = useState('');
  const latestFocus = useRef('');
  const activate = (lineId: string) => {
    // A keyboard event can arrive before React commits the focus highlight.
    latestFocus.current = lineId;
    setFocusedId(lineId);
  };
  const index = activeSheet.lines.findIndex((line) => line.id === focusedId);
  const currentIndex = index < 0 ? activeSheet.lines.length - 1 : index;
  const current = activeSheet.lines[currentIndex];
  const pinLabel = pinned ? t('clipboard.unpinWindow') : t('clipboard.pinWindow');
  const zoomLabel = maximized ? t('window.restore') : t('window.maximize');
  const copyHint = 'Ctrl / Cmd + C · ' + t('calculator.hintCopy');
  const toggle = (value: Popup) => setPopup((prev) => prev === value ? null : value);
  const close = () => { setPopup(null); command('window.close'); };

  useLayoutEffect(() => {
    const inputs = [...inputRefs.current.values()];
    const last = inputs.at(-1);
    last?.focus();
    if (last) last.setSelectionRange(last.value.length, last.value.length);
  }, [activeSheet.id, inputRefs]);

  useBridgeEvent('scratchpad:state', (event: unknown) => {
    const state = event as { pinned: boolean; maximized: boolean; focus: boolean };
    setPinned(state.pinned);
    setMaximized(state.maximized);
    if (state.focus) {
      setPopup(null);
      focusLineInput(current.id);
    }
  });

  useEffect(() => { command('scratchpad.ready'); }, []);

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (popup) { setPopup(null); focusLineInput(current.id); }
        else command('window.close');
        return;
      }
      // The editor handles its own copy shortcut. Respect normal text copying
      // when the user is editing a sheet name or a note.
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
          event.key.toLowerCase() === 'c') {
        const row = activeSheet.lines.findIndex((line) => line.id === latestFocus.current);
        if (copyLine(row < 0 ? currentIndex : row)) event.preventDefault();
      }
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('[data-paper-popup]')) setPopup(null);
    };
    document.addEventListener('keydown', keyDown);
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('keydown', keyDown);
      document.removeEventListener('pointerdown', outside);
    };
  }, [activeSheet.lines, copyLine, current.id, currentIndex, focusLineInput, popup]);

  const pressKey = (key: string) => {
    if (key === '=') { pad.carryAndInsert(currentIndex); return; }
    const input = inputRefs.current.get(current.id);
    if (!input) return;
    const { selectionStart, selectionEnd } = input;
    const from = selectionStart ?? current.input.length;
    const to = selectionEnd ?? from;
    const start = key === '⌫' && from === to ? Math.max(0, from - 1) : from;
    const text = key === '⌫' ? '' : key;
    pad.setLineInput(currentIndex, current.input.slice(0, start) + text + current.input.slice(to));
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(start + text.length, start + text.length);
    });
  };

  const editNote = () => {
    const row = pad.inputWrappers.current.get(current.id);
    if (!current.note && pad.openNoteLineId !== current.id) pad.toggleNote(current.id);
    requestAnimationFrame(() => row?.querySelector<HTMLTextAreaElement>('.paper-note')?.focus());
  };

  const menuAction = (action: () => void) => { setPopup(null); action(); };
  const confirmTitle = popup === 'delete' ? t('calculator.deleteSheet') :
    popup === 'clearHistory' ? t('calculator.historyClear') : t('calculator.hintClear');
  const confirm = () => menuAction(() => {
    if (popup === 'clearHistory') pad.clearAllHistory();
    else if (popup === 'delete') pad.deleteActiveSheet();
    else pad.clearActiveSheet();
  });

  return (
    <main className="paper-window" data-tint={tint}>
      <header className="paper-header"
        onMouseDown={(event) => {
          if (event.button !== 0 || (event.target as Element).closest('input,button,[data-paper-popup]')) return;
          event.preventDefault();
          command('window.dragMove');
        }}
        onDoubleClick={(event) => {
          if (!(event.target as Element).closest('input,button,[data-paper-popup]')) command('window.toggleMaximize');
        }}>
        <div className="paper-caption">
          <PaperMark />
          <h1>{t('nav.calculator')}</h1>
          <Tool label={t('window.close')} onClick={close}><X /></Tool>
        </div>
        <div className="paper-options" data-paper-popup="">
          <Tool label={t('calculator.more')} pressed={popup === 'options'} onClick={() => toggle('options')}>
            <EllipsisVertical />
          </Tool>
          <Tool label={t('calculator.keypad')} className="paper-keypad-toggle" pressed={popup === 'keypad'}
            onClick={() => toggle('keypad')}><PaperMark /></Tool>
        </div>
      </header>
      {!maximized && <WindowResizeHandles showMaximizedCheck={false} />}
      <section className="paper-body" aria-label={pad.sheetLabel(activeSheet, pad.state.sheets.indexOf(activeSheet))}>
        <div className="paper-lines">
          {activeSheet.lines.map((line, i) => {
            const result = evaluateLine(line.input);
            const selected = current.id === line.id;
            const copied = pad.copiedTarget?.sheetId === activeSheet.id && pad.copiedTarget.lineId === line.id;
            const hasNote = pad.openNoteLineId === line.id || line.note !== '';
            return (
              <div className="paper-line" key={line.id} data-active={selected}
                ref={(el) => { if (el) pad.inputWrappers.current.set(line.id, el); else pad.inputWrappers.current.delete(line.id); }}
                onFocus={() => activate(line.id)}
                onClick={(event) => {
                  if (!(event.target as Element).closest('textarea,button')) focusLineInput(line.id);
                }}>
                <div className="paper-formula" dir="ltr">
                  <span aria-hidden="true">{line.input + ' '}</span>
                  <textarea className="calc-pad-input" rows={1} spellCheck={false} autoComplete="off"
                    ref={(el) => { if (el) inputRefs.current.set(line.id, el); else inputRefs.current.delete(line.id); }}
                    value={line.input}
                    placeholder={t('calculator.formula')}
                    aria-label={t('calculator.lineAria', { index: i + 1, defaultValue: 'Line {{index}} expression' })}
                    onChange={(event) => pad.setLineInput(i, event.target.value.replace(/[\r\n]+/g, ' '))}
                    onKeyDown={(event) => pad.handleLineKeyDown(event, i)} />
                </div>
                {result ? (
                  <button className="paper-result" type="button" dir="ltr" title={copyHint}
                    onClick={() => { activate(line.id); void pad.copyValue(result.copyValue, activeSheet.id, line.id); }}>
                    <span className="paper-equal" aria-hidden="true">{copied ? <Check /> : '='}</span>
                    <span className="paper-value">{result.displayValue}</span>
                  </button>
                ) : (
                  <div className="paper-result" dir="ltr">
                    <span className="paper-equal" aria-hidden="true">=</span>
                    {line.input.trim() && <small title={t('calculator.invalidTip')}>{t('calculator.invalid')}</small>}
                  </div>
                )}
                {hasNote && (
                  <div className="paper-note-wrap">
                    <span aria-hidden="true">{line.note || t('calculator.notePlaceholder')}</span>
                    <textarea className="paper-note" rows={1} cols={1} aria-label={t('calculator.noteAria', { index: i + 1 })}
                      placeholder={t('calculator.notePlaceholder')} value={line.note}
                      onChange={(event) => pad.setLineNote(i, event.target.value)}
                      onBlur={() => { if (!line.note && pad.openNoteLineId === line.id) pad.toggleNote(line.id); }} />
                  </div>
                )}
              </div>
            );
          })}
          <button type="button" className="paper-space" aria-label={t('calculator.addLine')}
            onClick={pad.appendEmptyLine}><Plus size={18} /></button>
        </div>
        <div className="paper-tools" role="toolbar" aria-label={t('nav.calculator')}>
          <div data-paper-popup="">
            <Tool label={t('general.theme')} pressed={popup === 'colors'} onClick={() => toggle('colors')}><Palette /></Tool>
            {popup === 'colors' && (
              <div className="paper-pop paper-colors">
                {tints.map((tintName) => {
                  const label = t(tintLabels[tintName]);
                  return <button type="button" key={tintName} data-tint={tintName} title={label} aria-label={label}
                    aria-pressed={tintName === tint} onClick={() => menuAction(() => {
                      if (!paperTint.write(tintName)) toast.error(t('common.saveFailed'));
                    })}>{tintName === tint && <Check />}</button>;
                })}
              </div>
            )}
          </div>
          <Tool label={pinLabel} pressed={pinned} onClick={() => command('scratchpad.pin', { pinned: !pinned })}>
            {pinned ? <LockKeyhole /> : <LockKeyholeOpen />}
          </Tool>
          <Tool label={t('calculator.hintClear')} onClick={() => toggle('clear')}><Trash2 /></Tool>
          <Tool label={t('calculator.hintNote')} onClick={editNote}><PencilLine /></Tool>
          <Tool label={t('calculator.copyLineImage')} disabled={!current.input.trim()} onClick={() => {
            void copyLineImage(current).then(() => toast.success(t('history.copySuccess')))
              .catch(() => toast.error(t('history.copyFailed')));
          }}><Images /></Tool>
        </div>
      </section>
      <SheetRail pad={pad} onClear={() => setPopup('clearHistory')} />

      {popup === 'keypad' && (
        <div data-paper-popup="" className="paper-pop paper-keys" role="group" aria-label={t('calculator.keypad')}>
          {KEYS.map((key) => <button type="button" key={key} data-key={key}
            onMouseDown={(event) => event.preventDefault()} onClick={() => pressKey(key)}>
            {key === '⌫' ? <Delete aria-label={t('common.delete')} /> : key}
          </button>)}
        </div>
      )}
      {popup === 'options' && (
        <div data-paper-popup="" className="paper-pop paper-menu">
          <input className="paper-name" key={activeSheet.id}
            placeholder={t('calculator.sheetNamePlaceholder')} aria-label={t('calculator.sheetNameAria')}
            defaultValue={activeSheet.name} spellCheck={false} maxLength={64}
            onBlur={(event) => pad.renameActiveSheet(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.currentTarget.blur();
                setPopup(null);
                focusLineInput(current.id);
              }
            }} />
          <button type="button" onClick={() => menuAction(() => command('window.toggleMaximize'))}>
            {maximized ? <Minimize2 /> : <Maximize2 />}{zoomLabel}
          </button>
          <button type="button" disabled={!evaluateLine(current.input)} onClick={() => menuAction(() => copyLine(currentIndex))}>
            <span>=</span>{t('calculator.hintCopy')}<kbd>Ctrl / Cmd + C</kbd>
          </button>
          <button type="button" onClick={() => menuAction(pad.appendEmptyLine)}>
            <Plus />{t('calculator.addLine')}
          </button>
          <button type="button" onClick={() => menuAction(() => setHistoryOpen((open) => !open))}>
            {pad.historyOpen ? <FilePlus2 /> : <History />}
            {pad.historyOpen ? t('calculator.sheetsAria') : t('calculator.historyTitle')}
          </button>
          <button type="button" onClick={() => setPopup('delete')}><Trash2 />{t('calculator.deleteSheet')}</button>
        </div>
      )}
      {(popup === 'clear' || popup === 'delete' || popup === 'clearHistory') && (
        <div className="paper-confirm">
          <div data-paper-popup="" role="dialog" aria-label={confirmTitle} className="paper-pop">
            <strong>{confirmTitle}</strong>
            <button type="button" onClick={() => setPopup(null)}>{t('common.cancel')}</button>
            <button type="button" onClick={confirm}>{t('common.confirm')}</button>
          </div>
        </div>
      )}
      <AppToaster theme="system" surface="search" />
    </main>
  );
}
