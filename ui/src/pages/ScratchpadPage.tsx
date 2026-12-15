import { useTranslation } from 'react-i18next';
import { Check, Copy, Eraser, History, Plus, Trash2, X } from 'lucide-react';
import { Button, Card, CodeBadge } from '../components/UIKit';
import { evaluateLine, MAX_SHEETS } from '../calculator/scratchpadModel';
import { useScratchpad } from '../calculator/useScratchpad';
import './ScratchpadPage.css';

const HISTORY_VISIBLE_LIMIT = 50;

/** Embedded view for browser previews and older hosts without a floating window. */
export function ScratchpadPage() {
  const { t } = useTranslation();
  const {
    state, activeSheet, inputRefs, inputWrappers, openNoteLineId, copiedTarget,
    addSheet, selectSheet, deleteActiveSheet, renameActiveSheet, clearActiveSheet,
    setLineInput, setLineNote, handleLineKeyDown, addLineAtEnd, copyValue, sheetLabel,
    history, historyOpen, setHistoryOpen, clearAllHistory, restoreHistoryEntry, removeHistory,
  } = useScratchpad();

  const footer = (
    <div className="calc-pad-footer">
      <div className="calc-pad-shortcuts">
        <CodeBadge variant="muted">Enter</CodeBadge>
        <span>{t('calculator.hintEnter', 'Carry the result to the next line')}</span>
        <CodeBadge variant="muted">Ctrl+B</CodeBadge>
        <span>{t('calculator.hintNote', 'Toggle a note')}</span>
        <CodeBadge variant="muted">Ctrl / Cmd + C</CodeBadge>
        <span>{t('calculator.hintCopy', 'Copy the result')}</span>
        <CodeBadge variant="muted">Ctrl+N</CodeBadge>
        <span>{t('calculator.hintNew', 'New sheet')}</span>
        <CodeBadge variant="muted">Ctrl+R</CodeBadge>
        <span>{t('calculator.hintClear', 'Clear this sheet')}</span>
      </div>
      <span className="calc-pad-autosave" role="status">
        {t('calculator.autoSaved', 'Saved automatically on this device')}
      </span>
    </div>
  );

  const sheetName = (
    <input
      type="text"
      className="calc-pad-sheet-name"
      value={activeSheet.name}
      onChange={(event) => renameActiveSheet(event.target.value)}
      placeholder={t('calculator.sheetNamePlaceholder', 'Name this sheet')}
      aria-label={t('calculator.sheetNameAria', 'Current sheet name')}
      maxLength={64}
      spellCheck={false}
    />
  );

  return (
    <div className="calc-pad-page" data-history={historyOpen}>
      <Card className="calc-pad-sheets-card">
        <div className="calc-pad-sheet-bar" role="tablist" aria-label={t('calculator.sheetsAria', 'Scratchpad sheets')}>
          {state.sheets.map((sheet, index) => {
            const isActive = sheet.id === activeSheet.id;
            return (
              <button
                key={sheet.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`calc-pad-sheet-chip ${isActive ? 'calc-pad-sheet-chip--active' : ''}`}
                onClick={() => selectSheet(sheet.id)}
                title={sheetLabel(sheet, index)}
              >
                <span className="calc-pad-sheet-chip__name">{sheetLabel(sheet, index)}</span>
                <span className="calc-pad-sheet-chip__count">{sheet.lines.length}</span>
              </button>
            );
          })}
          <button
            type="button"
            className="calc-pad-sheet-add"
            onClick={addSheet}
            disabled={state.sheets.length >= MAX_SHEETS}
            title={t('calculator.newSheetTip', 'New sheet (Ctrl+N)')}
            aria-label={t('calculator.newSheetTip', 'New sheet (Ctrl+N)')}
          >
            <Plus size={14} aria-hidden="true" />
            <span>{t('calculator.newSheet', 'New sheet')}</span>
          </button>
        </div>

        <div className="calc-pad-sheet-tools">
          {sheetName}
          <div className="calc-pad-sheet-actions">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setHistoryOpen((prev) => !prev)}
              aria-expanded={historyOpen}
              title={t('calculator.historyTitle', 'Calculation history')}
            >
              <History size={14} aria-hidden="true" />
              <span>{t('calculator.historyTitle', 'Calculation history')}</span>
              {history.length > 0 && (
                <span className="calc-pad-history-badge">{history.length}</span>
              )}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={clearActiveSheet}
              ariaLabel={t('calculator.clear', 'Clear')}
              title={t('calculator.clearTip', 'Clear this sheet (Ctrl+R / Alt+R)')}
            >
              <Eraser size={14} aria-hidden="true" />
              <span>{t('calculator.clear', 'Clear')}</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={deleteActiveSheet}
              ariaLabel={t('calculator.deleteSheet', 'Delete sheet')}
              title={t('calculator.deleteSheetTip', 'Delete this sheet')}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>{t('calculator.deleteSheet', 'Delete sheet')}</span>
            </Button>
          </div>
        </div>
        {activeSheet.lines.length === 1 && activeSheet.lines[0].input === '' && activeSheet.lines[0].note === '' && (
          <span className="calc-pad-hint">
            {t('calculator.startHint', 'Type an expression — results update as you type')}
          </span>
        )}
      </Card>

      <Card className="calc-pad-lines-card">
        <div className="calc-pad-lines">
          {activeSheet.lines.map((line, index) => {
            const result = evaluateLine(line.input);
            const noteVisible = openNoteLineId === line.id || line.note !== '';
            const isCopied = copiedTarget?.sheetId === activeSheet.id && copiedTarget.lineId === line.id;
            return (
              <div
                key={line.id}
                className="calc-pad-line"
                ref={(element) => {
                  if (element) inputWrappers.current.set(line.id, element);
                  else inputWrappers.current.delete(line.id);
                }}
              >
                <span className="calc-pad-index" aria-hidden="true">{index + 1}</span>
                <div className="calc-pad-main">
                  <input
                    ref={(element) => {
                      if (element) inputRefs.current.set(line.id, element);
                      else inputRefs.current.delete(line.id);
                    }}
                    type="text"
                    className="calc-pad-input"
                    value={line.input}
                    onChange={(event) => setLineInput(index, event.target.value)}
                    onKeyDown={(event) => handleLineKeyDown(event, index)}
                    placeholder={t('calculator.linePlaceholder', 'Enter an expression, e.g. 12 * 36 + 8')}
                    aria-label={t('calculator.lineAria', { index: index + 1, defaultValue: 'Line {{index}} expression' })}
                    spellCheck={false}
                    autoComplete="off"
                  />
                  {noteVisible && (
                    <textarea
                      className="calc-pad-note"
                      value={line.note}
                      onChange={(event) => setLineNote(index, event.target.value)}
                      placeholder={t('calculator.notePlaceholder', 'Note for this line')}
                      aria-label={t('calculator.noteAria', { index: index + 1, defaultValue: 'Line {{index}} note' })}
                      rows={1}
                      spellCheck={false}
                    />
                  )}
                </div>
                <div className="calc-pad-result">
                  {result ? (
                    <button
                      type="button"
                      className={`calc-pad-result-value ${isCopied ? 'calc-pad-result-value--copied' : ''}`}
                      onClick={() => void copyValue(result.copyValue, activeSheet.id, line.id)}
                      title={t('calculator.copyResultTip', 'Click to copy the result')}
                    >
                      <span className="calc-pad-equals" aria-hidden="true">=</span>
                      <span className="calc-pad-value">{result.displayValue}</span>
                      <span className="calc-pad-copy-icon" aria-hidden="true">
                        {isCopied ? <Check size={13} /> : <Copy size={13} />}
                      </span>
                    </button>
                  ) : (
                    line.input.trim() !== '' && (
                      <span className="calc-pad-invalid" title={t('calculator.invalidTip', 'This line is not a valid expression')}>
                        {t('calculator.invalid', 'Invalid')}
                      </span>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <button type="button" className="calc-pad-add-line" onClick={addLineAtEnd}>
          <Plus size={14} aria-hidden="true" />
          <span>{t('calculator.addLine', 'Add line')}</span>
        </button>

        {footer}
      </Card>

      {historyOpen && (
        <Card
          className="calc-pad-history-card"
          title={t('calculator.historyTitle', 'Calculation history')}
          subtitle={t('calculator.historyCount', {
            count: history.length,
            defaultValue: '{{count}} records',
          })}
          headerAction={
            history.length > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={clearAllHistory}
                title={t('calculator.historyClearTip', 'Clear all calculation history')}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>{t('calculator.historyClear', 'Clear history')}</span>
              </Button>
            ) : undefined
          }
        >
          {history.length === 0 ? (
            <p className="calc-pad-history-empty">
              {t('calculator.historyEmpty', 'No history yet — press Enter on any line to keep it')}
            </p>
          ) : (
            <ul className="calc-pad-history-list">
              {history.slice(0, HISTORY_VISIBLE_LIMIT).map((entry) => (
                <li key={entry.id} className="calc-pad-history-item">
                  <div className="calc-pad-history-main">
                    <span className="calc-pad-history-expr">{entry.expression}</span>
                    <span className="calc-pad-history-value">
                      <span className="calc-pad-equals" aria-hidden="true">=</span>
                      {entry.displayValue}
                    </span>
                  </div>
                  {entry.note && <span className="calc-pad-history-note">{entry.note}</span>}
                  <div className="calc-pad-history-actions">
                    <button
                      type="button"
                      className="calc-pad-history-icon"
                      onClick={() => restoreHistoryEntry(entry)}
                      title={t('calculator.historyInsertTip', 'Insert this result back into the current sheet')}
                      aria-label={t('calculator.historyInsertTip', 'Insert this result back into the current sheet')}
                    >
                      <Plus size={13} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="calc-pad-history-icon"
                      onClick={() => removeHistory(entry.id)}
                      title={t('calculator.historyDeleteTip', 'Delete this record')}
                      aria-label={t('calculator.historyDeleteTip', 'Delete this record')}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
