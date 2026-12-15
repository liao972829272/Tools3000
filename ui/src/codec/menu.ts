import { useMemo, useSyncExternalStore } from 'react';
import { preference } from '../config/toolPreferences';
import { TOOLS, type Tool } from './detect';

export type MenuLayout = { order: Tool[]; hidden: Tool[] };
const storage = preference<string>('tools3000:codec-menu', '', raw => raw ?? '', raw => raw);

function uniqueTools(raw: unknown): Tool[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((value): value is Tool => TOOLS.includes(value)))];
}

export function parseMenu(raw: string) {
  let parsed: Partial<MenuLayout> | null = null;
  try { if (raw) parsed = JSON.parse(raw); } catch { /* Repair invalid saved preferences. */ }
  const order = [...new Set([...uniqueTools(parsed?.order), ...TOOLS])];
  const hidden = uniqueTools(parsed?.hidden);
  if (hidden.length === order.length) hidden.length = 0;
  return { order, hidden, visible: order.filter(tool => !hidden.includes(tool)) };
}

export function saveMenu({ order, hidden }: MenuLayout) {
  return storage.write(JSON.stringify({ order, hidden }));
}

export function useCodecMenu() {
  const raw = useSyncExternalStore(storage.subscribe, storage.read);
  return useMemo(() => parseMenu(raw), [raw]);
}
