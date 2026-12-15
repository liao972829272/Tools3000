import { bridgeRequest } from '../hooks/useBridge';
import type { PluginStatus } from '../pages/PluginsPage';

export type UtilityId = 'codec' | 'calculator';

// The desktop host owns the floating windows, while the core DLL owns plugins.
export async function loadSettingsModules(): Promise<PluginStatus[]> {
  const [plugins, tools] = await Promise.all([
    bridgeRequest<PluginStatus[]>('plugins.getAll'),
    bridgeRequest<PluginStatus[]>('plugins.getToolModules').catch(() => []),
  ]);
  const items = Array.isArray(plugins) ? plugins : [];
  if (!Array.isArray(tools)) return items;
  return [...items, ...tools.filter(tool => !items.some(item => item.id === tool.id))];
}

export function setModuleEnabled(id: string, enabled: boolean) {
  const method = id === 'codec' || id === 'calculator' ? 'plugins.setToolEnabled' : 'plugins.setEnabled';
  return bridgeRequest<{ success: boolean; restartRequired?: boolean; error?: string }>(
    method, { id, enabled }, { silent: true },
  );
}
