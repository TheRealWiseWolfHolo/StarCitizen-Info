import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchRSIGraphQLWithRetry,
  MAX_RSI_GRAPHQL_RETRIES
} from "./rsi-graphql-retry.mjs";

function fixture(responses) {
  const calls = [];
  const delays = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    const response = responses[calls.length - 1];
    if (response instanceof Error) {
      throw response;
    }
    return new Response(response === 200 ? "ok" : "blocked", {
      status: response,
      headers: { "cf-ray": "test-ray" }
    });
  };
  const wait = async (milliseconds) => delays.push(milliseconds);
  return { calls, delays, fetcher, wait };
}

test("retries HTTP 403 three times, then accepts a successful response", async () => {
  const { calls, delays, fetcher, wait } = fixture([403, 403, 403, 200]);
  const options = { method: "POST", body: JSON.stringify({ operationName: "GetShipList" }) };
  const response = await fetchRSIGraphQLWithRetry("https://example.com/graphql", options, {
    label: "ship catalog",
    fetcher,
    wait
  });

  assert.equal(MAX_RSI_GRAPHQL_RETRIES, 3);
  assert.equal(response.status, 200);
  assert.equal(calls.length, 4);
  assert(calls.every((call) => call.options === options));
  assert.deepEqual(delays, [5_000, 10_000, 20_000]);
});

test("stops after three retries when HTTP 403 continues", async () => {
  const { calls, delays, fetcher, wait } = fixture([403, 403, 403, 403]);
  const response = await fetchRSIGraphQLWithRetry("https://example.com/graphql", {}, {
    fetcher,
    wait
  });

  assert.equal(response.status, 403);
  assert.equal(calls.length, 4);
  assert.deepEqual(delays, [5_000, 10_000, 20_000]);
});

test("does not retry a non-transient client error", async () => {
  const { calls, delays, fetcher, wait } = fixture([400]);
  const response = await fetchRSIGraphQLWithRetry("https://example.com/graphql", {}, {
    fetcher,
    wait
  });

  assert.equal(response.status, 400);
  assert.equal(calls.length, 1);
  assert.deepEqual(delays, []);
});

test("retries a network failure but respects an aborted request", async () => {
  const transient = fixture([new TypeError("connection reset"), 200]);
  const response = await fetchRSIGraphQLWithRetry("https://example.com/graphql", {}, transient);
  assert.equal(response.status, 200);
  assert.equal(transient.calls.length, 2);
  assert.deepEqual(transient.delays, [5_000]);

  const aborted = fixture([new DOMException("Aborted", "AbortError")]);
  await assert.rejects(
    fetchRSIGraphQLWithRetry("https://example.com/graphql", {}, aborted),
    { name: "AbortError" }
  );
  assert.equal(aborted.calls.length, 1);
  assert.deepEqual(aborted.delays, []);
});
