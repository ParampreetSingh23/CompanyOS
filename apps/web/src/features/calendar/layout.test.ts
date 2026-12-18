// Run from the repo root: pnpm --filter @companyos/shared exec tsx --test ../../apps/web/src/features/calendar/layout.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packColumns, rangeLabel, visibleDays } from './layout';

test('overlapping blocks share the width; separate ones keep it', () => {
  const placed = packColumns([
    { item: 'a', start: 540, end: 600 }, { item: 'b', start: 570, end: 630 }, { item: 'c', start: 600, end: 660 }, // a-b-c chain: 2 columns
    { item: 'd', start: 700, end: 730 },
  ]);
  const by = Object.fromEntries(placed.map((p) => [p.item, [p.col, p.cols]]));
  assert.deepEqual(by, { a: [0, 2], b: [1, 2], c: [0, 2], d: [0, 1] });
});

test('views start on Monday and label their range', () => {
  const anchor = new Date(2026, 10, 10);
  assert.equal(visibleDays('month', anchor).length, 42);
  assert.equal(visibleDays('month', anchor)[0]!.getDate(), 26); // Mon Oct 26
  assert.equal(rangeLabel('week', anchor), 'Nov 9 – 15, 2026');
  assert.equal(rangeLabel('month', anchor), 'November 2026');
});
