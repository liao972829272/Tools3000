import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import qrcode from 'qrcode-generator';
import jsQR from 'jsqr';
import { convert, defaults } from './engine';
import { workbook } from './qrTools';

function generate(text: string, inverted = false) {
  qrcode.stringToBytes = s => [...new TextEncoder().encode(s)];
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const n = code.getModuleCount();
  const width = (n + 8) * 6;
  const rgba = new Uint8ClampedArray(width * width * 4);
  for (let x = 0; x < width; x++) for (let y = 0; y < width; y++) {
    const row = Math.floor(y / 6) - 4;
    const col = Math.floor(x / 6) - 4;
    const dark = row >= 0 && row < n && col >= 0 && col < n && code.isDark(row, col);
    const i = 4 * (y * width + x);
    rgba.fill(dark !== inverted ? 0 : 255, i, i + 3);
    rgba[i + 3] = 255;
  }
  return jsQR(rgba, width, width, { inversionAttempts: 'attemptBoth' })?.data;
}

describe('QR', () => {
  it.each(['中文扫码 🌐', 'https://example.org/a?x=1&y=2', '0001200', 'line 1\nline 2'])('decodes %s', text => {
    expect(generate(text)).toBe(text);
    expect(generate(text, true)).toBe(text);
  });
  it('ignores failed images when numbering Alt+digit copies', () => {
    const result = convert({ ...defaults, tool: 'qr', scans: [
      { name: 'a', value: '', issue: 'noCode' }, { name: 'b', value: '01234' },
    ] });
    expect(result.rows).toEqual([{ label: 'b', value: '01234' }]);
  });
  it('exports string cells without evaluating formulas or losing leading zeroes', () => {
    const zip = unzipSync(workbook([['source', 'text'], ['a&b', '=1+2'], ['c','01234']]));
    const sheet = strFromU8(zip['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('a&amp;b');
    expect(sheet).toContain('01234');
    expect(sheet).toContain('=1+2');
    expect(sheet).not.toContain('<f>');
  });
});
