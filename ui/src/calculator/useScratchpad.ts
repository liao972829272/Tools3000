import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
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
} from './scratchpadModel';

const AUTOSAVE_DEBOUNCE_MS = 250;

type CopyTarget = { sheetId: string; lineId: string };

const getStorage = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

export function useScratchpad(floating = false) {
  const { t } = useTranslation();

  const [state, setState] = useState<ScratchpadState>(() => {
    const restored = readScratchpadFrom(getStorage());
    return restored ?? createInitialState('');
  });
  const [openNoteLineId, setOpenNoteLineId] = useState<string | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<CopyTarget | null>(null);
  const [history, setHistory] = useState<ScratchpadHistoryEntry[]>(() => readHistoryFrom(getStorage()));
  const [historyOpen, setHistoryOpen] = useState(false);
  const inputRefs = useRef<Map<string, HTMLInputElement | HTMLTextAreaElement>>(new Map());
  const inputWrappers = useRef<Map<string, HTMLDivElement>>(new Map());
  const pendingFocusId = useRef<string | null>(null);
  const latestState = useRef(state);

  useEffect(() => {
    latestState.current = state;
  }, [state]);

  const activeSheet = useMemo<ScratchpadSheet>(() => {
    const found = state.sheets.find((sheet) => sheet.id === state.activeSheetId);
    return found ?? state.sheets[0];
  }, [state]);

  // A floating WebView can be suspended as soon as focus changes, before
  // the debounce expires. Commit its edits before returning to the host.
  useLayoutEffect(() => {
    if (floating) {
      if (!writeScratchpadTo(getStorage(), state)) toast.error(t('common.saveFailed'));
      return;
    }
    const handle = window.setTimeout(() => {
      writeScratchpadTo(getStorage(), state);
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [state, floating, t]);

  // 历史记录立即落盘：条目数量有限且写入频率低（仅确认行时触发）
  useLayoutEffect(() => {
    if (!writeHistoryTo(getStorage(), history)) toast.error(t('common.saveFailed'));
  }, [history, t]);

  // 卸载前立即落盘，杜绝切换页面丢失最后一批输入
  useEffect(() => () => {
    if (!floating) writeScratchpadTo(getStorage(), latestState.current);
  }, [floating]);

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
    const cleared = clearSheetLines(activeSheet);
    pendingFocusId.current = cleared.lines[0].id;
    updateActiveSheet(() => cleared);
    setOpenNoteLineId(null);
  }, [activeSheet, updateActiveSheet]);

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
        await navigator.clipboard.writeText(value);
      } catch {
        toast.error(t('calculator.copyFailed', 'Could not copy to clipboard'));
        return;
      }
      setCopiedTarget({ sheetId, lineId });
      toast.success(t('calculator.copied', 'Copied to clipboard'));
    },
    [t],
  );

  // Use the unformatted value for pasting into spreadsheets or another expression.
  const copyLine = useCallback((index: number) => {
    const line = activeSheet.lines[index];
    const result = line ? evaluateLine(line.input) : null;
    if (!result) return false;
    void copyValue(result.copyValue, activeSheet.id, line.id);
    return true;
  }, [activeSheet, copyValue]);

  const appendEmptyLine = useCallback(() => {
    const index = activeSheet.lines.length - 1;
    const last = activeSheet.lines[index];
    if (!last.input && !last.note) {
      focusLineInput(last.id);
      return;
    }
    const lines = insertLineAfter(activeSheet.lines, index);
    if (lines === activeSheet.lines) return;
    commitHistory(activeSheet.name, last);
    pendingFocusId.current = lines[index + 1].id;
    updateActiveSheet((sheet) => ({ ...sheet, lines }));
  }, [activeSheet, commitHistory, focusLineInput, updateActiveSheet]);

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
    (event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>, index: number) => {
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
        if (key === 'c' && copyLine(index)) event.preventDefault();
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
      copyLine,
      focusLine,
      removeLine,
      toggleNote,
    ],
  );

  const sheetLabel = (sheet: ScratchpadSheet, index: number) =>
    sheet.name || t('calculator.sheetUntitled', { index: index + 1, defaultValue: 'Sheet {{index}}' });

  return {
    state, activeSheet, inputRefs, inputWrappers, openNoteLineId, copiedTarget,
    addSheet, selectSheet, deleteActiveSheet, renameActiveSheet, clearActiveSheet,
    setLineInput, setLineNote, handleLineKeyDown, addLineAtEnd, copyValue, sheetLabel,
    history, historyOpen, setHistoryOpen, clearAllHistory, restoreHistoryEntry, removeHistory,
    appendEmptyLine, copyLine, toggleNote, focusLineInput, carryAndInsert, removeLine,
  };
}

export type Scratchpad = ReturnType<typeof useScratchpad>;
