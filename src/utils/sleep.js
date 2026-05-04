// Utility function that pauses execution for a given duration (in milliseconds).
// Can be interrupted early using an external "skip" signal (EventEmitter).
module.exports = function sleep(ms, signal) {
  return new Promise(resolve => {
    // Start a timeout that resolves after the specified duration.
    const timeout = setTimeout(resolve, ms);

    // If a signal is provided, listen for a "skip" event.
    if (signal) {
      signal.once('skip', () => {
        // Cancel the timeout and resolve immediately.
        clearTimeout(timeout);
        resolve();
      });
    }
  });
};