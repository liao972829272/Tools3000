import jsQR from 'jsqr';

self.onmessage = ({ data }: MessageEvent<ImageData>) => {
  try {
    const code = jsQR(data.data, data.width, data.height, { inversionAttempts: 'attemptBoth' });
    self.postMessage({ value: code?.data ?? null });
  } catch {
    self.postMessage({ error: true });
  }
};
