/* ─────────────────────────────────────────────────────────────────────────────
 * ScratchpadPage.tsx — 计算稿纸 (Multi-line live calculator scratchpad)
 *
 * 纯前端零依赖实现：复用 search/calculatorEngine 的零 eval 递归下降求值器，
 * 不注册任何原生插件、不发起任何 IPC，所有数据仅保存在本机 localStorage。
 * ───────────────────────────────────────────────────────────────────────────── */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Eraser, History, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, CodeBadge } from '../components/UIKit';
import {
  MAX_SHEETS,
  appendHistoryEntry,
  carryValueToNextLine,
  clearHistory,
  clearSheetLines,
  createHistoryEntry,
  createInitialState,
  createSheet,
  evaluateLine,
  insertLineAfter,
  readHistoryFrom,
  readScratchpadFrom,
  removeHistoryEntry,
  removeLineAt,
  renameSheet,
  updateLineAt,
  writeHistoryTo,
  writeScratchpadTo,
  type ScratchpadHistoryEntry,
  type ScratchpadSheet,
  type ScratchpadState,
} from '../calculator/scratchpadModel';
import './ScratchpadPage.css';

const AUTOSAVE_DEBOUNCE_MS = 250;
/** 历史面板默认展示的最多条数，避免长列表拖慢渲染 */
const HISTORY_VISIBLE_LIMIT = 50;

type CopyTarget = { sheetId: string; lineId: string };

const getStorage = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

