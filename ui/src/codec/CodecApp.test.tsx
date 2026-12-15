// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CodecApp from './CodecApp';
import { TOOLS } from './detect';
import { parseMenu } from './menu';
import DesktopCodec from './DesktopCodec';
import type { PluginAction } from './utools';

const test = vi.hoisted(() => ({
  command: vi.fn().mockResolvedValue({ success: true }),
  flush: vi.fn(), schedule: vi.fn(), t: (key: string) => key,
  writeText: vi.fn().mockResolvedValue(undefined),
  listener: undefined as ((action: PluginAction) => void) | undefined,
  state: undefined as ((data: unknown) => void) | undefined,
}));
vi.mock('../hooks/useBridge', () => ({
  bridgeRequest: test.command,
  useBridgeEvent: (name: string, listener: typeof test.state) => {
    if (name === 'codec:state') test.state = listener;
  },
}));
vi.mock('../hooks/useAppearance', () => ({ useAppearance: vi.fn() }));
vi.mock('../components/AppToaster', () => ({ AppToaster: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: test.t }) }));
vi.mock('./history', () => ({
  useCodecHistory: () => ({
    items: [], record: true, toggle: vi.fn(), flush: test.flush, schedule: test.schedule,
  }),
}));
vi.mock('./utools', () => ({
  pluginHost: undefined,
  subscribePlugin: (listener: typeof test.listener) => {
    test.listener = listener;
    return () => { test.listener = undefined; };
  },
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('CODEC-09 window, selection and keyboard', () => {
  it('opens the selected search value, pins and closes the tool window', async () => {
    vi.stubGlobal('chrome', { webview: {} });
    render(<DesktopCodec />);
    expect(test.command).toHaveBeenCalledWith('codec.ready', undefined);
    test.state?.({ pinned: false, maximized: false, input: '0xBEEF' });
    expect(await screen.findByText('48879')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'clipboard.pinWindow' }));
    expect(test.command).toHaveBeenCalledWith('codec.pin', { pinned: true });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(test.command).toHaveBeenCalledWith('window.close', undefined);
  });

  it('copies by row and reserves Escape for an open history drawer', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: test.writeText } });
    render(<CodecApp embedded />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '1624801003988' } });
    fireEvent.keyDown(document, { altKey: true, key: '4' });
    await waitFor(() => expect(test.writeText).toHaveBeenCalledWith('1624801003988'));
    fireEvent.click(screen.getByText('codec.history'));
    fireEvent.keyDown(document, { altKey: true, key: '1' });
    expect(test.writeText).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(test.command).not.toHaveBeenCalled();
  });

  it('keeps a manual selection until automatic recognition resumes', () => {
    render(<CodecApp />);
    fireEvent.click(screen.getByRole('button', { name: 'codec.unicode' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '0xFF' } });
    expect(screen.getByText('U+0030U+0078U+0046U+0046')).toBeDefined();
    fireEvent.click(screen.getByText('codec.auto'));
    expect(screen.getByText('255')).toBeDefined();
  });
});

it('CODEC-10 receives repeated uTools actions without creating a desktop frame', async () => {
  const view = render(<CodecApp />);
  test.listener?.({ code: 'codec', type: 'regex', payload: '%E4%B8%87' });
  expect(await screen.findByText(String.fromCodePoint(0x4e07))).toBeDefined();
  test.listener?.({ code: 'uuid', type: 'text', payload: 'UUID' });
  expect(await screen.findByText('GUID')).toBeDefined();
  expect(test.command).not.toHaveBeenCalled();
  view.unmount();
  expect(test.listener).toBeUndefined();
});


describe('CODEC-MENU visibility and ordering', () => {
  const order = () => Array.from(document.querySelectorAll('.co-nav button'), button => button.getAttribute('data-tool'));
  const toggle = (name: string) => fireEvent.click(screen.getByRole('switch', { name: 'codec.' + name }));

  it('persists ordering, skips hidden tools and resets the entire layout', async () => {
    const view = render(<CodecApp />);
    fireEvent.click(screen.getByText('toolSettings.menu'));
    fireEvent.click(screen.getByRole('button', { name: 'common.moveUp codec.date' }));
    toggle('uuid');
    expect(order().slice(0, 3)).toEqual(['date', 'base64', 'hash']);
    view.unmount();
    render(<CodecApp />);
    expect(order()).toEqual(['date', 'base64', 'hash', 'url', 'radix', 'unicode', 'json', 'qr']);
    expect(document.querySelector('.co-nav [aria-pressed=true]')?.getAttribute('data-tool')).toBe('date');
    fireEvent.click(screen.getByText('toolSettings.menu'));
    toggle('date');
    await waitFor(() => expect(document.querySelector('.co-nav [aria-pressed=true]')?.getAttribute('data-tool')).toBe('base64'));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '1624801003988' } });
    expect(document.querySelector('.co-nav [aria-pressed=true]')?.getAttribute('data-tool')).toBe('base64');
    fireEvent.click(screen.getByText('toolSettings.menu'));
    fireEvent.click(screen.getByText('common.reset'));
    expect(order()).toEqual([...TOOLS]);
  });

  it('supports drag and drop and keeps the last visible item available', async () => {
    render(<CodecApp />);
    fireEvent.click(screen.getByText('toolSettings.menu'));
    const dataTransfer = { setData: vi.fn() };
    fireEvent.dragStart(document.querySelector('[data-module="hash"] .cme-drag')!, { dataTransfer });
    fireEvent.drop(document.querySelector('[data-module="base64"]')!, { dataTransfer });
    expect(order()[0]).toBe('hash');
    for (const id of TOOLS) if (id !== 'hash') toggle(id);
    expect(order()).toEqual(['hash']);
    expect((screen.getByRole('switch', { name: 'codec.hash' }) as HTMLInputElement).disabled).toBe(true);
    await waitFor(() => expect(document.querySelector('.co-nav [aria-pressed=true]')?.getAttribute('data-tool')).toBe('hash'));
  });

  it('repairs unknown IDs, duplicate rows and malformed preferences', () => {
    expect(parseMenu('{').visible).toEqual([...TOOLS]);
    expect(parseMenu('null').visible).toEqual([...TOOLS]);
    expect(parseMenu(JSON.stringify({ order: ['url', 'url', 'unknown'], hidden: ['uuid'] })).visible)
      .toEqual(['url', 'base64', 'date', 'hash', 'radix', 'unicode', 'json', 'qr']);
    expect(parseMenu(JSON.stringify({ hidden: TOOLS })).visible).toEqual([...TOOLS]);
  });
});
