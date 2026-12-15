// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSettingsModules, setModuleEnabled } from '../config/settingsModules';
import { getBuiltinPluginPrimaryRoute, isBuiltinPluginId, ROUTE_MAP } from '../config/routes';
import { codecRecording, paperTint } from '../config/toolPreferences';
import ToolSettingsPage from './ToolSettingsPage';

const mock = vi.hoisted(() => ({
  send: vi.fn(), error: vi.fn(), t: (key: string) => key,
  shortcut: 'Ctrl+Alt+Q',
}));
vi.mock('../hooks/useBridge', () => ({ bridgeRequest: mock.send, useBridgeEvent: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mock.t }) }));
vi.mock('sonner', () => ({ toast: { error: mock.error } }));
vi.mock('../components/HotkeyRecorder', () => ({
  HotkeyRecorder: ({ value, onChange }: { value: string; onChange: (v: string) => void }) =>
    <input aria-label="shortcut" value={value} onChange={event => onChange(event.target.value)} />,
}));

beforeEach(() => {
  vi.stubGlobal('chrome', { webview: {} });
  mock.shortcut = 'Ctrl+Alt+Q';
  mock.send.mockImplementation(async (method: string, params?: { hotkey?: string }) => {
    if (method === 'hotkey.getAll') return ['Open Codec', 'Open Scratchpad'].map(name => ({ name, shortcut: mock.shortcut }));
    if (method === 'hotkey.rebind') mock.shortcut = params?.hotkey ?? '';
    if (method === 'plugins.getAll') return [{ id: 'search' }];
    if (method === 'plugins.getToolModules') return [{ id: 'codec' }, { id: 'calculator' }];
    return { success: true };
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('tool settings', () => {
  it.each([
    ['codec', 'Open Codec', 'codec.show', 'Ctrl+Alt+E'],
    ['calculator', 'Open Scratchpad', 'scratchpad.show', 'Alt+C'],
  ] as const)('configures %s without launching the floating window', async (id, name, method, shortcut) => {
    render(<ToolSettingsPage tool={id} />);
    const input = await screen.findByDisplayValue('Ctrl+Alt+Q');
    expect(mock.send).not.toHaveBeenCalledWith(method);
    fireEvent.change(input, { target: { value: 'Ctrl+Shift+B' } });
    await screen.findByDisplayValue('Ctrl+Shift+B');
    expect(mock.send).toHaveBeenCalledWith('hotkey.rebind', { name, hotkey: 'Ctrl+Shift+B' }, { silent: true });
    fireEvent.change(input, { target: { value: '' } });
    await screen.findByDisplayValue('');
    fireEvent.click(screen.getByTitle('common.reset · ' + shortcut));
    await screen.findByDisplayValue(shortcut);
    fireEvent.click(screen.getByText('toolSettings.open'));
    expect(mock.send).toHaveBeenCalledWith(method);
  });

  it('keeps an existing binding after a rejected shortcut', async () => {
    render(<ToolSettingsPage tool="codec" />);
    const input = await screen.findByDisplayValue(mock.shortcut);
    mock.send.mockResolvedValueOnce({ success: false, conflictType: 'internal', conflictWith: 'Open Scratchpad' });
    fireEvent.change(input, { target: { value: 'Alt+C' } });
    await waitFor(() => expect(mock.error).toHaveBeenCalled());
    expect(screen.getByDisplayValue(mock.shortcut)).toBeDefined();
  });

  it('synchronizes local history and paper color in both directions', async () => {
    const { unmount } = render(<ToolSettingsPage tool="codec" />);
    await screen.findByDisplayValue(mock.shortcut);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(codecRecording.read()).toBe(false);
    act(() => {
      localStorage.setItem('tools3000:codec-record', 'on');
      window.dispatchEvent(new StorageEvent('storage', { key: 'tools3000:codec-record' }));
    });
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    unmount();
    render(<ToolSettingsPage tool="calculator" />);
    await screen.findByDisplayValue(mock.shortcut);
    fireEvent.click(screen.getByTitle('general.accentMint'));
    expect(paperTint.read()).toBe('mint');
    act(() => { paperTint.write('purple'); });
    expect(screen.getByTitle('general.accentViolet').getAttribute('aria-pressed')).toBe('true');
  });

  it('lists both built-ins and dispatches only their switches to the tool host', async () => {
    expect((await loadSettingsModules()).map(item => item.id)).toEqual(['search', 'codec', 'calculator']);
    for (const id of ['codec', 'calculator']) {
      expect(isBuiltinPluginId(id)).toBe(true);
      expect(getBuiltinPluginPrimaryRoute(id)).toBe(id);
      expect(ROUTE_MAP.get(id)?.requiresPlugin).toBe(id);
      await setModuleEnabled(id, false);
      expect(mock.send).toHaveBeenCalledWith('plugins.setToolEnabled', { id, enabled: false }, { silent: true });
    }
    await setModuleEnabled('gesture', true);
    expect(mock.send).toHaveBeenCalledWith('plugins.setEnabled', { id: 'gesture', enabled: true }, { silent: true });
  });
});
