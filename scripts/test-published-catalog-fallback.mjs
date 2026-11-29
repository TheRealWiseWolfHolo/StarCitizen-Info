import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, readFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recoverPublishedCatalog, mediaPath } from "./published-catalog-fallback.mjs";
import { buildFeeds } from "./build-feeds.mjs";
const NOW = Date.parse("2026-11-29T12:00:00Z");
const stamp = time => new Date(time).toISOString();
function fixture(scenario) {
  const generatedAt = stamp(NOW - (scenario === "stale" ? 19 : 1) * 3600_000);
  const ships = { generatedAt, ships: Array(270).fill({thumbnailUrl: "media/ships/example.webp"}), storeUpgradeOffers: [{id: 1}] };
  if (scenario === "future") ships.generatedAt = stamp(NOW + 3600_000);
  if (scenario === "small") ships.ships.length = 199;
  if (scenario === "missing-offers") delete ships.storeUpgradeOffers;
  if (scenario === "unsafe") ships.ships[0] = {thumbnailUrl: "media/../../escaped.webp"};
  const files = new Map(); const feeds = {};
  for (const [name, payload] of Object.entries({ships, "ship-details": {...ships, generatedAt: stamp(NOW - 60 * 86400_000)},
    events: {generatedAt}, "item-translations/zh-Hans": {generatedAt}})) {
    const raw = JSON.stringify(payload); files.set(`${name}.json`, raw);
    feeds[name] = { generatedAt: payload.generatedAt, sourceUpdatedAt: payload.generatedAt,
      sha256: createHash("sha256").update(raw).digest("hex"), stale: name === "ship-details" };
  }
  if (scenario === "tampered") files.set("ships.json", JSON.stringify({...ships, storeUpgradeOffers: []}));
  if (scenario === "wrong-time") feeds.ships.generatedAt = stamp(NOW);
  const health = { schemaVersion: 1, publishedBuildAt: stamp(NOW - 1800_000), feeds };
  if (scenario === "old-publication") health.publishedBuildAt = stamp(NOW - 19 * 3600_000);
  if (scenario === "loop") health.collectionSource = "github-pages";
  files.set("feed-health.json", JSON.stringify(health));
  files.set("index.html", "<!doctype html><title>Catalog</title>");
  files.set("limited-ships.json", "{}"); files.set("resource-manifest.json", "{}");
  files.set("media/ships/example.webp", "image-fixture");
  const calls = [];
  const fetcher = async input => {
    const url = new URL(input); calls.push(url.href);
    if (url.hostname === "starcitizen-info.pages.dev") return Response.json({...ships, generatedAt: stamp(NOW - (scenario === "older" ? 0.5 : 2) * 3600_000)});
    assert.equal(url.origin, "https://therealwisewolfholo.github.io");
    const file = url.pathname.replace(/^\/StarCitizen-Info\//, "");
    if (scenario === "oversized" && file === "media/ships/example.webp") return new Response(new Uint8Array(16 * 1024 * 1024 + 1));
    if (scenario === "missing-asset" && file.startsWith("media/")) return new Response(null, {status:404});
    return files.has(file) ? new Response(files.get(file)) : new Response(null, {status:404});
  };
  return {ships, files, health, calls, fetcher};
}
test("independent network snapshot preserves feed bytes, offers and collection timestamps", async () => {
  const docs = await mkdtemp(join(tmpdir(), "catalog-fallback-")); const f = fixture();
  try {
    const h = await recoverPublishedCatalog({docs, fetcher:f.fetcher, now:NOW});
    assert.equal(h.collectionSource, "github-pages"); assert.equal(h.sourcePublishedBuildAt, f.health.publishedBuildAt);
    assert.equal(h.publishedBuildAt, stamp(NOW));
    assert.equal(await readFile(join(docs,"ships.json"),"utf8"), f.files.get("ships.json"));
    assert.deepEqual(h.feeds, f.health.feeds); assert.equal(JSON.parse(await readFile(join(docs,"ships.json"),"utf8")).storeUpgradeOffers.length,1);
    assert.equal(await readFile(join(docs,"media/ships/example.webp"),"utf8"),"image-fixture");
    assert(f.calls.some(url=>url.includes("item-translations/zh-Hans.json")));
  } finally {await rm(docs,{recursive:true,force:true});}
});
for (const scenario of ["stale", "future", "small", "missing-offers", "tampered", "wrong-time", "old-publication", "loop", "unsafe", "older", "oversized", "missing-asset"]) {
  test(`invalid backup (${scenario}) cannot replace existing output`, async () => {
    const docs = await mkdtemp(join(tmpdir(), "catalog-fallback-")); const f = fixture(scenario);
    try {
      await writeFile(join(docs,"ships.json"),"original output");
      await assert.rejects(recoverPublishedCatalog({docs,fetcher:f.fetcher,now:NOW}));
      assert.equal(await readFile(join(docs,"ships.json"),"utf8"),"original output");
      assert.deepEqual(await readdir(docs),["ships.json"]);
    } finally {await rm(docs,{recursive:true,force:true});}
  });
}
test("media paths remain inside docs and remote downloads stay on the backup host", () => {
  for (const path of ["media/../secret", "media/a//b", "media/%2e%2e/secret", "https://therealwisewolfholo.github.io/StarCitizen-Info/media/../secret"])
    assert.throws(()=>mediaPath(path),/unsafe/);
  assert.equal(mediaPath("https://example.com/media/untrusted"),null);
  assert.equal(mediaPath("https://starcitizen-info.pages.dev/media/ships/a.webp"),"media/ships/a.webp");
});
test("only a failed Cloudflare live collector uses recovery, and does not regenerate dates", async () => {
  for (const env of [{CF_PAGES:"1"}, {GITHUB_ACTIONS:"true"}, {}]) {
    let recovered = 0; let health = 0; const steps=[];
    const task=()=>buildFeeds({env,details:false,run:async script=>{steps.push(script);throw new Error("live failed");},recover:async()=>{recovered++;},health:async()=>{health++;}});
    if (env.CF_PAGES) await task(); else await assert.rejects(task(),/live failed/);
    assert.equal(recovered,env.CF_PAGES?1:0); assert.equal(health,0); assert.deepEqual(steps,["build-ships-json.mjs"]);
  }
});
test("specification and later-stage failures do not trigger catalog recovery", async () => {
  for (const details of [true,false]) {
    let recovered=0;
    await assert.rejects(buildFeeds({env:{CF_PAGES:"1"},details,run:async script=>{if(script!=="build-ships-json.mjs")throw new Error("other stage failed");},preserve:async()=>{},recover:async()=>{recovered++;}}));
    assert.equal(recovered,0);
  }
});
