import { digestStream } from './hash';

// One pass, 1 MiB at a time. The caller terminates this worker on cancellation.
self.onmessage = async ({ data }: MessageEvent<File>) => {
  try {
    const hash = digestStream();
    const block = 1024 * 1024;
    let lastPercent = -1;
    for (let offset = 0; offset < data.size; offset += block) {
      const bytes = await data.slice(offset, offset + block).arrayBuffer();
      hash.update(new Uint8Array(bytes));
      const progress = Math.floor(((offset + bytes.byteLength) / data.size) * 100);
      if (progress !== lastPercent) self.postMessage({ progress });
      lastPercent = progress;
    }
    self.postMessage({ hashes: hash.finish() });
  } catch {
    self.postMessage({ error: true });
  }
};
