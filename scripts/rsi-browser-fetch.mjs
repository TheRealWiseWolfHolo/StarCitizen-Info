const RSI_ORIGIN = "https://robertsspaceindustries.com";
const READ_ONLY_OPERATIONS = new Set(["GetShipList", "initShipUpgrade", "getShipDetails"]);
export function validateBrowserRequest(url, options) {
  const target = new URL(url);
  if (target.origin !== RSI_ORIGIN || target.username || target.password ||
      !["/graphql", "/pledge-store/api/upgrade/v2/graphql"].includes(target.pathname) ||
      options?.method !== "POST") throw new Error("Browser comparison only accepts public RSI queries");
  const body = JSON.parse(options.body);
  for (const operation of Array.isArray(body) ? body : [body]) {
    if (!READ_ONLY_OPERATIONS.has(operation.operationName) ||
        typeof operation.query !== "string" || !/^\s*query\b/.test(operation.query) ||
        /\bmutation\b/.test(operation.query)) throw new Error("Browser comparison rejected non-query operation");
  }
}
export async function createBrowserFetcher({ chromium } = {}) {
  chromium ??= (await import("playwright")).chromium;
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const initial = await page.goto(`${RSI_ORIGIN}/en/pledge/ships`, {
      waitUntil: "domcontentloaded", timeout: 30_000,
    });
    if (!initial?.ok() || initial.headers()["cf-mitigated"] === "challenge") {
      throw new Error("Browser comparison landing page denied or challenged; no challenge solving attempted");
    }
    const fetcher = async (url, options) => {
      validateBrowserRequest(url, options);
      options.signal?.throwIfAborted();
      const result = await page.evaluate(async ({ url, body }) => {
        const response = await fetch(url, { method: "POST", body,
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          signal: AbortSignal.timeout(25_000), redirect: "error" });
        const headers = {};
        for (const key of ["content-type", "cf-ray", "cf-mitigated", "retry-after"]) {
          if (response.headers.has(key)) headers[key] = response.headers.get(key);
        }
        // Error content is deliberately not exported from the browser.
        if (!response.ok) { await response.body?.cancel(); return { status: response.status, headers, text: "" }; }
        const reader = response.body.getReader(); const chunks = []; let bytes = 0;
        try {
          while (true) {
            const part = await reader.read(); if (part.done) break;
            bytes += part.value.byteLength;
            if (bytes > 8 * 1024 * 1024) throw new Error("Browser query response too large");
            chunks.push(part.value);
          }
        } finally { await reader.cancel(); }
        const data = new Uint8Array(bytes); let offset = 0;
        for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
        return { status: response.status, headers, text: new TextDecoder().decode(data) };
      }, { url: String(url), body: options.body });
      options.signal?.throwIfAborted();
      return new Response(result.text, { status: result.status, headers: result.headers });
    };
    return { fetcher, close: () => browser.close() };
  } catch (error) { await browser.close(); throw error; }
}
