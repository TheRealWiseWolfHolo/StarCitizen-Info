import assert from "node:assert/strict";
import test from "node:test";
import { fetchRSIGraphQLWithRetry, responseDiagnostic, retryAfterMs, RETRY_DELAYS_MS } from "./rsi-graphql-retry.mjs";
function fixture(statuses, headers = {}) {
  let clock = 0; const calls = [], delays = [], logs = [];
  return { calls, delays, logs, now: () => clock, random: () => 0,
    wait: async ms => { delays.push(ms); clock += ms; }, log: entry => logs.push(entry),
    fetcher: async (url, options) => {
      calls.push({ url, options }); const status = statuses[calls.length - 1];
      if (status instanceof Error) throw status;
      return new Response("private response content", { status, headers });
    } };
}
test("recovers after bounded multi-minute retries without changing query or credentials", async () => {
  const f = fixture([403, 403, 403, 200]);
  const body = JSON.stringify({ operationName: "GetShipList" });
  const options = { method: "POST", body, headers: { accept: "application/json" } };
  assert.equal((await fetchRSIGraphQLWithRetry("https://example.com/graphql", options, f)).status, 200);
  assert.deepEqual(f.delays, RETRY_DELAYS_MS); assert.equal(f.calls.length, 4);
  assert(f.calls.every(c => c.options.body === body && c.options.headers === options.headers && c.options.signal));
});
test("continued denial stops after four attempts", async () => {
  const f = fixture([403, 403, 403, 403]);
  assert.equal((await fetchRSIGraphQLWithRetry("https://example.com/graphql", {}, f)).status, 403);
  assert.equal(f.calls.length, 4); assert.equal(f.logs.at(-1).retry, false);
});
test("explicit challenge is classified and stops immediately", async () => {
  const f = fixture([403], { "cf-mitigated": "challenge", "content-type": "text/html" });
  assert.equal((await fetchRSIGraphQLWithRetry("https://example.com/graphql", {}, f)).status, 403);
  assert.equal(f.calls.length, 1); assert.deepEqual(f.delays, []);
  assert.equal(f.logs[0].classification, "cloudflare_challenge");
});
test("non-transient errors do not retry and diagnostic fields cannot export secrets", async () => {
  const f = fixture([400], { "cf-ray": "Bearer private-token", "set-cookie": "secret", "content-type": "private-secret" });
  await fetchRSIGraphQLWithRetry("https://user:password@example.com/graphql?token=secret", {}, f);
  const diagnostic = JSON.stringify(f.logs);
  assert(!diagnostic.includes("private")); assert(!diagnostic.includes("secret")); assert(!diagnostic.includes("password"));
  assert.equal(f.calls.length, 1);
});
test("honors Retry-After and refuses a wait beyond the remaining budget", async () => {
  const f = fixture([429, 200], { "retry-after": "90" });
  await fetchRSIGraphQLWithRetry("https://example.com", {}, f);
  assert.deepEqual(f.delays, [90_000]);
  const long = fixture([429], { "retry-after": "3600" });
  await fetchRSIGraphQLWithRetry("https://example.com", {}, long);
  assert.equal(long.calls.length, 1); assert.deepEqual(long.delays, []);
  assert.equal(retryAfterMs("Thu, 01 Jan 1970 00:01:00 GMT", 0), 60_000);
});
test("network errors recover; caller cancellation is preserved", async () => {
  const f = fixture([new TypeError("secret connection info"), 200]);
  assert.equal((await fetchRSIGraphQLWithRetry("https://example.com", {}, f)).status, 200);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(fetchRSIGraphQLWithRetry("https://example.com", { signal: controller.signal }, f), { name: "AbortError" });
});
test("diagnostics distinguish unclassified denial from rate limits", () => {
  assert.equal(responseDiagnostic(new Response(null, {status:403})).classification, "access_denied_unclassified");
  assert.equal(responseDiagnostic(new Response(null, {status:429})).classification, "rate_limited");
});
