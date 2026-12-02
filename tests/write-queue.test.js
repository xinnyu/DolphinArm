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
  }, { noResponseDelayMs: 0 });

  await Promise.all([
    queue.write([1]),
    queue.write([2]),
    queue.write([3])
  ]);

  assert.deepEqual(calls, [[1], [2], [3]]);
});

test('coalesces rapid high-frequency updates while guaranteeing the final value is written', async () => {
  const calls = [];
  let releaseFirst;
  const firstInFlight = new Promise((resolve) => {
    releaseFirst = resolve;
  });

  const queue = createWriteQueue({
    write(data) {
      calls.push(data);
      if (data[3] === 10) return firstInFlight;
      return Promise.resolve();
    }
  }, { noResponseDelayMs: 0 });

  const p1 = queue.write([0xa5, 0xa5, 0x01, 10, 0, 180, 0, 0], { coalesceKey: 'servo' });
  const p2 = queue.write([0xa5, 0xa5, 0x01, 20, 0, 180, 0, 0], { coalesceKey: 'servo' });
  const p3 = queue.write([0xa5, 0xa5, 0x01, 30, 0, 180, 0, 0], { coalesceKey: 'servo' });
  const p4 = queue.write([0xa5, 0xa5, 0x01, 45, 0, 180, 0, 0], { coalesceKey: 'servo' });

  releaseFirst();
  await Promise.all([p1, p2, p3, p4]);

  assert.deepEqual(calls, [
    [0xa5, 0xa5, 0x01, 10, 0, 180, 0, 0],
    [0xa5, 0xa5, 0x01, 45, 0, 180, 0, 0]
  ]);
});

test('urgent stop/reset preempts and drops queued coalesced slider frames', async () => {
  const calls = [];
  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });

  const queue = createWriteQueue({
    write(data) {
      calls.push(data);
      if (calls.length === 1) return firstGate;
      return Promise.resolve();
    }
  }, { noResponseDelayMs: 0 });

  const p1 = queue.write([0xa5, 0xa5, 0x01, 10, 0, 180, 0, 0], { coalesceKey: 'servo' });
  const p2 = queue.write([0xa5, 0xa5, 0x01, 80, 0, 180, 0, 0], { coalesceKey: 'servo' });
  const pStop = queue.write([0xa5, 0xa5, 0x02, 0, 0, 0], { urgent: true, dropCoalesced: true });

  releaseFirst();
  await Promise.all([p1, p2, pStop]);

  assert.deepEqual(calls, [
    [0xa5, 0xa5, 0x01, 10, 0, 180, 0, 0],
    [0xa5, 0xa5, 0x02, 0, 0, 0]
  ]);
});

test('deduplicates repeated continuous movement commands and recovers after a write failure', async () => {
  const calls = [];
  let failOnce = true;
  const queue = createWriteQueue({
    write(data) {
      calls.push(data);
      if (failOnce) {
        failOnce = false;
        return Promise.reject(new Error('transient ble error'));
      }
      return Promise.resolve();
    }
  }, { noResponseDelayMs: 0 });

  await assert.rejects(() => queue.writeContinuous([0xa5, 0xa5, 0x02, 1, 0, 0]), /transient/);
  // Because the first write failed, retrying the exact same direction must NOT be deduplicated away
  await queue.writeContinuous([0xa5, 0xa5, 0x02, 1, 0, 0]);
  await queue.writeContinuous([0xa5, 0xa5, 0x02, 1, 0, 0]);
  await queue.writeContinuous([0xa5, 0xa5, 0x02, 0, 0, 0]);

  assert.deepEqual(calls, [
    [0xa5, 0xa5, 0x02, 1, 0, 0],
    [0xa5, 0xa5, 0x02, 1, 0, 0],
    [0xa5, 0xa5, 0x02, 0, 0, 0]
  ]);
});

test('times out hung BLE writes so subsequent commands are not deadlocked', async () => {
  const calls = [];
  const queue = createWriteQueue({
    write(data) {
      calls.push(data);
      if (data[0] === 1) return new Promise(() => {});
      return Promise.resolve('ok');
    }
  }, { timeoutMs: 30, noResponseDelayMs: 0 });

  await assert.rejects(() => queue.write([1]), /超时/);
  const result = await queue.write([2]);
  assert.equal(result, 'ok');
  assert.deepEqual(calls, [[1], [2]]);
});

test('clearPending rejects queued frames on disconnect', async () => {
  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const calls = [];
  const queue = createWriteQueue({
    write(data) {
      calls.push(data);
      return firstGate;
    }
  }, { noResponseDelayMs: 0 });

  const p1 = queue.write([1]);
  const p2 = queue.write([2]);
  assert.equal(queue.getPendingCount(), 1);
  queue.clearPending('disconnected');
  assert.equal(queue.getPendingCount(), 0);

  await assert.rejects(() => p2, /disconnected/);
  releaseFirst();
  await p1;
  assert.deepEqual(calls, [[1]]);
});
