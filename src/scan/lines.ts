export type OcrScript = 'latin' | 'chinese' | 'japanese' | 'korean';

export interface ScanLine {
  text: string;
  confidence: number;
  script?: OcrScript;
  language?: string;
  bounds?: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
}

function overlap(a: NonNullable<ScanLine['bounds']>, b: NonNullable<ScanLine['bounds']>): boolean {
  const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  const biggerArea = Math.max(a.width * a.height, b.width * b.height);
  return width > 0 && height > 0 && width * height >= biggerArea * 0.65;
}

function score(line: ScanLine): number {
  if (line.script === 'chinese' && /\p{Script=Han}/u.test(line.text)) return line.confidence + 0.03;
  if (line.script === 'japanese' && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(line.text)) return line.confidence + 0.03;
  if (line.script === 'korean' && /\p{Script=Hangul}/u.test(line.text)) return line.confidence + 0.03;
  return line.confidence;
}

/** Keeps the strongest reading where multiple Android recognizers detect the same line. */
export function reconcileLines(lines: ScanLine[]): ScanLine[] {
  // A single Vision pass can return distinct vertical or very closely spaced lines.
  if (new Set(lines.map((line) => line.script)).size <= 1) {
    return lines.filter((line) => line.text.trim().length > 0);
  }

  const candidates = lines.filter((line) => line.text.trim().length > 0).sort((a, b) => score(b) - score(a));
  const selected: ScanLine[] = [];
  for (const line of candidates) {
    const duplicate = selected.some((previous) => {
      if (previous.script === line.script) return false;
      if (previous.bounds && line.bounds) return overlap(previous.bounds, line.bounds);
      return previous.text.trim() === line.text.trim();
    });
    if (!duplicate) selected.push(line);
  }
  return selected.sort((a, b) => (a.bounds?.top ?? 1) - (b.bounds?.top ?? 1) || (a.bounds?.left ?? 1) - (b.bounds?.left ?? 1));
}
