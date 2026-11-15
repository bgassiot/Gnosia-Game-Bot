// Utility function that pauses execution for a given duration (in milliseconds).
// Can be interrupted early using an external "skip" signal (EventEmitter).
module.exports = function sleep(ms, signal) {
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      signal?.off?.("skip", onSkip);
      resolve(undefined);
    };
    const onSkip = finish;
    const timeout = setTimeout(finish, ms);

    signal?.once?.("skip", onSkip);
  });
};
