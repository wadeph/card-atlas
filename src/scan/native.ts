import { requireOptionalNativeModule } from 'expo';
import { reconcileLines, type OcrScript, type ScanLine } from './lines';

export type { OcrScript, ScanLine } from './lines';

export interface ScanResult {
  text: string;
  qr: string[];
  lines: ScanLine[];
}

interface NativeScanner {
  recognize(uri: string, scripts: OcrScript[]): Promise<{ lines: ScanLine[]; qr: string[] }>;
  enhance(uri: string): Promise<string | null>;
  releaseEnhanced(uri: string): Promise<void>;
}

const scanner = requireOptionalNativeModule<NativeScanner>('CardAtlasScanner');

export function hasNativeScanner(): boolean {
  return Boolean(scanner);
}

function getScanner(): NativeScanner {
  if (!scanner) throw new Error('Business card OCR requires a CardAtlas native build.');
  return scanner;
}

export async function recognizeCard(uri: string, scripts: OcrScript[] = ['latin']): Promise<ScanResult> {
  const result = await getScanner().recognize(uri, scripts.length ? scripts : ['latin']);
  const lines = reconcileLines(result.lines);
  return { text: lines.map((line) => line.text.trim()).join('\n'), qr: [...new Set(result.qr)], lines };
}

/** Returns a disposable local JPEG, or null if the original should be used. */
export async function enhanceCard(uri: string): Promise<string | null> {
  return getScanner().enhance(uri);
}

export async function releaseEnhancedCard(uri: string): Promise<void> {
  await getScanner().releaseEnhanced(uri);
}
