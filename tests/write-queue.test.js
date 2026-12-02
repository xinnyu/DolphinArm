const test = require('node:test');
const assert = require('node:assert/strict');

const { createWriteQueue } = require('../miniprogram/utils/write-queue');

test('serializes writes and preserves request order', async () => {
  const calls = [];
  const queue = createWriteQueue({
    write(data) {
      calls.push(data);
      return new Promise((resolve) => setTimeout(resolve, data[0] === 1 ? 20 : 0));
    }
  });

  await Promise.all([
    queue.write([1]),
    queue.write([2]),
    queue.write([3])
  ]);

  assert.deepEqual(calls, [[1], [2], [3]]);
});

test('deduplicates repeated continuous movement commands', async () => {
  const calls = [];
  const queue = createWriteQueue({
    write(data) {
      calls.push(data);
      return Promise.resolve();
    }
  });

  await queue.writeContinuous([0xa5, 0xa5, 0x02, 1, 0, 0]);
  await queue.writeContinuous([0xa5, 0xa5, 0x02, 1, 0, 0]);
  await queue.writeContinuous([0xa5, 0xa5, 0x02, 0, 0, 0]);

  assert.deepEqual(calls, [
    [0xa5, 0xa5, 0x02, 1, 0, 0],
    [0xa5, 0xa5, 0x02, 0, 0, 0]
  ]);
});
