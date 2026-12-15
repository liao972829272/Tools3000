import { useSyncExternalStore } from 'react';

// Settings and the editors share an origin but live in separate WebViews.
// Native storage events cover other windows, this notification covers the writer.
export function preference<T>(key: string, fallback: T, decode: (value: string | null) => T, encode: (value: T) => string) {
  const listeners = new Set<() => void>();
  const read = () => {
    try { return decode(localStorage.getItem(key)); } catch { return fallback; }
  };
  const subscribe = (listener: () => void) => {
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === key) listener();
    };
    listeners.add(listener);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', listener);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', listener);
    };
  };
  const write = (value: T) => {
    try { localStorage.setItem(key, encode(value)); } catch { return false; }
    listeners.forEach(listener => listener());
    return true;
  };
  return { read, write, subscribe };
}

export const tintLabels = {
  neutral: 'general.themeSystem', orange: 'general.accentAmber', blue: 'general.accentBlue',
  mint: 'general.accentMint', purple: 'general.accentViolet',
} as const;
export type Tint = keyof typeof tintLabels;
export const tints = Object.keys(tintLabels) as Tint[];
export const paperTint = preference<Tint>('tools3000:scratchpad-tint', 'neutral',
  value => tints.find(tint => tint === value) ?? 'neutral', value => value);
export const codecRecording = preference<boolean>('tools3000:codec-record', false,
  value => value !== 'off', value => value ? 'on' : 'off');

export function usePaperTint() {
  return useSyncExternalStore(paperTint.subscribe, paperTint.read);
}

export function useCodecRecording() {
  return useSyncExternalStore(codecRecording.subscribe, codecRecording.read);
}
