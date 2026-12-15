/**
 * Tools3000 计算稿纸数据模型 (Zero-eval, Offline, Pure Functions)
 *
 * 设计铁律:
 * 1. 与搜索侧计算器共享同一套零 eval 递归下降求值引擎，绝不引入第二份算式解析逻辑。
 * 2. 所有状态变换均为纯函数，便于单测与撤销/重做的后续扩展。
 * 3. 持久化输入必须是不可信数据：解析失败、版本不符、字段类型异常一律安全回退到全新稿纸。
 */

import { evaluateSearchCalculator, type CalculatorResult } from '../search/calculatorEngine';

export const SCRATCHPAD_STORAGE_KEY = 'tools3000:calculator-scratchpad';
export const SCRATCHPAD_HISTORY_STORAGE_KEY = 'tools3000:calculator-history';
export const SCRATCHPAD_SCHEMA_VERSION = 1;
export const SCRATCHPAD_HISTORY_SCHEMA_VERSION = 1;

/** 单张稿纸的最大行数（防止异常输入撑爆渲染与 localStorage 配额） */
export const MAX_LINES_PER_SHEET = 2000;
/** 最大稿纸数量 */
export const MAX_SHEETS = 50;
/** 历史记录保留条数上限（超出后按时间从旧到新淘汰） */
export const MAX_HISTORY_ENTRIES = 300;

export interface ScratchpadLine {
  id: string;
  /** 用户输入的表达式原文 */
  input: string;
  /** 该行的自由备注（可选） */
  note: string;
}

export interface ScratchpadSheet {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  lines: ScratchpadLine[];
}

export interface ScratchpadState {
  version: number;
  activeSheetId: string;
  sheets: ScratchpadSheet[];
}

/** 一条已提交的计算历史（在用户确认一行结果时写入） */
export interface ScratchpadHistoryEntry {
  id: string;
  /** 表达式原文 */
  expression: string;
  /** 面向展示的结果值 */
  displayValue: string;
  /** 面向复制的纯净结果值 */
  copyValue: string;
  /** 该行备注快照 */
  note: string;
  /** 所属稿纸名称快照（稿纸可能被删除，快照保证历史仍可追溯） */
  sheetName: string;
  createdAt: number;
}

export interface ScratchpadHistoryState {
  version: number;
  entries: ScratchpadHistoryEntry[];
}

let idCounter = 0;

/** 生成进程内唯一的行/稿纸标识（时间戳 + 单调计数，避免同毫秒碰撞） */
export function createId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

export function createLine(input = '', note = ''): ScratchpadLine {
  return { id: createId('line'), input, note };
}

export function createSheet(name: string, now = Date.now()): ScratchpadSheet {
  return {
    id: createId('sheet'),
    name,
    createdAt: now,
    updatedAt: now,
    lines: [createLine()],
  };
}

export function createInitialState(name: string, now = Date.now()): ScratchpadState {
  const sheet = createSheet(name, now);
  return { version: SCRATCHPAD_SCHEMA_VERSION, activeSheetId: sheet.id, sheets: [sheet] };
}

/**
 * 求值单行输入。
 *
 * 稿纸模式放开日期 / 时间 / IP / 版本号避让（这些在文件搜索里必须沉默，但在稿纸里是合法算式），
 * 同时保留通配符、搜索算子与反斜杠路径的拒绝规则，因此 "*.pdf" 或 "ext:md" 不会被当成算式。
 */
export function evaluateLine(input: string): CalculatorResult | null {
  if (!input.trim()) return null;
  // Accept "99x878" on paper, but keep hexadecimal literals such as 0xFF intact.
  const expression = input.replace(/(\d+(?:\.\d+)?|\))(\s*)[xX](?=\s*[\d.(])/g,
    (match, left: string, space: string) => left === '0' && !space ? match : left + '*');
  return evaluateSearchCalculator(expression, { scratchpadMode: true });
}

/** 该行应带入下一行的文本：有结果时带纯净可复制的值，否则为空 */
export function carryValueToNextLine(result: CalculatorResult | null): string {
  return result ? result.copyValue : '';
}

