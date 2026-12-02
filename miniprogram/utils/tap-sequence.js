function createTapSequence(requiredCount, windowMs, onMatch) {
  let count = 0;
  let timer = null;

  function reset() {
    count = 0;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function tap() {
    count += 1;
    if (timer) clearTimeout(timer);
    if (count >= requiredCount) {
      reset();
      onMatch();
      return;
    }
    timer = setTimeout(reset, windowMs);
  }

  return {
    tap,
    reset
  };
}

module.exports = {
  createTapSequence
};
