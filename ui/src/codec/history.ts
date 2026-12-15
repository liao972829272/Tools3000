import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { Options } from './engine';

import { codecRecording, useCodecRecording } from '../config/toolPreferences';

export type Summary = Pick<Options, 'tool' | 'decode'> & {
  id: number; at: number; title: string; bytes: number;
};

export function prune(items: Summary[]) {
  let bytes = 0;
  return items.filter((item, i) => {
    bytes += item.bytes;
    return i >= 100 || bytes > 64 * 1024 * 1024;
  });
}

// Keep only the small index in React. A file record contains digests and metadata,
// never the file itself. Image records store a single Base64 payload.
let connection: Promise<IDBDatabase> | undefined;
function open() {
  return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('tools3000-codec', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('items', { autoIncrement: true });
      request.result.createObjectStore('index', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function read<T>(store: string, key?: number) {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const obj = db.transaction(store).objectStore(store);
    const req = key === undefined ? obj.getAll() : obj.get(key);
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

async function write(action: Options | number | 'clear') {
  const db = await open();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['items', 'index'], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    const items = tx.objectStore('items');
    const index = tx.objectStore('index');
    const remove = (id: number) => { items.delete(id); index.delete(id); };
    if (action === 'clear') { items.clear(); index.clear(); return; }
    if (typeof action === 'number') { remove(action); return; }
    const saved = items.add(action);
    saved.onsuccess = () => {
      const scan = action.scans?.find(item => !item.issue);
      const title = action.file?.name || (scan ? scan.value || scan.name : action.input).slice(0, 96);
      const scanBytes = action.scans?.reduce((n, item) => n + 128 + 2 * (item.name.length + item.value.length), 0) ?? 0;
      const record: Summary = {
        id: Number(saved.result), tool: action.tool, at: Date.now(), decode: action.decode,
        title, bytes: 1024 + action.input.length * 2 + scanBytes,
      };
      index.put(record);
      const all = index.getAll();
      all.onsuccess = () => prune(all.result.reverse()).forEach(({ id }) => remove(id));
    };
  });
}

export function useCodecHistory() {
  const { t } = useTranslation();
  const [items, setItems] = useState<Summary[]>([]);
  const record = useCodecRecording();
  const pending = useRef<Options | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const last = useRef<Options | null>(null);
  useEffect(() => {
    if (!record) {
      pending.current = null;
      window.clearTimeout(timer.current);
    }
  }, [record]);
  const failed = useCallback(() => toast.error(t('common.saveFailed')), [t]);
  const refresh = useCallback(() => read<Summary[]>('index').then(list => setItems(list.reverse())).catch(failed), [failed]);
  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const draft = pending.current;
    pending.current = null;
    if (!draft || draft === last.current || !codecRecording.read()) return;
    last.current = draft;
    void write(draft).then(refresh).catch(failed);
  }, [refresh, failed]);

  useEffect(() => {
    void refresh();
    const onHidden = () => { if (document.hidden) flush(); };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', flush);
    window.addEventListener('blur', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('blur', flush);
      flush();
    };
  }, [flush, refresh]);

  const schedule = useCallback((draft: Options | null) => {
    window.clearTimeout(timer.current);
    pending.current = draft && codecRecording.read() ? draft : null;
    if (pending.current) timer.current = window.setTimeout(flush, 900);
  }, [flush]);

  function toggle() {
    pending.current = null;
    if (!codecRecording.write(!record)) failed();
  }

  async function restore(id: number) {
    const value = await read<Options>('items', id);
    last.current = value;
    return value;
  }

  function remove(id: number | 'clear') {
    if (id === 'clear') pending.current = null;
    void write(id).then(refresh).catch(failed);
  }

  return { items, record, toggle, schedule, flush, remove, restore };
}
