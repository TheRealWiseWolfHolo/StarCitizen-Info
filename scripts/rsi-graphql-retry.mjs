export const MAX_RSI_GRAPHQL_RETRIES = 3;

const RETRY_DELAYS_MS = [5_000, 10_000, 20_000];
const RETRYABLE_STATUSES = new Set([403, 408, 429, 500, 502, 503, 504]);

const defaultWait = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export async function fetchRSIGraphQLWithRetry(
  url,
  options,
  { label = "RSI GraphQL", fetcher = fetch, wait = defaultWait } = {}
) {
  for (let retry = 0; retry <= MAX_RSI_GRAPHQL_RETRIES; retry += 1) {
    let response;
    try {
      response = await fetcher(url, options);
    } catch (error) {
      if (retry === MAX_RSI_GRAPHQL_RETRIES ||
          options?.signal?.aborted || error?.name === "AbortError") {
        throw error;
      }

      const delay = RETRY_DELAYS_MS[retry];
      console.warn(`${label} request failed (${error?.name ?? "network error"}); retry ${retry + 1}/${MAX_RSI_GRAPHQL_RETRIES} in ${delay} ms.`);
      await wait(delay);
      continue;
    }

    if (response.ok || !RETRYABLE_STATUSES.has(response.status)) {
      return response;
    }

    const cfRay = response.headers.get("cf-ray");
    const rayText = cfRay ? `, CF-Ray ${cfRay}` : "";
    if (retry === MAX_RSI_GRAPHQL_RETRIES) {
      console.warn(`${label} returned HTTP ${response.status}${rayText} after ${MAX_RSI_GRAPHQL_RETRIES} retries.`);
      return response;
    }

    const delay = RETRY_DELAYS_MS[retry];
    console.warn(`${label} returned HTTP ${response.status}${rayText}; retry ${retry + 1}/${MAX_RSI_GRAPHQL_RETRIES} in ${delay} ms.`);
    try {
      await response.body?.cancel();
    } catch {
      // A failed body cancellation must not prevent the next read-only request.
    }
    await wait(delay);
  }

  throw new Error("RSI GraphQL retry loop exhausted unexpectedly.");
}
