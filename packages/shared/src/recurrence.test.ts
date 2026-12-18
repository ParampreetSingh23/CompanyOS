import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expandOccurrences, nextOccurrence } from './recurrence';

const d = (s: string) => new Date(s);

test('non-recurring event only appears when it overlaps the window', () => {
  const s = d('2026-03-10T09:00:00Z'), e = d('2026-03-10T10:00:00Z');
  assert.equal(expandOccurrences(s, e, null, d('2026-03-01T00:00:00Z'), d('2026-04-01T00:00:00Z')).length, 1);
  assert.equal(expandOccurrences(s, e, null, d('2026-04-01T00:00:00Z'), d('2026-05-01T00:00:00Z')).length, 0);
});

test('weekly recurrence jumps straight to the window and respects until', () => {
  const s = d('2020-01-06T09:00:00Z'), e = d('2020-01-06T09:30:00Z');
  const occ = expandOccurrences(s, e, { freq: 'WEEKLY', interval: 2, until: '2026-03-20T00:00:00Z' }, d('2026-03-01T00:00:00Z'), d('2026-04-01T00:00:00Z'));
  // 2020-01-06 + 322 weeks = 2026-03-09 (on the fortnightly grid); 03-23 is past `until`.
  assert.deepEqual(occ.map((o) => o.start.toISOString()), ['2026-03-09T09:00:00.000Z']);
});

test('monthly on the 31st skips short months', () => {
  const s = d('2026-01-31T12:00:00Z');
  const occ = expandOccurrences(s, s, { freq: 'MONTHLY', interval: 1 }, d('2026-01-01T00:00:00Z'), d('2026-06-01T00:00:00Z'));
  assert.deepEqual(occ.map((o) => o.start.getUTCMonth()), [0, 2, 4]);
});

test('nextOccurrence finds the following instance or null once ended', () => {
  const s = d('2026-01-01T08:00:00Z');
  assert.equal(nextOccurrence(s, { freq: 'DAILY', interval: 1 }, d('2026-01-05T08:00:00Z'))?.toISOString(), '2026-01-06T08:00:00.000Z');
  assert.equal(nextOccurrence(s, { freq: 'DAILY', interval: 1, until: '2026-01-03T00:00:00Z' }, d('2026-01-05T00:00:00Z')), null);
  assert.equal(nextOccurrence(s, null, d('2026-02-01T00:00:00Z')), null);
});
