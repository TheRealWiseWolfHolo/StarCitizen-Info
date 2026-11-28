import { setTimeout as sleep } from "node:timers/promises";
export const MAX_RSI_GRAPHQL_RETRIES = 3;
export const RETRY_DELAYS_MS = [15_000, 45_000, 120_000];
const RETRYABLE_STATUSES = new Set([403, 408, 429, 500, 502, 503, 504]);

// Never include response bodies, request URLs, cookies or arbitrary header values.
export function responseDiagnostic(response) {
  const type = response.headers.get("content-type")?.toLowerCase() ?? "";
  const challenge = response.headers.get("cf-mitigated") === "challenge";
  const ray = response.headers.get("cf-ray") ?? "";
  return {
    status: response.status,
    classification: challenge ? "cloudflare_challenge" :
      response.status === 403 ? "access_denied_unclassified" :
      response.status === 429 ? "rate_limited" : "http_error",
    contentType: type.includes("application/json") ? "json" : type.includes("text/html") ? "html" : "other",
    ...(/^[a-zA-Z0-9-]{1,80}$/.test(ray) ? { cfRay: ray } : {}),
  };
}
export function retryAfterMs(value, nowMs) {
  if (!value) return 0;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - nowMs;
  return Number.isFinite(delay) ? Math.max(0, delay) : 0;
}
export async function fetchRSIGraphQLWithRetry(url, options, {
  label = "RSI GraphQL", fetcher = fetch,
  wait = (ms, signal) => sleep(ms, undefined, { signal }),
  now = Date.now, random = Math.random, log = (entry) => console.warn(JSON.stringify(entry)),
  requestTimeoutMs = 25_000, totalBudgetMs = 300_000,
} = {}) {
  const startedAt = now();
  const safeLabel = String(label).replace(/[^a-zA-Z0-9 ._-]/g, "_").slice(0, 80);
  for (let attempt = 0; attempt <= MAX_RSI_GRAPHQL_RETRIES; attempt += 1) {
    options?.signal?.throwIfAborted();
    const remaining = totalBudgetMs - (now() - startedAt);
    if (remaining <= 0) throw new Error("RSI request retry budget exhausted");
    const timeout = AbortSignal.timeout(Math.max(1, Math.min(requestTimeoutMs, remaining)));
    const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let response;
    let diagnostic;
    try {
      response = await fetcher(url, { ...options, signal });
      if (response.ok && response.headers.get("cf-mitigated") !== "challenge") return response;
      diagnostic = responseDiagnostic(response);
    } catch (error) {
      options?.signal?.throwIfAborted();
      diagnostic = { classification: timeout.aborted ? "request_timeout" : "network_error" };
      if (error?.name === "AbortError" && !timeout.aborted) throw error;
    }
    const retryable = !response || RETRYABLE_STATUSES.has(response.status);
    const challenge = diagnostic.classification === "cloudflare_challenge";
    const advisedWait = retryAfterMs(response?.headers.get("retry-after"), now());
    const delay = Math.max(RETRY_DELAYS_MS[attempt] ?? 0, advisedWait) + Math.floor(random() * 3000);
    const retry = retryable && !challenge && attempt < MAX_RSI_GRAPHQL_RETRIES &&
      delay + now() - startedAt + requestTimeoutMs <= totalBudgetMs;
    log({ event: "rsi_request_failed", operation: safeLabel, attempt: attempt + 1,
      elapsedMs: now() - startedAt, ...diagnostic, retry, ...(retry ? { retryInMs: delay } : {}) });
    if (!retry) {
      if (response) return response;
      throw new Error(`RSI request failed: ${diagnostic.classification}`);
    }
    try { await response?.body?.cancel(); } catch { /* Dispose failures cannot hide the HTTP diagnostic. */ }
    await wait(delay, options?.signal);
  }
  throw new Error("RSI request retry budget exhausted");
}
