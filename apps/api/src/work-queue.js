async function runWorkQueue(items, concurrency, processItem) {
  if (!Array.isArray(items)) throw new TypeError('Work items must be an array');
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError('Concurrency must be a positive integer');
  if (typeof processItem !== 'function') throw new TypeError('A work item processor is required');

  let nextIndex = 0;
  const workerCount = Math.min(items.length, concurrency);
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      await processItem(items[index], index);
    }
  });

  await Promise.all(workers);
}

module.exports = { runWorkQueue };
