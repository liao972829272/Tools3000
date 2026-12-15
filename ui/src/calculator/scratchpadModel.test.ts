import { describe, expect, it, vi } from 'vitest';
import {
  MAX_HISTORY_ENTRIES,
  MAX_LINES_PER_SHEET,
  MAX_SHEETS,
  SCRATCHPAD_HISTORY_STORAGE_KEY,
  SCRATCHPAD_STORAGE_KEY,
  appendHistoryEntry,
  carryValueToNextLine,
  clearHistory,
  clearSheetLines,
  createHistoryEntry,
  createInitialState,
  createLine,
  createSheet,
  evaluateLine,
  insertLineAfter,
  parseHistoryState,
  parseScratchpadState,
  readHistoryFrom,
  readScratchpadFrom,
  removeHistoryEntry,
  removeLineAt,
  renameSheet,
  serializeHistoryState,
  serializeScratchpadState,
  updateLineAt,
  writeHistoryTo,
  writeScratchpadTo,
} from './scratchpadModel';

function makeStorage(seed: Record<string, string> = {}) {
  const store = new Map(Object.entries(seed));
  return {
    getItem: vi.fn((key: string) => (store.has(key) ? (store.get(key) as string) : null)),
    setItem: vi.fn((key: string, value: string) => {
      store.set(key, value);
    }),
    dump: () => Object.fromEntries(store.entries()),
  };
}

describe('scratchpadModel evaluateLine', () => {
  it.each([
    ['55+88+7689*543', '4,175,270'],
    ['4270-55+855+5525+88+66+4556+3.25*9825-5875/5+85+5369.55+83.45', '51,599.25'],
    ['2^5+888+99x878.467', '87,888.233'],
    ['10X12', '120'],
    ['0x10+1', '17'],
    ['(2+3) x 4', '20'],
  ])('displays %s with correct grouping', (formula, value) => {
    expect(evaluateLine(formula)?.displayValue).toBe(value);
  });

  it('evaluates arithmetic exactly like the search calculator', () => {
    expect(evaluateLine('23*5+5')?.copyValue).toBe('120');
    expect(evaluateLine('0.1 + 0.2')?.copyValue).toBe('0.3');
    expect(evaluateLine('2^3^2')?.copyValue).toBe('512');
    expect(evaluateLine('200 + 15%')?.copyValue).toBe('230');
    expect(evaluateLine('sqrt(144) + pow(2, 3)')?.copyValue).toBe('20');
  });

  it('supports unit and radix conversions', () => {
    expect(evaluateLine('1024mb to gb')?.displayValue).toBe('1 GB');
    expect(evaluateLine('37c to f')?.displayValue).toBe('98.6 °F');
    expect(evaluateLine('255 to hex')?.copyValue).toBe('0xFF');
  });

  it('treats dates and standalone numbers as expressions in scratchpad mode', () => {
    // 文件搜索必须沉默的输入，在稿纸里是普通算式
    expect(evaluateLine('2026-12-03')?.copyValue).toBe('2011');
    expect(evaluateLine('2026')?.copyValue).toBe('2026');
    expect(evaluateLine('42')?.copyValue).toBe('42');
  });

  it('still rejects wildcards, scope operators, paths and blank input', () => {
    expect(evaluateLine('')).toBeNull();
    expect(evaluateLine('   ')).toBeNull();
    expect(evaluateLine('*.pdf')).toBeNull();
    expect(evaluateLine('2*3.txt')).toBeNull();
    expect(evaluateLine('ext:*.md')).toBeNull();
    expect(evaluateLine('content:23*5')).toBeNull();
    expect(evaluateLine('C:\\Users\\a')).toBeNull();
  });

  it('returns null for division by zero and unknown identifiers', () => {
    expect(evaluateLine('10/0')).toBeNull();
    expect(evaluateLine('foo(1)')).toBeNull();
  });
});

describe('scratchpadModel carryValueToNextLine', () => {
  it('carries the clean copy value and nothing when there is no result', () => {
    expect(carryValueToNextLine(evaluateLine('12*36'))).toBe('432');
    expect(carryValueToNextLine(null)).toBe('');
  });
});

