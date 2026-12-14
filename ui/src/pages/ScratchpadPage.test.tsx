/* @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScratchpadPage } from './ScratchpadPage';
import { SCRATCHPAD_HISTORY_STORAGE_KEY, SCRATCHPAD_STORAGE_KEY } from '../calculator/scratchpadModel';

const toastSuccess = vi.fn();
const toastError = vi.fn();

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: string | { defaultValue?: string; index?: number }) => {
      if (typeof options === 'string') return options;
      if (options && typeof options === 'object' && options.defaultValue) {
        return options.defaultValue.replace('{{index}}', String(options.index ?? ''));
      }
      return key;
    },
  }),
}));

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
}));

const writeText = vi.fn().mockResolvedValue(undefined);

const getInputs = () => screen.getAllByLabelText(/expression|算式/i) as HTMLInputElement[];

describe('ScratchpadPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('shows a live result while typing and formats the value', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const input = getInputs()[0];
    await act(async () => {
      fireEvent.change(input, { target: { value: '12*36+8' } });
    });

    expect(screen.getByText('440')).toBeDefined();
  });

  it('carries the result into a new line on Enter and keeps the previous line intact', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const input = getInputs()[0];
    await act(async () => {
      fireEvent.change(input, { target: { value: '12*36' } });
    });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });

    const inputs = getInputs();
    expect(inputs).toHaveLength(2);
    expect(inputs[0].value).toBe('12*36');
    expect(inputs[1].value).toBe('432');
  });

  it('continues calculation from the carried value', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const first = getInputs()[0];
    await act(async () => {
      fireEvent.change(first, { target: { value: '100/4' } });
    });
    await act(async () => {
      fireEvent.keyDown(first, { key: 'Enter' });
    });

    const second = getInputs()[1];
    await act(async () => {
      fireEvent.change(second, { target: { value: `${second.value}*3` } });
    });

    expect(screen.getByText('75')).toBeDefined();
  });

  it('toggles a note with Ctrl+B and keeps the typed note', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const input = getInputs()[0];
    expect(screen.queryByLabelText(/note|备注/i)).toBeNull();

    await act(async () => {
      fireEvent.keyDown(input, { key: 'b', ctrlKey: true });
    });

    const note = screen.getByLabelText(/note|备注/i) as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(note, { target: { value: 'monthly budget' } });
    });
    expect((screen.getByLabelText(/note|备注/i) as HTMLTextAreaElement).value).toBe('monthly budget');
  });

  it('copies the result with Ctrl+C when there is no text selection', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const input = getInputs()[0];
    await act(async () => {
      fireEvent.change(input, { target: { value: '7*8' } });
    });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'c', ctrlKey: true });
    });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('56'));
    expect(toastSuccess).toHaveBeenCalled();
  });

  it('copies the result by clicking the value', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const input = getInputs()[0];
    await act(async () => {
      fireEvent.change(input, { target: { value: '9*9' } });
    });

    const value = screen.getByText('81');
    await act(async () => {
      fireEvent.click(value);
    });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('81'));
  });

  it('creates a new sheet with Ctrl+N and deletes it', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const first = getInputs()[0];
    await act(async () => {
      fireEvent.change(first, { target: { value: '1+1' } });
    });

    await act(async () => {
      fireEvent.keyDown(first, { key: 'n', ctrlKey: true });
    });

    // 新稿纸为当前稿纸，且内容为空
    expect(getInputs()).toHaveLength(1);
    expect(getInputs()[0].value).toBe('');
    expect(screen.getAllByRole('tab')).toHaveLength(2);

    await act(async () => {
      fireEvent.click(screen.getByText('Delete sheet'));
    });
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    // 删除后回落到剩余稿纸，原内容仍在
    expect(getInputs()[0].value).toBe('1+1');
  });

  it('clears the sheet with Ctrl+R while keeping a single empty line', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const first = getInputs()[0];
    await act(async () => {
      fireEvent.change(first, { target: { value: '5+5' } });
    });
    await act(async () => {
      fireEvent.keyDown(first, { key: 'Enter' });
    });
    expect(getInputs()).toHaveLength(2);

    await act(async () => {
      fireEvent.keyDown(getInputs()[0], { key: 'r', ctrlKey: true });
    });

    const inputs = getInputs();
    expect(inputs).toHaveLength(1);
    expect(inputs[0].value).toBe('');
  });

  it('navigates lines with ArrowUp/ArrowDown when the caret is at the boundary', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const first = getInputs()[0];
    await act(async () => {
      fireEvent.change(first, { target: { value: '1' } });
    });
    await act(async () => {
      fireEvent.keyDown(first, { key: 'Enter' });
    });

    const second = getInputs()[1];
    second.focus();
    second.setSelectionRange(0, 0);
    await act(async () => {
      fireEvent.keyDown(second, { key: 'ArrowUp' });
    });
    expect(document.activeElement).toBe(getInputs()[0]);
  });

  it('removes an empty extra line with Backspace', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const first = getInputs()[0];
    await act(async () => {
      fireEvent.change(first, { target: { value: '3*3' } });
    });
    await act(async () => {
      fireEvent.keyDown(first, { key: 'Enter' });
    });
    expect(getInputs()).toHaveLength(2);

    const second = getInputs()[1];
    await act(async () => {
      fireEvent.change(second, { target: { value: '' } });
    });
    await act(async () => {
      fireEvent.keyDown(second, { key: 'Backspace' });
    });

    expect(getInputs()).toHaveLength(1);
  });

  it('marks non-expression text as invalid instead of showing a result', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    await act(async () => {
      fireEvent.change(getInputs()[0], { target: { value: '*.pdf' } });
    });

    expect(screen.getByText('Invalid')).toBeDefined();
  });

  it('persists content to localStorage and restores it on remount', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    await act(async () => {
      fireEvent.change(getInputs()[0], { target: { value: '1024*2' } });
    });

    await waitFor(
      () => {
        const raw = window.localStorage.getItem(SCRATCHPAD_STORAGE_KEY);
        expect(raw).toBeTruthy();
        expect(raw).toContain('1024*2');
      },
      { timeout: 2000 },
    );

    cleanup();

    await act(async () => {
      render(<ScratchpadPage />);
    });
    expect(getInputs()[0].value).toBe('1024*2');
  });

  it('falls back to a clean sheet when stored data is corrupted', async () => {
    window.localStorage.setItem(SCRATCHPAD_STORAGE_KEY, '{not valid json');
    await act(async () => {
      render(<ScratchpadPage />);
    });
    expect(getInputs()).toHaveLength(1);
    expect(getInputs()[0].value).toBe('');
  });

  it('renames the current sheet in place', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const nameInput = screen.getByLabelText(/sheet name|稿纸名称|當前稿紙名稱/i) as HTMLInputElement;
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Q4 budget' } });
    });

    expect(screen.getByRole('tab').textContent).toContain('Q4 budget');
  });

  it('records history when a line is committed with Enter and hides it by default', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    // 默认不展开历史面板
    expect(screen.queryByText(/No history yet/i)).toBeNull();

    const first = getInputs()[0];
    await act(async () => {
      fireEvent.change(first, { target: { value: '12*36' } });
    });
    await act(async () => {
      fireEvent.keyDown(first, { key: 'Enter' });
    });

    await act(async () => {
      fireEvent.click(screen.getByTitle('Calculation history'));
    });

    expect(screen.getByText('12 × 36')).toBeDefined();
    expect(screen.getByText('432', { selector: '.calc-pad-history-value' })).toBeDefined();
  });

  it('shows the empty history hint when nothing has been committed', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    await act(async () => {
      fireEvent.click(screen.getByTitle('Calculation history'));
    });

    expect(screen.getByText(/No history yet/i)).toBeDefined();
  });

  it('does not record history for a line without a valid result', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const first = getInputs()[0];
    await act(async () => {
      fireEvent.change(first, { target: { value: '*.pdf' } });
    });
    await act(async () => {
      fireEvent.keyDown(first, { key: 'Enter' });
    });

    await act(async () => {
      fireEvent.click(screen.getByTitle('Calculation history'));
    });

    expect(screen.getByText(/No history yet/i)).toBeDefined();
  });

  it('persists history to its own storage key and restores it on remount', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const first = getInputs()[0];
    await act(async () => {
      fireEvent.change(first, { target: { value: '7*6' } });
    });
    await act(async () => {
      fireEvent.keyDown(first, { key: 'Enter' });
    });

    await waitFor(
      () => {
        const raw = window.localStorage.getItem(SCRATCHPAD_HISTORY_STORAGE_KEY);
        expect(raw).toBeTruthy();
        expect(raw).toContain('7');
      },
      { timeout: 2000 },
    );

    cleanup();

    await act(async () => {
      render(<ScratchpadPage />);
    });
    await act(async () => {
      fireEvent.click(screen.getByTitle('Calculation history'));
    });

    expect(screen.getByText('42', { selector: '.calc-pad-history-value' })).toBeDefined();
  });

  it('deletes a single history record and clears all history', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const first = getInputs()[0];
    await act(async () => {
      fireEvent.change(first, { target: { value: '10/4' } });
    });
    await act(async () => {
      fireEvent.keyDown(first, { key: 'Enter' });
    });
    const second = getInputs()[1];
    await act(async () => {
      fireEvent.change(second, { target: { value: '3+3' } });
    });
    await act(async () => {
      fireEvent.keyDown(second, { key: 'Enter' });
    });

    await act(async () => {
      fireEvent.click(screen.getByTitle('Calculation history'));
    });
    expect(screen.getAllByTitle('Delete this record')).toHaveLength(2);

    await act(async () => {
      fireEvent.click(screen.getAllByTitle('Delete this record')[0]);
    });
    expect(screen.getAllByTitle('Delete this record')).toHaveLength(1);

    await act(async () => {
      fireEvent.click(screen.getByTitle('Clear all calculation history'));
    });
    expect(screen.getByText(/No history yet/i)).toBeDefined();
  });

  it('inserts a history record back into the current sheet', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const first = getInputs()[0];
    await act(async () => {
      fireEvent.change(first, { target: { value: '8*8' } });
    });
    await act(async () => {
      fireEvent.keyDown(first, { key: 'Enter' });
    });

    await act(async () => {
      fireEvent.click(screen.getByTitle('Calculation history'));
    });
    await act(async () => {
      fireEvent.click(screen.getAllByTitle(/Insert this result back/i)[0]);
    });

    const inputs = getInputs();
    expect(inputs[inputs.length - 1].value).toBe('64');
  });

  it('attaches the committed note and sheet name to the history record', async () => {
    await act(async () => {
      render(<ScratchpadPage />);
    });

    const nameInput = screen.getByLabelText(/sheet name|稿纸名称|當前稿紙名稱/i) as HTMLInputElement;
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Ops budget' } });
    });

    const first = getInputs()[0];
    await act(async () => {
      fireEvent.change(first, { target: { value: '5*5' } });
    });
    await act(async () => {
      fireEvent.keyDown(first, { key: 'b', ctrlKey: true });
    });
    const note = screen.getByLabelText(/note|备注/i) as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(note, { target: { value: 'quarterly' } });
    });
    await act(async () => {
      fireEvent.keyDown(first, { key: 'Enter' });
    });

    await act(async () => {
      fireEvent.click(screen.getByTitle('Calculation history'));
    });

    expect(screen.getByText('quarterly', { selector: '.calc-pad-history-note' })).toBeDefined();
  });
});
