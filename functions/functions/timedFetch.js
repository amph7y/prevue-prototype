'use strict';

/**
 * Calls to outside services stop waiting after a set time. Without this, a reply that
 * never comes keeps a copy of the function busy until the function's own limit
 * (up to 2 minutes), and with few copies the whole function stops answering.
 */

const { HttpError } = require('./access');

// fetchFn: the fetch to use. read(response) reads the reply, inside the same time limit.
function createTimedFetch(fetchFn) {
  return async (url, options, { timeoutMs, service }, read) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const tooSlow = () => new HttpError(504, `${service} took too long to reply. Please try again.`, 'upstream_timeout');
    // Ends the wait when time is up, even if the fetch or the reading ignores the stop
    const stopped = new Promise((resolve, reject) => {
      controller.signal.addEventListener('abort', () => reject(tooSlow()), { once: true });
    });
    stopped.catch(() => {});
    try {
      const response = await Promise.race([fetchFn(url, { ...options, signal: controller.signal }), stopped]);
      const result = await Promise.race([read(response), stopped]);
      if (controller.signal.aborted) throw tooSlow();
      return result;
    } catch (error) {
      if (controller.signal.aborted) throw tooSlow();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
}

module.exports = { createTimedFetch };