describe('scratchpadModel line mutations', () => {
  it('updates only the targeted line and ignores out-of-range indexes', () => {
    const lines = [createLine('1+1'), createLine('2+2')];
    const updated = updateLineAt(lines, 1, { input: '3+3', note: 'note' });
    expect(updated[0].input).toBe('1+1');
    expect(updated[1]).toMatchObject({ input: '3+3', note: 'note' });
    expect(updateLineAt(lines, 9, { input: 'x' })).toBe(lines);
    expect(updateLineAt(lines, -1, { input: 'x' })).toBe(lines);
  });

  it('inserts after the given index and clamps to the array end', () => {
    const lines = [createLine('a'), createLine('b')];
    const inserted = insertLineAfter(lines, 0, 'carried');
    expect(inserted).toHaveLength(3);
    expect(inserted[1].input).toBe('carried');
    expect(insertLineAfter(lines, 99, 'tail')).toHaveLength(3);
  });

  it('refuses to grow a sheet past the line cap', () => {
    const lines = Array.from({ length: MAX_LINES_PER_SHEET }, () => createLine());
    expect(insertLineAfter(lines, 0)).toBe(lines);
  });

  it('keeps at least one line when removing and reports the focus index', () => {
    const lines = [createLine('a'), createLine('b'), createLine('c')];
    const removed = removeLineAt(lines, 1);
    expect(removed.lines.map((l) => l.input)).toEqual(['a', 'c']);
    expect(removed.focusIndex).toBe(0);

    const single = removeLineAt([createLine('only')], 0);
    expect(single.lines).toHaveLength(1);
    expect(single.lines[0].input).toBe('');
    expect(single.focusIndex).toBe(0);
  });

  it('clears lines and renames sheets', () => {
    const sheet = createSheet('Work');
    sheet.lines = [createLine('1+1'), createLine('2+2')];
    const cleared = clearSheetLines(sheet);
    expect(cleared.lines).toHaveLength(1);
    expect(cleared.lines[0].input).toBe('');

    expect(renameSheet(sheet, '  Budget  ').name).toBe('Budget');
    expect(renameSheet(sheet, '   ').name).toBe('Work');
  });
});

describe('scratchpadModel persistence', () => {
  it('round-trips state through serialize and parse', () => {
    const state = createInitialState('Demo');
    state.sheets[0].lines = [createLine('1+1', 'note')];
    const parsed = parseScratchpadState(serializeScratchpadState(state));
    expect(parsed).not.toBeNull();
    expect(parsed?.activeSheetId).toBe(state.activeSheetId);
    expect(parsed?.sheets[0].lines[0]).toMatchObject({ input: '1+1', note: 'note' });
  });

  it('rejects malformed, version-mismatched and empty payloads', () => {
    expect(parseScratchpadState(null)).toBeNull();
    expect(parseScratchpadState('')).toBeNull();
    expect(parseScratchpadState('{bad json')).toBeNull();
    expect(parseScratchpadState('[]')).toBeNull();
    expect(parseScratchpadState(JSON.stringify({ version: 99, sheets: [{ lines: [] }] }))).toBeNull();
    expect(parseScratchpadState(JSON.stringify({ version: 1, sheets: [] }))).toBeNull();
    expect(parseScratchpadState(JSON.stringify({ version: 1, sheets: [{ lines: 'nope' }] }))).toBeNull();
  });

  it('repairs partially corrupted sheets and falls back to the first sheet as active', () => {
    const raw = JSON.stringify({
      version: 1,
      activeSheetId: 'missing-id',
      sheets: [
        { id: 's1', name: '  ', lines: [{ input: '1+1', note: 5 }, { bogus: true }] },
        { id: 's2', name: 'Second', lines: [] },
      ],
    });
    const parsed = parseScratchpadState(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.activeSheetId).toBe('s1');
    expect(parsed?.sheets[0].name).toBe('Scratchpad');
    // 非法行被丢弃，只剩合法的一条，note 类型异常回退为空字符串
    expect(parsed?.sheets[0].lines).toHaveLength(1);
    expect(parsed?.sheets[0].lines[0].note).toBe('');
    // 空 lines 的稿纸自动补一行可输入行
    expect(parsed?.sheets[1].lines).toHaveLength(1);
  });

  it('caps sheets and lines so hostile payloads cannot exhaust memory', () => {
    const raw = JSON.stringify({
      version: 1,
      activeSheetId: 's0',
      sheets: Array.from({ length: MAX_SHEETS + 10 }, (_, i) => ({
        id: `s${i}`,
        name: `S${i}`,
        lines: Array.from({ length: MAX_LINES_PER_SHEET + 10 }, () => ({ input: '1+1', note: '' })),
      })),
    });
    const parsed = parseScratchpadState(raw);
    expect(parsed?.sheets).toHaveLength(MAX_SHEETS);
    expect(parsed?.sheets[0].lines).toHaveLength(MAX_LINES_PER_SHEET);
  });

  it('reads and writes safely, swallowing storage exceptions', () => {
    const storage = makeStorage();
    const state = createInitialState('Demo');
    expect(writeScratchpadTo(storage, state)).toBe(true);
    expect(storage.dump()[SCRATCHPAD_STORAGE_KEY]).toBeTypeOf('string');
    expect(readScratchpadFrom(storage)?.activeSheetId).toBe(state.activeSheetId);

    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(readScratchpadFrom(throwing)).toBeNull();
    expect(writeScratchpadTo(throwing, state)).toBe(false);
    expect(readScratchpadFrom(null)).toBeNull();
    expect(writeScratchpadTo(undefined, state)).toBe(false);
  });
});

