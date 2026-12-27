/**
 * Two providers for one reading: the second is asked when the first fails, or hasn't answered within `waitMs`, and
 * the first good answer wins. A provider that hangs then costs `waitMs`, not its whole timeout, which is longer than
 * a Place section may take.
 *
 * @param {Promise<object>} first      The preferred provider's answer, already asked for.
 * @param {() => Promise<object>} askSecond
 * @param {{ waitMs: number, isGood: (answer: object) => boolean }} options
 * @returns {Promise<{ answer: object, from: 'first' | 'second' }>} The second's answer when neither is good.
 */
async function firstGood(first, askSecond, { waitMs, isGood }) {
  const good = (from) => (answer) => (isGood(answer) ? { answer, from } : Promise.reject(new Error(`${from} has no answer`)));
  const preferred = first.then(good('first'));
  let timer = null;
  const patience = new Promise((resolve) => { timer = setTimeout(resolve, waitMs); });
  const early = await Promise.race([preferred.catch(() => null), patience]).finally(() => clearTimeout(timer));
  if (early) return early;
  const second = askSecond();
  return Promise.any([preferred, second.then(good('second'))])
    .catch(async () => ({ answer: await second, from: 'second' }));
}

module.exports = { firstGood };
