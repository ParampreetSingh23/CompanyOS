// Run from the repo root: pnpm --filter @companyos/shared exec tsx --test ../../apps/web/src/features/assistant/markdown.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBlocks, parseInline } from './markdown';

test('blocks: paragraphs, bullets, quotes with continuation, headings', () => {
  assert.deepEqual(parseBlocks('Intro\nsecond line\n\n- one\n- two\n\n> quoted\ncontinued [1]\n\n## Title\nAfter'), [
    { type: 'p', text: 'Intro\nsecond line' },
    { type: 'list', items: ['one', 'two'] },
    { type: 'quote', text: 'quoted\ncontinued [1]' },
    { type: 'heading', text: 'Title' },
    { type: 'p', text: 'After' },
  ]);
});

test('inline: bold, italic, code, citations; underscores inside words are not italics', () => {
  assert.deepEqual(parseInline('**Up to 25 days** per `year` [2].'), [
    { type: 'bold', children: ['Up to 25 days'] }, ' per ', { type: 'code', text: 'year' }, ' ', { type: 'cite', index: 2 }, '.',
  ]);
  assert.deepEqual(parseInline('_Offline mode: set ANTHROPIC_API_KEY to enable answers._'), [
    { type: 'italic', children: ['Offline mode: set ANTHROPIC_API_KEY to enable answers.'] },
  ]);
  assert.deepEqual(parseInline('snake_case_name stays'), ['snake_case_name stays']);
});
