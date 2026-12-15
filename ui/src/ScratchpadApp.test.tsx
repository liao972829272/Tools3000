// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ScratchpadApp from './ScratchpadApp';
import { readScratchpadFrom } from './calculator/scratchpadModel';

const bridge = vi.hoisted(() => ({ send: vi.fn().mockResolvedValue({ success: true }) }));
vi.mock('./hooks/useBridge', () => ({
  bridgeRequest: bridge.send,
  useBridgeEvent: vi.fn(),
}));
vi.mock('./hooks/useAppearance', () => ({ useAppearance: vi.fn() }));
vi.mock('./components/AppToaster', () => ({ AppToaster: () => null }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: string | { defaultValue?: string }) =>
      typeof opts === 'string' ? opts : opts?.defaultValue ?? key,
  }),
}));

describe('standalone scratchpad', () => {
  beforeEach(() => {
    localStorage.clear();
    bridge.send.mockClear();
  });

  afterEach(cleanup);

  it('opens ready to type and saves even before the old debounce would fire', () => {
    render(<ScratchpadApp />);
    const line = screen.getByLabelText(/expression/i);
    expect(document.activeElement).toBe(line);
    expect(bridge.send).toHaveBeenCalledWith('scratchpad.ready', undefined);
    fireEvent.change(line, { target: { value: '72/8' } });
    expect(readScratchpadFrom(localStorage)?.sheets[0].lines[0].input).toBe('72/8');
    expect(screen.getByText('9')).toBeDefined();
  });

  it.each(['ctrlKey', 'metaKey'])('copies a clean numeric value on %s+C, even with the expression selected', async (modifier) => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<ScratchpadApp />);
    const line = screen.getByLabelText(/expression/i) as HTMLTextAreaElement;
    fireEvent.change(line, { target: { value: '55+88+7689*543' } });
    line.select();
    expect(screen.getByText('4,175,270')).toBeDefined();
    await act(async () => {
      expect(fireEvent.keyDown(line, { key: 'C', [modifier]: true })).toBe(false);
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith('4175270');
  });

  it('copies the active row after a toolbar click and respects notes and invalid expressions', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<ScratchpadApp />);
    const first = screen.getByLabelText(/expression/i);
    fireEvent.change(first, { target: { value: '2^5+888+99x878.467' } });
    fireEvent.keyDown(first, { key: 'Enter' });
    const second = screen.getAllByLabelText(/expression/i)[1];
    fireEvent.change(second, { target: { value: '8/2' } });
    fireEvent.focus(first);
    const tool = screen.getByRole('button', { name: 'clipboard.pinWindow' });
    fireEvent.click(tool);
    await act(async () => { fireEvent.keyDown(tool, { key: 'c', ctrlKey: true }); });
    expect(writeText).toHaveBeenCalledWith('87888.233');
    fireEvent.keyDown(first, { key: 'b', ctrlKey: true });
    const note = screen.getByLabelText('calculator.noteAria');
    expect(fireEvent.keyDown(note, { key: 'c', metaKey: true })).toBe(true);
    fireEvent.change(second, { target: { value: '3/' } });
    fireEvent.keyDown(second, { key: 'c', ctrlKey: true });
    fireEvent.keyDown(first, { key: 'c', metaKey: true, isComposing: true });
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('uses the latest row even if the window receives copy before the next render', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<ScratchpadApp />);
    const first = screen.getByLabelText(/expression/i);
    fireEvent.change(first, { target: { value: '5*6' } });
    fireEvent.keyDown(first, { key: 'Enter' });
    const next = screen.getAllByLabelText(/expression/i)[1];
    fireEvent.change(next, { target: { value: '60/5' } });
    await act(async () => {
      first.focus();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }));
      next.focus();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', metaKey: true }));
    });
    expect(writeText.mock.calls).toEqual([['30'], ['12']]);
  });

  it('switches dated sheets, restores the previous expression and shows history', () => {
    render(<ScratchpadApp />);
    const first = screen.getByLabelText(/expression/i);
    fireEvent.change(first, { target: { value: '11*4' } });
    fireEvent.keyDown(first, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'calculator.newSheet' }));
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    expect(tabs[0].textContent).toMatch(/\d{4}\/\d\d\/\d\d \d\d:\d\d/);
    fireEvent.click(tabs[1]);
    expect(screen.getByDisplayValue('11*4')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'calculator.historyTitle' }));
    expect(screen.getByText('= 44')).toBeDefined();
  });

  it('inserts keypad keys at the caret and dismisses the keypad before closing the window', () => {
    render(<ScratchpadApp />);
    const line = screen.getByLabelText(/expression/i) as HTMLTextAreaElement;
    fireEvent.change(line, { target: { value: '36' } });
    line.setSelectionRange(1, 1);
    fireEvent.click(screen.getByRole('button', { name: 'calculator.keypad' }));
    fireEvent.click(screen.getByRole('button', { name: '×' }));
    expect(line.value).toBe('3×6');
    expect(screen.getByText('18')).toBeDefined();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(bridge.send).not.toHaveBeenCalledWith('window.close', undefined);
    expect(document.activeElement).toBe(line);
  });

  it('routes the toolbar and Escape to the floating host, skipping IME composition', () => {
    render(<ScratchpadApp />);
    fireEvent.click(screen.getByRole('button', { name: 'clipboard.pinWindow' }));
    expect(bridge.send).toHaveBeenCalledWith('scratchpad.pin', { pinned: true });
    fireEvent.click(screen.getByRole('button', { name: 'calculator.more' }));
    fireEvent.click(screen.getByRole('button', { name: 'window.maximize' }));
    expect(bridge.send).toHaveBeenCalledWith('window.toggleMaximize', undefined);
    fireEvent.keyDown(document, { key: 'Escape', isComposing: true });
    expect(bridge.send).not.toHaveBeenCalledWith('window.close', undefined);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(bridge.send).toHaveBeenLastCalledWith('window.close', undefined);
  });
});
