import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Check, Copy, Download, ImagePlus, Link2, LoaderCircle, QrCode, X } from 'lucide-react';
import { toast } from 'sonner';
import { exportScans, pixels, readPixels, remoteImage, scanBlob, type ExportKind, type Scan } from './qrTools';

type Props = {
  scans: Scan[];
  payload: string;
  onChange: (items: Scan[]) => void;
  onCopy: (index: number) => void;
  copied: number;
  active: boolean;
};

export function QrPanel({ scans, payload, onChange, onCopy, copied, active }: Props) {
  const { t } = useTranslation();
  const [address, setAddress] = useState('');
  const [kind, setKind] = useState<ExportKind>('xlsx');
  const [busy, setBusy] = useState('');
  const [camera, setCamera] = useState(false);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const job = useRef<AbortController | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const mode = useRef<'file' | 'camera' | null>(null);
  const latest = useRef(scans);
  useEffect(() => { latest.current = scans; }, [scans]);
  const good = scans.filter(item => !item.issue);

  const stop = useCallback(() => {
    job.current?.abort();
    job.current = null;
    mode.current = null;
    setBusy('');
    setCamera(false);
  }, []);

  const process = useCallback(async (files: File[], url?: string, dataUrl?: string) => {
    if (!files.length && !url && !dataUrl) return;
    stop();
    const ctrl = new AbortController();
    job.current = ctrl;
    mode.current = 'file';
    const { signal } = ctrl;
    const batch: Scan[] = [];
    const count = files.length || 1;
    const timer = url ? window.setTimeout(() => ctrl.abort(), 25000) : undefined;
    try {
      for (let i = 0; i < count; i++) {
        if (signal.aborted) break;
        const name = files[i]?.name || (url ? 'URL' : t('codec.image'));
        setBusy((i + 1) + ' / ' + count);
        try {
          const blob = url ? await remoteImage(url, signal) : dataUrl ?
            await (await fetch(dataUrl, { signal })).blob() : files[i];
          const value = await scanBlob(blob, signal);
          batch.push(value === null ? { name, value: '', issue: 'noCode' } : { name, value });
        } catch {
          batch.push({ name, value: '', issue: url ? 'urlFailed' : 'fileError' });
        }
      }
      if (job.current === ctrl) onChange(batch);
    } finally {
      window.clearTimeout(timer);
      if (job.current === ctrl) stop();
    }
  }, [onChange, stop, t]);

  useEffect(() => {
    if (!payload.startsWith('data:image/')) return;
    const timer = window.setTimeout(() => void process([], undefined, payload), 0);
    return () => window.clearTimeout(timer);
  }, [payload, process]);

  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (active && files.length) { event.preventDefault(); void process(files); }
    };
    const drop = (event: DragEvent) => {
      if (!active || !event.dataTransfer?.files.length) return;
      event.preventDefault();
      setOver(false);
      void process(Array.from(event.dataTransfer.files));
    };
    const hidden = () => { if (mode.current === 'camera') stop(); };
    const visibility = () => { if (document.hidden) hidden(); };
    document.addEventListener('paste', paste);
    document.addEventListener('drop', drop);
    window.addEventListener('pagehide', hidden);
    window.addEventListener('blur', hidden);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('paste', paste);
      document.removeEventListener('drop', drop);
      window.removeEventListener('pagehide', hidden);
      window.removeEventListener('blur', hidden);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [active, process, stop]);
  useEffect(() => () => { job.current?.abort(); job.current = null; }, []);
  useEffect(() => {
    if (active) return;
    const timer = window.setTimeout(() => { if (mode.current === 'camera') stop(); }, 0);
    return () => window.clearTimeout(timer);
  }, [active, stop]);

  const startCamera = async () => {
    stop();
    const ctrl = new AbortController();
    const { signal } = ctrl;
    mode.current = 'camera';
    job.current = ctrl;
    setCamera(true);
    let stream: MediaStream | undefined;
    const release = () => stream?.getTracks().forEach(track => track.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
      if (!video.current || signal.aborted) return;
      signal.addEventListener('abort', release, { once: true });
      const player = video.current;
      player.srcObject = stream;
      await player.play();
      let last: string | null = null;
      while (!signal.aborted && stream.active) {
        if (player.readyState >= 2) {
          const value = await readPixels(pixels(player), signal);
          if (value !== null && value !== last && !signal.aborted) {
            const item = { name: new Date().toLocaleTimeString(), value };
            const next = [item, ...latest.current].slice(0, 500);
            latest.current = next;
            onChange(next);
          }
          last = value;
        }
        await new Promise(resolve => window.setTimeout(resolve, 400));
      }
    } catch {
      if (!signal.aborted) toast.error(t('codec.cameraFailed'));
    } finally {
      release();
      if (job.current === ctrl) stop();
    }
  };

  const upload = () => picker.current?.click();
  const copyAll = async () => {
    try { await navigator.clipboard.writeText(good.map(item => item.value).join('\n')); toast.success(t('calculator.copied')); }
    catch { toast.error(t('calculator.copyFailed')); }
  };
  const download = () => exportScans([[t('common.name'), t('codec.result')],
    ...scans.map(item => [item.name, item.issue ? t(`codec.${item.issue}`) : item.value])], kind);
  let index = -1;
  return (
    <section className="cq-panel" aria-label={t('codec.qr')}>
      <input type="file" accept="image/*" multiple hidden ref={picker} onChange={event => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = '';
        void process(files);
      }} />
      <div className="cx-bar cq-actions">
        <button className="cx-primary" type="button" onClick={upload} disabled={!!busy || camera}><ImagePlus />{t('codec.upload')}</button>
        <button type="button" onClick={() => camera ? stop() : void startCamera()} aria-pressed={camera} disabled={!!busy}>
          <Camera />{camera ? t('common.close') : t('codec.camera')}</button>
        <form onSubmit={event => { event.preventDefault(); if (address.trim()) void process([], address.trim()); }}>
          <Link2 size={15} />
          <input type="url" value={address} onChange={e => setAddress(e.target.value)}
            placeholder={t('codec.imageUrl')} aria-label={t('codec.imageUrl')} disabled={!!busy || camera} />
          <button className="cx-link" type="submit" disabled={!address.trim() || !!busy || camera}>{t('codec.decode')}</button>
        </form>
      </div>
      <video ref={video} hidden={!camera} muted playsInline />
      {busy && <div className="cq-busy" role="status"><LoaderCircle size={18} />{busy}
        <button type="button" onClick={stop}>{t('common.cancel')}</button></div>}
      {!busy && !camera && <button className="cq-drop" onClick={upload} data-over={over} data-small={!!scans.length}
        onDragOver={() => setOver(true)} onDragLeave={() => setOver(false)} type="button">
        <QrCode /><strong>{t('codec.qrHint')}</strong>
        {!scans.length && <span>PNG · JPEG · GIF · WebP · BMP · 12 MiB</span>}
      </button>}
      {scans.length > 0 && <>
        <div className="cx-bar cq-tools">
          <strong>{t('codec.result')} · {good.length}/{scans.length}</strong>
          <span className="cx-fill" />
          <button type="button" disabled={!good.length} onClick={() => void copyAll()}><Copy />{t('codec.copyAll')}</button>
          <select value={kind} aria-label={t('common.export')} onChange={e => setKind(e.target.value as ExportKind)}>
            <option value="xlsx">Excel</option><option value="csv">CSV</option><option value="txt">TXT</option>
          </select>
          <button type="button" className="cx-link" onClick={download}><Download />{t('common.export')}</button>
          <button type="button" onClick={() => { stop(); onChange([]); }}><X />{t('common.clear')}</button>
        </div>
        <div className="cq-list">
          {scans.map((item, i) => {
            const row = item.issue ? -1 : ++index;
            return <article className="cq-item" key={i}>
              <div><small>{item.name}</small>
                {item.issue ? <p role="alert">{t(`codec.${item.issue}`)}</p> : <code dir="auto">{item.value}</code>}
              </div>
              {!item.issue && <button type="button" onClick={() => onCopy(row)} title={t('common.copy')}>
                {copied === row ? <Check /> : <Copy />}{row < 9 ? 'Alt+' + (row + 1) : t('common.copy')}
              </button>}
            </article>;
          })}
        </div>
      </>}
    </section>
  );
}
