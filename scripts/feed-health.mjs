import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
export const DOCS = resolve(dirname(fileURLToPath(import.meta.url)), "../docs");
export function validateFeed(payload, name, now = Date.now()) {
  const time = Date.parse(payload?.generatedAt);
  if (!Number.isFinite(time) || time > now + 300_000) throw new Error(`${name}: invalid timestamp`);
  if (["ships", "ship-details"].includes(name) && (!Array.isArray(payload.ships) || payload.ships.length < 200))
    throw new Error(`${name}: incomplete ship list`);
  if (name === "ships" && !Array.isArray(payload.storeUpgradeOffers)) throw new Error("ships: missing offers");
  return payload;
}
export async function boundedJSON(response, maxBytes = 16 * 1024 * 1024) {
  if (!response.ok) { await response.body?.cancel(); throw new Error(`Feed HTTP ${response.status}`); }
  const reader = response.body.getReader(); let size = 0; const chunks = [];
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength;
      if (size > maxBytes) throw new Error("Feed byte limit exceeded");
      chunks.push(Buffer.from(part.value));
    }
  } finally { await reader.cancel(); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
export async function preservePublishedDetails({ docs = DOCS, fetcher = fetch } = {}) {
  const candidates = [];
  try { candidates.push(validateFeed(JSON.parse(await readFile(resolve(docs, "ship-details.json"), "utf8")), "ship-details")); } catch {}
  for (const url of ["https://starcitizen-info.pages.dev/ship-details.json", "https://therealwisewolfholo.github.io/StarCitizen-Info/ship-details.json"]) {
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(20_000), cache: "no-store" });
      candidates.push(validateFeed(await boundedJSON(response), "ship-details"));
    } catch { console.warn(JSON.stringify({ event: "details_snapshot_unavailable" })); }
  }
  if (!candidates.length) throw new Error("No valid ship details snapshot is available");
  candidates.sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt));
  await writeFile(resolve(docs, "ship-details.json"), JSON.stringify(candidates[0], null, 2) + "\n");
  console.log(JSON.stringify({ event: "details_snapshot_preserved", generatedAt: candidates[0].generatedAt }));
}
export async function writeFeedHealth(docs = DOCS, now = Date.now()) {
  const feeds = {};
  for (const name of ["ships", "ship-details", "events", "item-translations/zh-Hans"]) {
    const bytes = await readFile(resolve(docs, `${name}.json`));
    const payload = validateFeed(JSON.parse(bytes.toString("utf8")), name, now);
    const sourceAt = name === "ship-details" ? payload.detailSource?.lastSuccessfulUpdateAt ?? payload.generatedAt : payload.generatedAt;
    const sourceTime = Date.parse(sourceAt);
    if (!Number.isFinite(sourceTime) || sourceTime > now + 300_000) throw new Error(`${name}: invalid source timestamp`);
    feeds[name] = { generatedAt: payload.generatedAt, sourceUpdatedAt: sourceAt,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      stale: now - sourceTime > (name === "ship-details" ? 7 * 86400_000 : 18 * 3600_000) };
  }
  const health = { schemaVersion: 1, publishedBuildAt: new Date(now).toISOString(), feeds };
  await writeFile(resolve(docs, "feed-health.json"), JSON.stringify(health, null, 2) + "\n");
  console.log(JSON.stringify({ event: "feed_health", ...health }));
  return health;
}
