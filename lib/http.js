'use strict';

const DEFAULT_TIMEOUT_MS = 20000;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// 所有外部请求统一走这里：带超时 + 指数退避重试
async function fetchWithRetry(url, options = {}, { attempts = 3, timeoutMs = DEFAULT_TIMEOUT_MS, retryDelayMs = 1000 } = {}) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      lastErr = err;
      if (i < attempts) {
        console.error(`⚠️ fetch 失败(${i}/${attempts})，${retryDelayMs * i}ms 后重试: ${err.message || err}`);
        await sleep(retryDelayMs * i);
      }
    }
  }
  throw lastErr;
}

module.exports = { fetchWithRetry, sleep, DEFAULT_TIMEOUT_MS };
