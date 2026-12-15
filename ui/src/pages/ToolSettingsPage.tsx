import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Keyboard, ListOrdered, Play, RotateCcw, SlidersHorizontal, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, CodeBadge, SettingGroup, SettingRow, Toggle } from '../components/UIKit';
import { HotkeyRecorder } from '../components/HotkeyRecorder';
import { HotkeyStatusBadge, type HotkeyEntry } from '../components/HotkeyStatusBadge';
import { bridgeRequest, useBridgeEvent } from '../hooks/useBridge';
import { localizeHotkeyConflictMessage } from '../utils/hotkeyConflictI18n';
import type { UtilityId } from '../config/settingsModules';
import { codecRecording, paperTint, tintLabels, tints, useCodecRecording, usePaperTint } from '../config/toolPreferences';
import { CodecMenuEditor } from '../codec/CodecMenuEditor';
import './ToolSettingsPage.css';

const tools = {
  codec: { name: 'Open Codec', shortcut: 'Ctrl+Alt+E', method: 'codec.show', label: 'codec.hotkey' },
  calculator: { name: 'Open Scratchpad', shortcut: 'Alt+C', method: 'scratchpad.show', label: 'calculator.hotkeyOpenScratchpad' },
} as const;

function PaperColor() {
  const { t } = useTranslation();
  const selected = usePaperTint();
  return (
    <SettingRow label={t('toolSettings.tint')} description={t('calculator.autoSaved')}>
      <div className="utility-settings__colors">
        {tints.map(tint => (
          <button key={tint} type="button" data-tint={tint} aria-label={t(tintLabels[tint])}
            title={t(tintLabels[tint])} aria-pressed={tint === selected}
            onClick={() => { if (!paperTint.write(tint)) toast.error(t('common.saveFailed')); }}>
            {tint === selected && <Check size={16} strokeWidth={3} />}
          </button>
        ))}
      </div>
    </SettingRow>
  );
}

function Recording() {
  const { t } = useTranslation();
  const record = useCodecRecording();
  return <Toggle id="codec-record-history" label={t('codec.record')} description={t('codec.retention')}
    checked={record} onChange={enabled => { if (!codecRecording.write(enabled)) toast.error(t('common.saveFailed')); }} />;
}

export default function ToolSettingsPage({ tool }: { tool: UtilityId }) {
  const { t } = useTranslation();
  const spec = tools[tool];
  const [entry, setEntry] = useState<HotkeyEntry>();
  const [saving, setSaving] = useState(false);
  const refresh = useCallback(() =>
    bridgeRequest<HotkeyEntry[]>('hotkey.getAll')
      .then(keys => setEntry(keys.find(key => key.name === spec.name)))
      .catch(() => { toast.error(t('general.loadFailed')); }), [spec, t]);
  useEffect(() => { void refresh(); }, [refresh]);
  useBridgeEvent('hotkeys:changed', refresh);

  const rebind = async (hotkey: string) => {
    if (saving || hotkey === entry?.shortcut) return;
    setSaving(true);
    try {
      const reply = await bridgeRequest<{ success: boolean; error?: string; conflictType?: string; conflictWith?: string }>(
        'hotkey.rebind', { name: spec.name, hotkey }, { silent: true },
      );
      if (!reply.success) {
        const description = localizeHotkeyConflictMessage(reply.conflictWith || reply.error, t, reply.conflictType);
        toast.error(t('hotkey.bindFailed'), { description });
      }
    } catch { toast.error(t('hotkey.bindFailed')); }
    finally {
      await refresh();
      setSaving(false);
    }
  };

  const open = async () => {
    try {
      if (!window.chrome?.webview) {
        window.open('?' + spec.method.split('.')[0] + '=1', '_blank', 'noopener');
        return;
      }
      const result = await bridgeRequest<{ success: boolean }>(spec.method);
      if (!result.success) toast.error(t('toolSettings.openFailed'));
    } catch { toast.error(t('toolSettings.openFailed')); }
  };
  const hints = tool === 'codec' ? [
    [t('toolSettings.copyRow'), 'Alt + 1–9'], [t('window.close'), 'Esc'],
  ] : [
    [t('calculator.hintEnter'), 'Enter'], [t('calculator.hintCopy'), 'Ctrl + C'],
    [t('calculator.hintNew'), 'Ctrl + N'], [t('window.close'), 'Esc'],
  ];

  return (
    <div className="utility-settings">
      <SettingGroup title={t('toolSettings.launch')} icon={<Zap size={16} />}
        actions={<Button variant="primary" size="sm" onClick={() => void open()}>
          <Play size={14} />{t('toolSettings.open')}
        </Button>}>
        <Card>
          <SettingRow label={<span className="utility-settings__label">{t(spec.label)}
            {entry && <HotkeyStatusBadge entry={entry} />}</span>}
            description={t('general.keyboardShortcutsDesc')}>
            <div className="utility-settings__controls">
              <HotkeyRecorder id={tool + '-hotkey'} value={entry?.shortcut ?? ''} disabled={!entry || saving}
                onChange={value => void rebind(value)} />
              <Button variant="ghost" size="sm" disabled={!entry || saving || entry.shortcut === spec.shortcut}
                title={t('common.reset') + ' · ' + spec.shortcut} ariaLabel={t('common.reset')}
                onClick={() => void rebind(spec.shortcut)}><RotateCcw size={15} />{t('common.reset')}</Button>
            </div>
          </SettingRow>
        </Card>
      </SettingGroup>
      <SettingGroup title={t('toolSettings.preferences')} icon={<SlidersHorizontal size={16} />}>
        <Card>{tool === 'codec' ? <Recording /> : <PaperColor />}</Card>
      </SettingGroup>
      {tool === 'codec' && (
        <SettingGroup title={t('toolSettings.menu')} icon={<ListOrdered size={16} />}>
          <Card><CodecMenuEditor /></Card>
        </SettingGroup>
      )}
      <SettingGroup title={t('toolSettings.keys')} icon={<Keyboard size={16} />}>
        <Card>{hints.map(([label, shortcut]) => (
          <SettingRow key={shortcut} label={label}><CodeBadge>{shortcut}</CodeBadge></SettingRow>
        ))}</Card>
      </SettingGroup>
    </div>
  );
}
