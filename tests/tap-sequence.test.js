const test = require('node:test');
const assert = require('node:assert/strict');

const { createTapSequence } = require('../miniprogram/utils/tap-sequence');

test('fires only after the configured tap count', () => {
  let hits = 0;
  const sequence = createTapSequence(3, 300, () => {
    hits += 1;
  });

  sequence.tap();
  sequence.tap();
  assert.equal(hits, 0);
  sequence.tap();
  assert.equal(hits, 1);
});

test('resets after a match so another triple tap is required', () => {
  let hits = 0;
  const sequence = createTapSequence(3, 300, () => {
    hits += 1;
  });

  sequence.tap();
  sequence.tap();
  sequence.tap();
  sequence.tap();
  sequence.tap();

  assert.equal(hits, 1);
});