export function updateLineAt(
  lines: ScratchpadLine[],
  index: number,
  patch: Partial<Pick<ScratchpadLine, 'input' | 'note'>>,
): ScratchpadLine[] {
  if (index < 0 || index >= lines.length) return lines;
  return lines.map((line, i) => (i === index ? { ...line, ...patch } : line));
}

/** 在指定行之后插入新行；超出上限时返回原数组，避免静默截断用户内容 */
export function insertLineAfter(
  lines: ScratchpadLine[],
  index: number,
  input = '',
): ScratchpadLine[] {
  if (lines.length >= MAX_LINES_PER_SHEET) return lines;
  const insertAt = Math.min(index + 1, lines.length);
  const next = lines.slice();
  next.splice(insertAt, 0, createLine(input));
  return next;
}

/**
 * 删除指定行并保留至少一行（稿纸永远有可输入的一行）。
 * 返回删除后的数组与实际应聚焦的行下标。
 */
export function removeLineAt(
  lines: ScratchpadLine[],
  index: number,
): { lines: ScratchpadLine[]; focusIndex: number } {
  if (lines.length <= 1) {
    return { lines: [createLine()], focusIndex: 0 };
  }
  if (index < 0 || index >= lines.length) {
    return { lines, focusIndex: Math.max(0, Math.min(index, lines.length - 1)) };
  }
  const next = lines.filter((_, i) => i !== index);
  return { lines: next, focusIndex: Math.max(0, index - 1) };
}

/** 清空稿纸：保留单行空白，重置更新时间 */
export function clearSheetLines(sheet: ScratchpadSheet, now = Date.now()): ScratchpadSheet {
  return { ...sheet, lines: [createLine()], updatedAt: now };
}

export function renameSheet(
  sheet: ScratchpadSheet,
  name: string,
  now = Date.now(),
): ScratchpadSheet {
  const trimmed = name.trim();
  return { ...sheet, name: trimmed || sheet.name, updatedAt: now };
}

// ── 持久化 ────────────────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseLine(raw: unknown): ScratchpadLine | null {
  if (!isRecord(raw)) return null;
  const input = typeof raw.input === 'string' ? raw.input : null;
  if (input === null) return null;
  const note = typeof raw.note === 'string' ? raw.note : '';
  const id = typeof raw.id === 'string' && raw.id ? raw.id : createId('line');
  return { id, input, note };
}

function parseSheet(raw: unknown): ScratchpadSheet | null {
  if (!isRecord(raw)) return null;
  if (!Array.isArray(raw.lines)) return null;
  const parsedLines: ScratchpadLine[] = [];
  for (const rawLine of raw.lines.slice(0, MAX_LINES_PER_SHEET)) {
    const line = parseLine(rawLine);
    if (line) parsedLines.push(line);
  }
  const lines = parsedLines.length > 0 ? parsedLines : [createLine()];
  const name = raw.name === '' ? '' : typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Scratchpad';
  const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
    ? raw.createdAt
    : Date.now();
  const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
    ? raw.updatedAt
    : createdAt;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : createId('sheet');
  return { id, name, createdAt, updatedAt, lines };
}

/**
 * 解析持久化字符串。任何结构性问题都返回 null，由调用方回退到全新稿纸。
 */
export function parseScratchpadState(raw: string | null): ScratchpadState | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed.version !== SCRATCHPAD_SCHEMA_VERSION) return null;
  if (!Array.isArray(parsed.sheets)) return null;

  const sheets: ScratchpadSheet[] = [];
  for (const rawSheet of parsed.sheets.slice(0, MAX_SHEETS)) {
    const sheet = parseSheet(rawSheet);
    if (sheet) sheets.push(sheet);
  }
  if (sheets.length === 0) return null;

  const activeSheetId =
    typeof parsed.activeSheetId === 'string' && sheets.some((s) => s.id === parsed.activeSheetId)
      ? parsed.activeSheetId
      : sheets[0].id;

  return { version: SCRATCHPAD_SCHEMA_VERSION, activeSheetId, sheets };
}

export function serializeScratchpadState(state: ScratchpadState): string {
  return JSON.stringify(state);
}

