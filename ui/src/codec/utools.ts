// Register the plugin entry synchronously, before React or a language pack loads.
export interface PluginAction { type: string; code: string; payload: unknown }
interface UTools {
  onPluginEnter(fn: (action: PluginAction) => void): void;
  outPlugin(): void;
}
export const pluginHost = (window as Window & { utools?: UTools }).utools;
let nextAction: PluginAction | undefined;
let listener: ((action: PluginAction) => void) | undefined;
pluginHost?.onPluginEnter((action) => {
  if (listener) listener(action);
  else nextAction = action;
});
export function subscribePlugin(fn: (action: PluginAction) => void) {
  listener = fn;
  if (nextAction) {
    const action = nextAction;
    nextAction = undefined;
    queueMicrotask(() => listener?.(action));
  }
  return () => { if (listener === fn) listener = undefined; };
}
