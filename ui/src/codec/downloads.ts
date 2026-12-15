export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function downloadText(name: string, value: string) {
  downloadBlob(name, new Blob([name.endsWith('.csv') ? '\uFEFF' : '', value], { type: 'text/plain;charset=utf-8' }));
}
