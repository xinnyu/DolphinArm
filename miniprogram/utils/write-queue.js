function sameBytes(left, right) {
  if (!left || !right || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function cloneBytes(data) {
  return Array.prototype.slice.call(data);
}

function withTimeout(promise, timeoutMs) {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('蓝牙写入超时'));
    }, timeoutMs);
    Promise.resolve(promise).then(
      (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function waitMs(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createWriteQueue(adapter, config) {
  const settings = Object.assign({
    timeoutMs: 1200,
    noResponseDelayMs: 10
  }, config);

  const pending = [];
  let running = false;
  let lastContinuous = null;
  let lastContinuousPromise = Promise.resolve();

  function settleTaskResolvers(task, isError, value) {
    for (let index = 0; index < task.waiters.length; index += 1) {
      const waiter = task.waiters[index];
      if (isError) {
        waiter.reject(value);
      } else {
        waiter.resolve(value);
      }
    }
  }

  async function drain() {
    if (running) return;
    running = true;
    try {
      while (pending.length > 0) {
        const task = pending.shift();
        try {
          const result = await withTimeout(
            adapter.write(task.bytes, task.options),
            task.options.timeoutMs != null ? task.options.timeoutMs : settings.timeoutMs
          );
          settleTaskResolvers(task, false, result);
          if (task.options.withResponse === false && settings.noResponseDelayMs > 0) {
            await waitMs(settings.noResponseDelayMs);
          }
        } catch (error) {
          if (task.isContinuous && sameBytes(lastContinuous, task.bytes)) {
            lastContinuous = null;
          }
          settleTaskResolvers(task, true, error);
        }
      }
    } finally {
      running = false;
      if (pending.length > 0) {
        drain();
      }
    }
  }

  function enqueue(data, options, meta) {
    const opts = Object.assign({}, options);
    const bytes = cloneBytes(data);
    const isContinuous = Boolean(meta && meta.isContinuous);

    if (opts.dropCoalesced) {
      for (let index = pending.length - 1; index >= 0; index -= 1) {
        const item = pending[index];
        if (!item.options.urgent && (item.options.coalesceKey || item.isContinuous)) {
          pending.splice(index, 1);
          settleTaskResolvers(item, false, { skipped: true });
        }
      }
    }

    if (opts.coalesceKey && !opts.urgent) {
      const existing = pending.find(
        (item) => !item.options.urgent && item.options.coalesceKey === opts.coalesceKey
      );
      if (existing) {
        existing.bytes = bytes;
        existing.options = opts;
        existing.isContinuous = isContinuous;
        return new Promise((resolve, reject) => {
          existing.waiters.push({ resolve, reject });
        });
      }
    }

    const task = {
      bytes,
      options: opts,
      isContinuous,
      waiters: []
    };

    const promise = new Promise((resolve, reject) => {
      task.waiters.push({ resolve, reject });
    });

    if (opts.urgent) {
      let insertIndex = 0;
      while (insertIndex < pending.length && pending[insertIndex].options.urgent) {
        insertIndex += 1;
      }
      pending.splice(insertIndex, 0, task);
    } else {
      pending.push(task);
    }

    drain();
    return promise;
  }

  function writeContinuous(data, options) {
    const bytes = cloneBytes(data);
    const opts = Object.assign({ coalesceKey: 'continuous-move' }, options);
    if (!opts.force && sameBytes(lastContinuous, bytes)) {
      return lastContinuousPromise;
    }
    lastContinuous = bytes;
    lastContinuousPromise = enqueue(bytes, opts, { isContinuous: true });
    return lastContinuousPromise;
  }

  function resetContinuous() {
    lastContinuous = null;
    lastContinuousPromise = Promise.resolve();
  }

  function clearPending(reason) {
    const error = reason instanceof Error ? reason : new Error(reason || '蓝牙发送队列已清空');
    while (pending.length > 0) {
      const task = pending.shift();
      settleTaskResolvers(task, true, error);
    }
    resetContinuous();
  }

  function getPendingCount() {
    return pending.length;
  }

  return {
    write: (data, options) => enqueue(data, options),
    writeContinuous,
    resetContinuous,
    clearPending,
    getPendingCount
  };
}

module.exports = {
  createWriteQueue,
  sameBytes
};
