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

function createWriteQueue(adapter) {
  let tail = Promise.resolve();
  let lastContinuous = null;

  function enqueue(data, options) {
    const bytes = cloneBytes(data);
    tail = tail
      .catch(() => {})
      .then(() => adapter.write(bytes, options || {}));
    return tail;
  }

  function writeContinuous(data, options) {
    const bytes = cloneBytes(data);
    if (sameBytes(lastContinuous, bytes)) {
      return tail;
    }
    lastContinuous = bytes;
    return enqueue(bytes, options);
  }

  function resetContinuous() {
    lastContinuous = null;
  }

  return {
    write: enqueue,
    writeContinuous,
    resetContinuous
  };
}

module.exports = {
  createWriteQueue,
  sameBytes
};
