import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconcileLines, type ScanLine } from './lines';

const firstRow = { left: 0.1, top: 0.2, width: 0.3, height: 0.04 };

test('reconciles overlapping readings while retaining other scripts and reading order', () => {
  const candidates: ScanLine[] = [
    { text: 'Sales', script: 'latin', confidence: 0.94, bounds: { ...firstRow, top: 0.36 } },
    { text: 'Li', script: 'latin', confidence: 0.76, bounds: firstRow },
    { text: '李雷', script: 'chinese', confidence: 0.83, bounds: { ...firstRow, left: 0.11 } },
    { text: 'Sales', script: 'chinese', confidence: 0.67, bounds: { ...firstRow, top: 0.36 } },
  ];
  assert.deepEqual(reconcileLines(candidates).map(({ text }) => text), ['李雷', 'Sales']);
});

test('retains multiple distinct lines detected by one engine', () => {
  const adjacent: ScanLine[] = [
    { text: '山田', confidence: 0.81, bounds: firstRow },
    { text: '東京', confidence: 0.78, bounds: { ...firstRow, left: 0.12 } },
    { text: ' ', confidence: 0.43 },
  ];
  assert.deepEqual(reconcileLines(adjacent).map(({ text }) => text), ['山田', '東京']);
});