/** 在给定存储上安全读取稿纸状态（隐私模式 / 配额异常均回退到 null） */
export function readScratchpadFrom(storage: Pick<Storage, 'getItem'> | null | undefined): ScratchpadState | null {
  if (!storage) return null;
  try {
    return parseScratchpadState(storage.getItem(SCRATCHPAD_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeScratchpadTo(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  state: ScratchpadState,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SCRATCHPAD_STORAGE_KEY, serializeScratchpadState(state));
    return true;
  } catch {
    return false;
  }
}

// ── 计算历史 ──────────────────────────────────────────────────────────────────

export function createHistoryEntry(params: {
  expression: string;
  displayValue: string;
  copyValue: string;
  note?: string;
  sheetName?: string;
  createdAt?: number;
}): ScratchpadHistoryEntry {
  return {
    id: createId('hist'),
    expression: params.expression,
    displayValue: params.displayValue,
    copyValue: params.copyValue,
    note: params.note ?? '',
    sheetName: params.sheetName ?? '',
    createdAt: params.createdAt ?? Date.now(),
  };
}

/**
 * 追加一条历史并执行上限淘汰。
 * 同一表达式与同一结果连续出现时不重复入账，避免用户反复按 Enter 刷屏。
 */
export function appendHistoryEntry(
  entries: readonly ScratchpadHistoryEntry[],
  entry: ScratchpadHistoryEntry,
): ScratchpadHistoryEntry[] {
  const last = entries[0];
  if (last && last.expression === entry.expression && last.copyValue === entry.copyValue) {
    return [...entries];
  }
  const next = [entry, ...entries];
  return next.length > MAX_HISTORY_ENTRIES ? next.slice(0, MAX_HISTORY_ENTRIES) : next;
}

export function removeHistoryEntry(
  entries: readonly ScratchpadHistoryEntry[],
  id: string,
): ScratchpadHistoryEntry[] {
  return entries.filter((entry) => entry.id !== id);
}

export function clearHistory(): ScratchpadHistoryEntry[] {
  return [];
}

function parseHistoryEntry(raw: unknown): ScratchpadHistoryEntry | null {
  if (!isRecord(raw)) return null;
  const expression = typeof raw.expression === 'string' ? raw.expression : null;
  const copyValue = typeof raw.copyValue === 'string' ? raw.copyValue : null;
  if (expression === null || copyValue === null || expression === '') return null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : createId('hist'),
    expression,
    displayValue: typeof raw.displayValue === 'string' ? raw.displayValue : copyValue,
    copyValue,
    note: typeof raw.note === 'string' ? raw.note : '',
    sheetName: typeof raw.sheetName === 'string' ? raw.sheetName : '',
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
      ? raw.createdAt
      : Date.now(),
  };
}

export function parseHistoryState(raw: string | null): ScratchpadHistoryState | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed.version !== SCRATCHPAD_HISTORY_SCHEMA_VERSION) return null;
  if (!Array.isArray(parsed.entries)) return null;

  const entries: ScratchpadHistoryEntry[] = [];
  for (const rawEntry of parsed.entries.slice(0, MAX_HISTORY_ENTRIES)) {
    const entry = parseHistoryEntry(rawEntry);
    if (entry) entries.push(entry);
  }
  return { version: SCRATCHPAD_HISTORY_SCHEMA_VERSION, entries };
}

export function serializeHistoryState(entries: readonly ScratchpadHistoryEntry[]): string {
  return JSON.stringify({ version: SCRATCHPAD_HISTORY_SCHEMA_VERSION, entries });
}

export function readHistoryFrom(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): ScratchpadHistoryEntry[] {
  if (!storage) return [];
  try {
    return parseHistoryState(storage.getItem(SCRATCHPAD_HISTORY_STORAGE_KEY))?.entries ?? [];
  } catch {
    return [];
  }
}

export function writeHistoryTo(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  entries: readonly ScratchpadHistoryEntry[],
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SCRATCHPAD_HISTORY_STORAGE_KEY, serializeHistoryState(entries));
    return true;
  } catch {
    return false;
  }
}
