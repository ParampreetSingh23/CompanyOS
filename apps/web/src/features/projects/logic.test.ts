import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endPosition, positionBetween, sortTasks, suggestKey } from './logic';

test('a dropped card lands between its neighbours, or 1000 away from the only one', () => {
  assert.equal(positionBetween(1000, 2000), 1500);
  assert.equal(positionBetween(undefined, 2000), 1000);
  assert.equal(positionBetween(3000, undefined), 4000);
  assert.equal(positionBetween(undefined, undefined), 1000);
});

test('moving to a column appends after its last card', () => {
  const tasks = [{ status: 'TODO', position: 7000 }, { status: 'TODO', position: 8000 }, { status: 'DONE', position: 9000 }] as const;
  assert.equal(endPosition([...tasks], 'TODO'), 9000);
  assert.equal(endPosition([...tasks], 'BACKLOG'), 1000);
});

test('tasks sort by column, then position', () => {
  const sorted = sortTasks([{ status: 'DONE', position: 1 }, { status: 'TODO', position: 9 }, { status: 'TODO', position: 2 }] as const);
  assert.deepEqual(sorted.map((t) => `${t.status}:${t.position}`), ['TODO:2', 'TODO:9', 'DONE:1']);
});

test('project keys are suggested from the name and always start with a letter', () => {
  assert.equal(suggestKey('Platform Reliability'), 'PR');
  assert.equal(suggestKey('Hiring'), 'HIRI');
  assert.equal(suggestKey('2027 hiring plan'), 'HP');
  assert.equal(suggestKey('  '), '');
});
