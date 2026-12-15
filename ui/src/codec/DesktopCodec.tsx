import { useEffect } from 'react';
import { WindowResizeHandles } from '../components/WindowResizeHandles';
import { bridgeRequest, useBridgeEvent } from '../hooks/useBridge';
import { useAppearance } from '../hooks/useAppearance';
import CodecApp, { type WindowState } from './CodecApp';

function command(name: string, data?: Record<string, unknown>) {
  void bridgeRequest(name, data).catch(console.error);
}

function Frame({ maximized, onState }: { maximized: boolean; onState: (state: WindowState) => void }) {
  useAppearance();
  useBridgeEvent('codec:state', raw => onState(raw as WindowState));
  useEffect(() => { command('codec.ready'); }, []);
  return maximized ? null : <WindowResizeHandles showMaximizedCheck={false} />;
}

const host = { Frame, command };
export default function DesktopCodec() {
  return <CodecApp host={window.chrome?.webview ? host : undefined} />;
}
