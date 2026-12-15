import { evaluateLine, type ScratchpadLine } from './scratchpadModel';

/** Render just this calculation, without capturing the desktop or other sheets. */
export async function copyLineImage(line: ScratchpadLine): Promise<void> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas');
  const width = 840;
  const rows: { text: string; size: number; right: boolean; color: string }[] = [];
  const wrap = (text: string, size: number, right = false, color = '#232b34') => {
    ctx.font = size + 'px "Segoe UI", sans-serif';
    let row = '';
    for (const char of text) {
      if (char === '\n' || ctx.measureText(row + char).width > width - 64) {
        rows.push({ text: row, size, right, color });
        if (rows.length > 120) throw new Error('Image too tall');
        row = '';
      }
      if (char !== '\n') row += char;
    }
    if (row) rows.push({ text: row, size, right, color });
  };
  wrap(line.input, 32);
  const result = evaluateLine(line.input);
  if (result) wrap('= ' + result.displayValue, 44, true, '#111111');
  if (line.note) wrap(line.note, 20, false, '#626262');
  canvas.width = width;
  canvas.height = rows.reduce((height, row) => height + row.size + 14, 46);
  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let y = 20;
  for (const row of rows) {
    ctx.font = row.size + 'px "Segoe UI", sans-serif';
    ctx.fillStyle = row.color;
    ctx.textAlign = row.right ? 'right' : 'left';
    y += row.size + 14;
    ctx.fillText(row.text, row.right ? width - 32 : 32, y);
  }
  const png = new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG unavailable')), 'image/png');
  });
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}