export const ScratchpadPage: FC = () => {
  const { t } = useTranslation();

  const [state, setState] = useState<ScratchpadState>(() => {
    const restored = readScratchpadFrom(getStorage());
    return restored ?? createInitialState('');
  });
  const [openNoteLineId, setOpenNoteLineId] = useState<string | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<CopyTarget | null>(null);
  const [history, setHistory] = useState<ScratchpadHistoryEntry[]>(() => readHistoryFrom(getStorage()));
  const [historyOpen, setHistoryOpen] = useState(false);
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const inputWrappers = useRef<Map<string, HTMLDivElement>>(new Map());
  const pendingFocusId = useRef<string | null>(null);
  const latestState = useRef(state);
  const latestHistory = useRef(history);

  useEffect(() => {
    latestState.current = state;
  }, [state]);

  useEffect(() => {
    latestHistory.current = history;
  }, [history]);

  const activeSheet = useMemo<ScratchpadSheet>(() => {
    const found = state.sheets.find((sheet) => sheet.id === state.activeSheetId);
    return found ?? state.sheets[0];
  }, [state]);

  // 自动保存：输入停止 250ms 后落盘，避免每次按键都触发同步写
  useEffect(() => {
    const handle = window.setTimeout(() => {
      writeScratchpadTo(getStorage(), state);
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [state]);

  // 历史记录立即落盘：条目数量有限且写入频率低（仅确认行时触发）
  useEffect(() => {
    writeHistoryTo(getStorage(), history);
  }, [history]);

  // 卸载前立即落盘，杜绝切换页面丢失最后一批输入
  useEffect(() => () => {
    writeScratchpadTo(getStorage(), latestState.current);
    writeHistoryTo(getStorage(), latestHistory.current);
  }, []);

  const focusLineInput = useCallback((lineId: string) => {
    const input = inputRefs.current.get(lineId);
    if (!input) return;
    input.focus();
    const end = input.value.length;
    input.setSelectionRange(end, end);
    inputWrappers.current.get(lineId)?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  // 焦点恢复：插入/删除行后把光标交还给目标行的输入框末尾
  useEffect(() => {
    const lineId = pendingFocusId.current;
    if (!lineId) return;
    pendingFocusId.current = null;
    focusLineInput(lineId);
  }, [state, focusLineInput]);

  useEffect(() => {
    if (!copiedTarget) return undefined;
    const handle = window.setTimeout(() => setCopiedTarget(null), 1400);
    return () => window.clearTimeout(handle);
  }, [copiedTarget]);

  // ── 稿纸级操作 ──────────────────────────────────────────────────────────────

  const updateActiveSheet = useCallback(
    (mutate: (sheet: ScratchpadSheet) => ScratchpadSheet) => {
      setState((prev) => ({
        ...prev,
        sheets: prev.sheets.map((sheet) =>
          sheet.id === prev.activeSheetId ? { ...mutate(sheet), updatedAt: Date.now() } : sheet,
        ),
      }));
    },
    [],
  );

  const addSheet = useCallback(() => {
    setState((prev) => {
      if (prev.sheets.length >= MAX_SHEETS) return prev;
      const sheet = createSheet('');
      return { ...prev, activeSheetId: sheet.id, sheets: [sheet, ...prev.sheets] };
    });
  }, []);

  const selectSheet = useCallback((sheetId: string) => {
    setState((prev) => ({ ...prev, activeSheetId: sheetId }));
  }, []);

  const deleteActiveSheet = useCallback(() => {
    setState((prev) => {
      const remaining = prev.sheets.filter((sheet) => sheet.id !== prev.activeSheetId);
      if (remaining.length === 0) {
        const sheet = createSheet('');
        return { ...prev, activeSheetId: sheet.id, sheets: [sheet] };
      }
      return { ...prev, activeSheetId: remaining[0].id, sheets: remaining };
    });
    setOpenNoteLineId(null);
  }, []);

  const clearActiveSheet = useCallback(() => {
    updateActiveSheet((sheet) => clearSheetLines(sheet));
    setOpenNoteLineId(null);
  }, [updateActiveSheet]);

  const renameActiveSheet = useCallback(
    (name: string) => {
      updateActiveSheet((sheet) => renameSheet(sheet, name));
    },
    [updateActiveSheet],
  );

  // ── 行级操作 ────────────────────────────────────────────────────────────────

  const setLineInput = useCallback(
    (index: number, input: string) => {
      updateActiveSheet((sheet) => ({
        ...sheet,
        lines: updateLineAt(sheet.lines, index, { input }),
      }));
    },
    [updateActiveSheet],
  );

  const setLineNote = useCallback(
    (index: number, note: string) => {
      updateActiveSheet((sheet) => ({
        ...sheet,
        lines: updateLineAt(sheet.lines, index, { note }),
      }));
    },
    [updateActiveSheet],
  );

  /** 把一行已算出结果的内容记入历史（无结果的行不留痕） */
  const commitHistory = useCallback((sheetName: string, line: { input: string; note: string }) => {
    const result = evaluateLine(line.input);
    if (!result) return;
    setHistory((prev) =>
      appendHistoryEntry(
        prev,
        createHistoryEntry({
          expression: result.expression,
          displayValue: result.displayValue,
          copyValue: result.copyValue,
          note: line.note,
          sheetName,
        }),
      ),
    );
  }, []);

  /** 回车：把当前行结果带入下一行继续计算，与稿纸手算习惯一致 */
  const carryAndInsert = useCallback(
    (index: number) => {
      const sheet = state.sheets.find((item) => item.id === state.activeSheetId);
      if (!sheet) return;
      const current = sheet.lines[index];
      if (!current) return;
      const carry = carryValueToNextLine(evaluateLine(current.input));
      const nextLines = insertLineAfter(sheet.lines, index, carry);
      if (nextLines === sheet.lines) return;
      commitHistory(sheet.name, current);
      pendingFocusId.current = nextLines[index + 1]?.id ?? null;
      updateActiveSheet((target) => ({ ...target, lines: nextLines }));
    },
    [state.activeSheetId, state.sheets, updateActiveSheet, commitHistory],
  );

  const addLineAtEnd = useCallback(() => {
    const sheet = state.sheets.find((item) => item.id === state.activeSheetId);
    if (!sheet) return;
    const lastIndex = sheet.lines.length - 1;
    const lastLine = sheet.lines[lastIndex];
    const carry = carryValueToNextLine(evaluateLine(lastLine?.input ?? ''));
    const nextLines = insertLineAfter(sheet.lines, lastIndex, carry);
    if (nextLines === sheet.lines) return;
    if (lastLine) commitHistory(sheet.name, lastLine);
    pendingFocusId.current = nextLines[lastIndex + 1]?.id ?? null;
    updateActiveSheet((target) => ({ ...target, lines: nextLines }));
  }, [state.activeSheetId, state.sheets, updateActiveSheet, commitHistory]);

  const removeLine = useCallback(
    (index: number) => {
      const sheet = state.sheets.find((item) => item.id === state.activeSheetId);
      if (!sheet) return;
      const { lines: nextLines, focusIndex } = removeLineAt(sheet.lines, index);
      pendingFocusId.current = nextLines[focusIndex]?.id ?? null;
      updateActiveSheet((target) => ({ ...target, lines: nextLines }));
      setOpenNoteLineId(null);
    },
    [state.activeSheetId, state.sheets, updateActiveSheet],
  );

  const focusLine = useCallback(
    (index: number) => {
      const sheet = state.sheets.find((item) => item.id === state.activeSheetId);
      const target = sheet?.lines[index];
      if (!target) return;
      focusLineInput(target.id);
    },
    [state.activeSheetId, state.sheets, focusLineInput],
  );

  const copyValue = useCallback(
    async (value: string, sheetId: string, lineId: string) => {
      if (!value) return;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(value);
        } else {
          return;
        }
      } catch {
        toast.error(t('calculator.copyFailed', 'Could not copy to clipboard'));
        return;
      }
      setCopiedTarget({ sheetId, lineId });
      toast.success(t('calculator.copied', 'Copied to clipboard'));
    },
    [t],
  );

  const toggleNote = useCallback((lineId: string) => {
    setOpenNoteLineId((prev) => (prev === lineId ? null : lineId));
  }, []);

  // ── 历史记录操作 ────────────────────────────────────────────────────────────

  const removeHistory = useCallback((id: string) => {
    setHistory((prev) => removeHistoryEntry(prev, id));
  }, []);

  const clearAllHistory = useCallback(() => {
    setHistory(clearHistory());
  }, []);

  /** 把历史结果填回当前稿纸末尾（新增一行，不覆盖已有内容） */
  const restoreHistoryEntry = useCallback(
    (entry: ScratchpadHistoryEntry) => {
      setState((prev) => {
        const sheet = prev.sheets.find((item) => item.id === prev.activeSheetId);
        if (!sheet) return prev;
        const nextLines = insertLineAfter(sheet.lines, sheet.lines.length - 1, entry.copyValue);
        if (nextLines === sheet.lines) return prev;
        pendingFocusId.current = nextLines[nextLines.length - 1]?.id ?? null;
        return {
          ...prev,
          sheets: prev.sheets.map((item) =>
            item.id === sheet.id ? { ...item, lines: nextLines, updatedAt: Date.now() } : item,
          ),
        };
      });
      toast.success(t('calculator.historyRestore', 'Insert into sheet'));
    },
    [t],
  );

  // ── 键盘处理 ────────────────────────────────────────────────────────────────

  const handleLineKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>, index: number) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      const hasMod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (hasMod && !event.altKey && !event.shiftKey) {
        if (key === 'b') {
          event.preventDefault();
          const line = activeSheet.lines[index];
          if (line) toggleNote(line.id);
          return;
        }
        if (key === 'n') {
          event.preventDefault();
          addSheet();
          return;
        }
        // Ctrl+R 在关闭 DevTools 的生产构建下会被 WebView2 原生吞没，故同时支持 Alt+R
        if (key === 'r') {
          event.preventDefault();
          clearActiveSheet();
          return;
        }
        if (key === 'c') {
          const input = event.currentTarget;
          const hasSelection = input.selectionStart !== input.selectionEnd;
          if (hasSelection) return;
          const line = activeSheet.lines[index];
          const result = line ? evaluateLine(line.input) : null;
          if (!result) return;
          event.preventDefault();
          void copyValue(result.copyValue, activeSheet.id, line.id);
          return;
        }
        return;
      }

      if (event.altKey && !event.ctrlKey && !event.shiftKey && key === 'r') {
        event.preventDefault();
        clearActiveSheet();
        return;
      }

      if (event.key === 'Enter') {
        event.preventDefault();
        carryAndInsert(index);
        return;
      }

      if (event.key === 'ArrowUp') {
        if (index === 0) return;
        const input = event.currentTarget;
        if (input.selectionStart !== 0 || input.selectionEnd !== 0) return;
        event.preventDefault();
        focusLine(index - 1);
        return;
      }

      if (event.key === 'ArrowDown') {
        if (index >= activeSheet.lines.length - 1) return;
        const input = event.currentTarget;
        const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
        if (!atEnd) return;
        event.preventDefault();
        focusLine(index + 1);
        return;
      }

      if (event.key === 'Backspace') {
        const line = activeSheet.lines[index];
        if (!line || line.input !== '' || line.note !== '') return;
        if (activeSheet.lines.length <= 1) return;
        event.preventDefault();
        removeLine(index);
      }
    },
    [
      activeSheet,
      addSheet,
      carryAndInsert,
      clearActiveSheet,
      copyValue,
      focusLine,
      removeLine,
      toggleNote,
    ],
  );

  const sheetLabel = (sheet: ScratchpadSheet, index: number) =>
    sheet.name || t('calculator.sheetUntitled', { index: index + 1, defaultValue: 'Sheet {{index}}' });

  return (
    <div className="calc-pad-page">
      <Card className="calc-pad-sheets-card">
        <div className="calc-pad-sheet-bar" role="tablist" aria-label={t('calculator.sheetsAria', 'Scratchpad sheets')}>
          {state.sheets.map((sheet, index) => {
            const isActive = sheet.id === activeSheet.id;
            return (
              <button
                key={sheet.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`calc-pad-sheet-chip ${isActive ? 'calc-pad-sheet-chip--active' : ''}`}
                onClick={() => selectSheet(sheet.id)}
                title={sheetLabel(sheet, index)}
              >
                <span className="calc-pad-sheet-chip__name">{sheetLabel(sheet, index)}</span>
                <span className="calc-pad-sheet-chip__count">{sheet.lines.length}</span>
              </button>
            );
          })}
          <button
            type="button"
            className="calc-pad-sheet-add"
            onClick={addSheet}
            disabled={state.sheets.length >= MAX_SHEETS}
            title={t('calculator.newSheetTip', 'New sheet (Ctrl+N)')}
            aria-label={t('calculator.newSheetTip', 'New sheet (Ctrl+N)')}
          >
            <Plus size={14} aria-hidden="true" />
            <span>{t('calculator.newSheet', 'New sheet')}</span>
          </button>
        </div>

        <div className="calc-pad-sheet-tools">
          <input
            type="text"
            className="calc-pad-sheet-name"
            value={activeSheet.name}
            onChange={(event) => renameActiveSheet(event.target.value)}
            placeholder={t('calculator.sheetNamePlaceholder', 'Name this sheet')}
            aria-label={t('calculator.sheetNameAria', 'Current sheet name')}
            maxLength={64}
            spellCheck={false}
          />
          <div className="calc-pad-sheet-actions">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setHistoryOpen((prev) => !prev)}
              aria-expanded={historyOpen}
              title={t('calculator.historyTitle', 'Calculation history')}
            >
              <History size={14} aria-hidden="true" />
              <span>{t('calculator.historyTitle', 'Calculation history')}</span>
              {history.length > 0 && (
                <span className="calc-pad-history-badge">{history.length}</span>
              )}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={clearActiveSheet}
              title={t('calculator.clearTip', 'Clear this sheet (Ctrl+R / Alt+R)')}
            >
              <Eraser size={14} aria-hidden="true" />
              <span>{t('calculator.clear', 'Clear')}</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={deleteActiveSheet}
              title={t('calculator.deleteSheetTip', 'Delete this sheet')}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>{t('calculator.deleteSheet', 'Delete sheet')}</span>
            </Button>
          </div>
        </div>
        {activeSheet.lines.length === 1 && activeSheet.lines[0].input === '' && activeSheet.lines[0].note === '' && (
          <span className="calc-pad-hint">
            {t('calculator.startHint', 'Type an expression — results update as you type')}
          </span>
        )}
      </Card>

      <Card className="calc-pad-lines-card">
        <div className="calc-pad-lines">
          {activeSheet.lines.map((line, index) => {
            const result = evaluateLine(line.input);
            const noteVisible = openNoteLineId === line.id || line.note !== '';
            const isCopied = copiedTarget?.sheetId === activeSheet.id && copiedTarget.lineId === line.id;
            return (
              <div
                key={line.id}
                className="calc-pad-line"
                ref={(element) => {
                  if (element) inputWrappers.current.set(line.id, element);
                  else inputWrappers.current.delete(line.id);
                }}
              >
                <span className="calc-pad-index" aria-hidden="true">{index + 1}</span>
                <div className="calc-pad-main">
                  <input
                    ref={(element) => {
                      if (element) inputRefs.current.set(line.id, element);
                      else inputRefs.current.delete(line.id);
                    }}
                    type="text"
                    className="calc-pad-input"
                    value={line.input}
                    onChange={(event) => setLineInput(index, event.target.value)}
                    onKeyDown={(event) => handleLineKeyDown(event, index)}
                    placeholder={t('calculator.linePlaceholder', 'Enter an expression, e.g. 12 * 36 + 8')}
                    aria-label={t('calculator.lineAria', { index: index + 1, defaultValue: 'Line {{index}} expression' })}
                    spellCheck={false}
                    autoComplete="off"
                  />
                  {noteVisible && (
                    <textarea
                      className="calc-pad-note"
                      value={line.note}
                      onChange={(event) => setLineNote(index, event.target.value)}
                      placeholder={t('calculator.notePlaceholder', 'Note for this line')}
                      aria-label={t('calculator.noteAria', { index: index + 1, defaultValue: 'Line {{index}} note' })}
                      rows={1}
                      spellCheck={false}
                    />
                  )}
                </div>
                <div className="calc-pad-result">
                  {result ? (
                    <button
                      type="button"
                      className={`calc-pad-result-value ${isCopied ? 'calc-pad-result-value--copied' : ''}`}
                      onClick={() => void copyValue(result.copyValue, activeSheet.id, line.id)}
                      title={t('calculator.copyResultTip', 'Click to copy the result')}
                    >
                      <span className="calc-pad-equals" aria-hidden="true">=</span>
                      <span className="calc-pad-value">{result.displayValue}</span>
                      <span className="calc-pad-copy-icon" aria-hidden="true">
                        {isCopied ? <Check size={13} /> : <Copy size={13} />}
                      </span>
                    </button>
                  ) : (
                    line.input.trim() !== '' && (
                      <span className="calc-pad-invalid" title={t('calculator.invalidTip', 'This line is not a valid expression')}>
                        {t('calculator.invalid', 'Invalid')}
                      </span>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <button type="button" className="calc-pad-add-line" onClick={addLineAtEnd}>
          <Plus size={14} aria-hidden="true" />
          <span>{t('calculator.addLine', 'Add line')}</span>
        </button>

        <div className="calc-pad-footer">
          <div className="calc-pad-shortcuts">
            <CodeBadge variant="muted">Enter</CodeBadge>
            <span>{t('calculator.hintEnter', 'Carry the result to the next line')}</span>
            <CodeBadge variant="muted">Ctrl+B</CodeBadge>
            <span>{t('calculator.hintNote', 'Toggle a note')}</span>
            <CodeBadge variant="muted">Ctrl+C</CodeBadge>
            <span>{t('calculator.hintCopy', 'Copy the result')}</span>
            <CodeBadge variant="muted">Ctrl+N</CodeBadge>
            <span>{t('calculator.hintNew', 'New sheet')}</span>
            <CodeBadge variant="muted">Ctrl+R</CodeBadge>
            <span>{t('calculator.hintClear', 'Clear this sheet')}</span>
          </div>
          <span className="calc-pad-autosave" role="status">
            {t('calculator.autoSaved', 'Saved automatically on this device')}
          </span>
        </div>
      </Card>

      {historyOpen && (
        <Card
          className="calc-pad-history-card"
          title={t('calculator.historyTitle', 'Calculation history')}
          subtitle={t('calculator.historyCount', {
            count: history.length,
            defaultValue: '{{count}} records',
          })}
          headerAction={
            history.length > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={clearAllHistory}
                title={t('calculator.historyClearTip', 'Clear all calculation history')}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>{t('calculator.historyClear', 'Clear history')}</span>
              </Button>
            ) : undefined
          }
        >
          {history.length === 0 ? (
            <p className="calc-pad-history-empty">
              {t('calculator.historyEmpty', 'No history yet — press Enter on any line to keep it')}
            </p>
          ) : (
            <ul className="calc-pad-history-list">
              {history.slice(0, HISTORY_VISIBLE_LIMIT).map((entry) => (
                <li key={entry.id} className="calc-pad-history-item">
                  <div className="calc-pad-history-main">
                    <span className="calc-pad-history-expr">{entry.expression}</span>
                    <span className="calc-pad-history-value">
                      <span className="calc-pad-equals" aria-hidden="true">=</span>
                      {entry.displayValue}
                    </span>
                  </div>
                  {entry.note && <span className="calc-pad-history-note">{entry.note}</span>}
                  <div className="calc-pad-history-actions">
                    <button
                      type="button"
                      className="calc-pad-history-icon"
                      onClick={() => restoreHistoryEntry(entry)}
                      title={t('calculator.historyInsertTip', 'Insert this result back into the current sheet')}
                      aria-label={t('calculator.historyInsertTip', 'Insert this result back into the current sheet')}
                    >
                      <Plus size={13} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="calc-pad-history-icon"
                      onClick={() => removeHistory(entry.id)}
                      title={t('calculator.historyDeleteTip', 'Delete this record')}
                      aria-label={t('calculator.historyDeleteTip', 'Delete this record')}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
};