describe('scratchpadModel history', () => {
  const makeEntry = (expression: string, copyValue = '1') =>
    createHistoryEntry({ expression, displayValue: copyValue, copyValue, createdAt: 1 });

  it('prepends new entries so the newest record comes first', () => {
    const first = makeEntry('1+1', '2');
    const second = makeEntry('2+2', '4');
    const entries = appendHistoryEntry(appendHistoryEntry([], first), second);
    expect(entries.map((e) => e.expression)).toEqual(['2+2', '1+1']);
  });

  it('skips an immediate duplicate expression/result pair but allows later repeats', () => {
    const base = appendHistoryEntry([], makeEntry('1+1', '2'));
    const duplicated = appendHistoryEntry(base, makeEntry('1+1', '2'));
    expect(duplicated).toHaveLength(1);
    expect(duplicated[0].id).toBe(base[0].id);

    const afterOther = appendHistoryEntry(appendHistoryEntry(base, makeEntry('2+2', '4')), makeEntry('1+1', '2'));
    expect(afterOther.map((e) => e.expression)).toEqual(['1+1', '2+2', '1+1']);
  });

  it('caps history at the documented maximum, dropping the oldest entries', () => {
    let entries: ReturnType<typeof appendHistoryEntry> = [];
    for (let i = 0; i < MAX_HISTORY_ENTRIES + 20; i += 1) {
      entries = appendHistoryEntry(entries, makeEntry(`${i}+0`, String(i)));
    }
    expect(entries).toHaveLength(MAX_HISTORY_ENTRIES);
    // 最新的一条留在首位，最旧的已被淘汰
    expect(entries[0].expression).toBe(`${MAX_HISTORY_ENTRIES + 19}+0`);
    expect(entries.some((e) => e.expression === '0+0')).toBe(false);
  });

  it('removes one entry by id and clears everything', () => {
    const a = makeEntry('1+1', '2');
    const b = makeEntry('2+2', '4');
    const entries = appendHistoryEntry(appendHistoryEntry([], a), b);
    const removed = removeHistoryEntry(entries, b.id);
    expect(removed.map((e) => e.id)).toEqual([a.id]);
    // 删除不存在的 id 时保持原样
    expect(removeHistoryEntry(entries, 'missing')).toHaveLength(2);
    expect(clearHistory()).toEqual([]);
  });

  it('round-trips history through serialize and parse', () => {
    const entries = [makeEntry('10/4', '2.5')];
    const parsed = parseHistoryState(serializeHistoryState(entries));
    expect(parsed?.entries).toHaveLength(1);
    expect(parsed?.entries[0].copyValue).toBe('2.5');
  });

  it('rejects malformed history payloads and repairs partial entries', () => {
    expect(parseHistoryState(null)).toBeNull();
    expect(parseHistoryState('nope')).toBeNull();
    expect(parseHistoryState(JSON.stringify({ version: 9, entries: [] }))).toBeNull();
    expect(parseHistoryState(JSON.stringify({ version: 1, entries: 'x' }))).toBeNull();

    const repaired = parseHistoryState(
      JSON.stringify({
        version: 1,
        entries: [
          { expression: '1+1', copyValue: '2' },
          { expression: '', copyValue: '3' },
          { copyValue: '4' },
          'garbage',
        ],
      }),
    );
    expect(repaired?.entries).toHaveLength(1);
    expect(repaired?.entries[0]).toMatchObject({ expression: '1+1', copyValue: '2', note: '', sheetName: '' });
    // copyValue 缺失时 displayValue 回退为同一值
    expect(repaired?.entries[0].displayValue).toBe('2');
  });

  it('caps history entries when a hostile payload is loaded', () => {
    const raw = JSON.stringify({
      version: 1,
      entries: Array.from({ length: MAX_HISTORY_ENTRIES + 50 }, (_, i) => ({
        expression: `${i}+0`,
        copyValue: '1',
      })),
    });
    expect(parseHistoryState(raw)?.entries).toHaveLength(MAX_HISTORY_ENTRIES);
  });

  it('reads and writes history safely with a dedicated storage key', () => {
    const storage = makeStorage();
    const entries = [makeEntry('7*6', '42')];
    expect(writeHistoryTo(storage, entries)).toBe(true);
    expect(storage.dump()[SCRATCHPAD_HISTORY_STORAGE_KEY]).toBeTypeOf('string');
    expect(readHistoryFrom(storage)).toHaveLength(1);
    // 与稿纸内容互不覆盖
    expect(storage.dump()[SCRATCHPAD_STORAGE_KEY]).toBeUndefined();

    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(readHistoryFrom(throwing)).toEqual([]);
    expect(writeHistoryTo(throwing, entries)).toBe(false);
    expect(readHistoryFrom(null)).toEqual([]);
  });
});
