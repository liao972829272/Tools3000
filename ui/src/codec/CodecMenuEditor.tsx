import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, GripVertical, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { TOOLS, type Tool } from './detect';
import { icons } from './icons';
import { saveMenu, useCodecMenu, type MenuLayout } from './menu';
import './CodecMenuEditor.css';

export function CodecMenuEditor() {
  const { t } = useTranslation();
  const { order, hidden, visible } = useCodecMenu();
  const [drag, setDrag] = useState<Tool | null>(null);
  const [target, setTarget] = useState<Tool | null>(null);
  const changed = hidden.length > 0 || order.some((id, index) => id !== TOOLS[index]);

  function save(layout: MenuLayout) {
    if (!saveMenu(layout)) toast.error(t('common.saveFailed'));
  }

  function move(from: number, to: number) {
    if (from < 0 || to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    next.splice(to, 0, next.splice(from, 1)[0]);
    save({ order: next, hidden });
  }

  function finishDrag() {
    setDrag(null);
    setTarget(null);
  }

  return (
    <div className="codec-menu-editor">
      <div className="cme-caption">
        <span>{t('toolSettings.menuHint')}</span>
        <button type="button" className="cme-reset" disabled={!changed}
          onClick={() => save({ order: [...TOOLS], hidden: [] })}>
          <RotateCcw size={14} />{t('common.reset')}
        </button>
      </div>
      <ol className="cme-list" aria-label={t('toolSettings.menu')}>
        {order.map((id, i) => {
          const label = t(`codec.${id}`);
          const Icon = icons[id];
          const shown = visible.includes(id);
          const last = shown && visible.length === 1;
          const position = drag && drag !== id && target === id
            ? (order.indexOf(drag) < i ? 'after' : 'before') : undefined;
          return (
            <li key={id} data-module={id} data-shown={shown} data-drop={position} data-drag={drag === id}
              onDragOver={event => {
                if (!drag) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setTarget(id);
              }}
              onDrop={event => {
                if (!drag) return;
                event.preventDefault();
                event.stopPropagation();
                move(order.indexOf(drag), i);
                finishDrag();
              }}>
              <span className="cme-drag" draggable onDragStart={event => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', id);
                setDrag(id);
              }} onDragEnd={finishDrag}>
                <GripVertical size={16} /><Icon size={16} /><span>{label}</span>
              </span>
              {([-1, 1] as const).map(step => {
                const action = step < 0 ? t('common.moveUp') : t('common.moveDown');
                return <button className="cme-move" key={step} type="button" disabled={i + step < 0 || i + step >= order.length}
                  title={action} aria-label={action + ' ' + label} onClick={() => move(i, i + step)}>
                  {step < 0 ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>;
              })}
              <label className="cme-toggle" title={last ? t('toolSettings.keepOne') : label}>
                <input type="checkbox" role="switch" aria-label={label} checked={shown} disabled={last}
                  onChange={() => save({ order, hidden: shown ? [...hidden, id] : hidden.filter(key => key !== id) })} />
                <span />
              </label>
            </li>
          );
        })}
      </ol>
      {visible.length === 1 && <small>{t('toolSettings.keepOne')}</small>}
    </div>
  );
}
