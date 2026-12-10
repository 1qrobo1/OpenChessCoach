async function runWorkQueue(items, concurrency, processItem) {
  if (!Array.isArray(items)) throw new TypeError('Work items must be an array');
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError('Concurrency must be a positive integer');
  if (typeof processItem !== 'function') throw new TypeError('A work item processor is required');

  let nextIndex = 0;
  // A rejection stops every worker from claiming another item. Items already
  // in flight finish, their results are discarded, and the queue rejects with
  // the first error so the caller is not held behind slow stragglers.
  let stopped = false;
  let firstError = null;
  let signalFailure;
  const failureRaised = new Promise((resolve) => { signalFailure = resolve; });

  const workerCount = Math.min(items.length, concurrency);
  const workers = Array.from({ length: workerCount }, async () => {
    while (!stopped && nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        await processItem(items[index], index);
      } catch (error) {
        if (!stopped) {
          stopped = true;
          firstError = error;
          signalFailure();
        }
      }
    }
  });

  // Workers handle their own failures, so this settles without rejecting.
  const workersDone = Promise.all(workers).then(() => {}, () => {});
  await Promise.race([workersDone, failureRaised]);
  if (stopped) throw firstError;
}

module.exports = { runWorkQueue };
