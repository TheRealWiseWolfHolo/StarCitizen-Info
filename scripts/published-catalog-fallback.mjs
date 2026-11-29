import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, cp, rm } from "node:fs/promises";
import { resolve, dirname, join } from "node:path";
import { DOCS, validateFeed } from "./feed-health.mjs";

const BACKUP = "https://therealwisewolfholo.github.io/StarCitizen-Info/";
const PRIMARY = "https://starcitizen-info.pages.dev/";
const FEEDS = ["ships", "ship-details", "events", "item-translations/zh-Hans"];
const AGE_LIMIT = 18 * 3600_000;
const FILE_LIMIT = 16 * 1024 * 1024;
const TOTAL_LIMIT = 512 * 1024 * 1024;
const hash = data => createHash("sha256").update(data).digest("hex");

export function mediaPath(value) {
  if (typeof value !== "string") return null;
  let path = value;
  if (/^https?:\/\//.test(path)) {
    const url = new URL(path);
    if (![new URL(BACKUP).origin, new URL(PRIMARY).origin].includes(url.origin)) return null;
    // Inspect the original path before URL normalization can hide traversal.
    path = path.slice(path.indexOf("/", path.indexOf("://") + 3));
  }
  path = path.replace(/^\//, "").replace(/^StarCitizen-Info\//, "");
  if (!path.startsWith("media/")) return null;
  if (!/^media\/[A-Za-z0-9_./-]+$/.test(path) || path.split("/").some(p => !p || p === "." || p === ".."))
    throw new Error("Backup contains an unsafe media path");
  return path;
}
function collectMedia(value, paths) {
  if (Array.isArray(value)) { for (const item of value) collectMedia(item, paths); }
  else if (value && typeof value === "object") { for (const item of Object.values(value)) collectMedia(item, paths); }
  else { const path = mediaPath(value); if (path) paths.add(path); }
  if (paths.size > 1500) throw new Error("Backup asset count limit exceeded");
}

// Only the Cloudflare build calls this after live RSI collection fails. GitHub
// remains an independent live collector and never imports its own older output.
export async function recoverPublishedCatalog({ docs = DOCS, fetcher = fetch, now = Date.now() } = {}) {
  const deadline = AbortSignal.timeout(180_000);
  let totalBytes = 0;
  async function get(base, file) {
    const response = await fetcher(new URL(file, base), {
      cache: "no-store", redirect: "error",
      signal: AbortSignal.any([deadline, AbortSignal.timeout(20_000)]),
    });
    if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error(`Backup file HTTP ${response.status}`); }
    const reader = response.body.getReader(); const chunks = []; let size = 0;
    try {
      while (true) {
        const part = await reader.read(); if (part.done) break;
        size += part.value.byteLength; totalBytes += part.value.byteLength;
        if (size > FILE_LIMIT || totalBytes > TOTAL_LIMIT) throw new Error("Backup byte limit exceeded");
        chunks.push(Buffer.from(part.value));
      }
    } finally { await reader.cancel(); }
    return Buffer.concat(chunks);
  }
  const health = JSON.parse((await get(BACKUP, "feed-health.json")).toString());
  const publishedAt = Date.parse(health.publishedBuildAt);
  if (health.schemaVersion !== 1 || health.collectionSource === "github-pages" ||
      !Number.isFinite(publishedAt) || publishedAt > now + 300_000 || now - publishedAt > AGE_LIMIT)
    throw new Error("Backup publication is invalid or stale");
  const stage = await mkdtemp(join(dirname(resolve(docs)), ".catalog-recovery-"));
  try {
    const paths = new Set(); let catalog;
    for (const name of FEEDS) {
      const data = await get(BACKUP, `${name}.json`);
      const receipt = health.feeds?.[name];
      if (!receipt || !/^[a-f0-9]{64}$/.test(receipt.sha256) || hash(data) !== receipt.sha256)
        throw new Error("Backup feed checksum mismatch");
      const payload = validateFeed(JSON.parse(data.toString()), name, now);
      if (payload.generatedAt !== receipt.generatedAt) throw new Error("Backup feed timestamp mismatch");
      const sourceAt = name === "ship-details" ? payload.detailSource?.lastSuccessfulUpdateAt ?? payload.generatedAt : payload.generatedAt;
      if (sourceAt !== receipt.sourceUpdatedAt || !Number.isFinite(Date.parse(sourceAt)) || Date.parse(sourceAt) > now + 300_000)
        throw new Error("Backup source timestamp mismatch");
      if (name === "ships") {
        catalog = payload;
        if (now - Date.parse(payload.generatedAt) > AGE_LIMIT) throw new Error("Backup catalog is stale");
      }
      collectMedia(payload, paths);
      await mkdir(dirname(join(stage, `${name}.json`)), { recursive: true });
      await writeFile(join(stage, `${name}.json`), data);
    }
    for (const file of ["index.html", "limited-ships.json", "resource-manifest.json"]) {
      const data = await get(BACKUP, file);
      if (file.endsWith(".json")) collectMedia(JSON.parse(data.toString()), paths);
      await writeFile(join(stage, file), data);
    }
    // Finish all downloads before changing docs; a bad or missing asset fails the build.
    const queue = [...paths];
    const downloads = await Promise.allSettled(Array.from({ length: 6 }, async () => {
      while (queue.length) {
        const file = queue.pop(); const data = await get(BACKUP, file);
        await mkdir(dirname(join(stage, file)), { recursive: true });
        await writeFile(join(stage, file), data);
      }
    }).map(p => p.catch(error => { queue.length = 0; throw error; })));
    const failure = downloads.find(result => result.status === "rejected");
    if (failure) throw failure.reason;
    let floor = 0;
    try { floor = Date.parse(validateFeed(JSON.parse(await readFile(join(docs, "ships.json"), "utf8")), "ships", now).generatedAt); } catch {}
    try { floor = Math.max(floor, Date.parse(validateFeed(JSON.parse((await get(PRIMARY, "ships.json")).toString()), "ships", now).generatedAt)); }
    catch { console.warn(JSON.stringify({ event: "primary_catalog_check_unavailable" })); }
    if (Date.parse(catalog.generatedAt) < floor) throw new Error("Backup catalog is older than the existing catalog");
    const recovered = { ...health, publishedBuildAt: new Date(now).toISOString(), collectionSource: "github-pages",
      sourcePublishedBuildAt: health.publishedBuildAt };
    await writeFile(join(stage, "feed-health.json"), JSON.stringify(recovered, null, 2) + "\n");
    await cp(stage, docs, { recursive: true });
    console.log(JSON.stringify({ event: "catalog_network_fallback", collectionSource: "github-pages",
      generatedAt: catalog.generatedAt, sourcePublishedBuildAt: health.publishedBuildAt,
      shipCount: catalog.ships.length, offerCount: catalog.storeUpgradeOffers.length, assets: paths.size, bytes: totalBytes }));
    return recovered;
  } finally { await rm(stage, { recursive: true, force: true }); }
}
