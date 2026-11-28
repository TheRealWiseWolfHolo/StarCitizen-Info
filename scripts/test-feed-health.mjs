import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { validateFeed, writeFeedHealth, preservePublishedDetails, boundedJSON } from "./feed-health.mjs";
const NOW = Date.parse("2026-11-20T12:00:00Z");
const payload = (time) => ({ generatedAt: new Date(time).toISOString(), ships: Array(270).fill({}), storeUpgradeOffers: [] });
test("freshness manifest keeps the source age of preserved specifications", async () => {
 const dir = await mkdtemp(join(tmpdir(), "feed-health-"));
 try {
  await mkdir(join(dir, "item-translations"));
  const old = payload(NOW - 60 * 86400_000);
  for (const [name, data] of Object.entries({ ships: payload(NOW), "ship-details": old, events: {generatedAt:new Date(NOW).toISOString()}, "item-translations/zh-Hans": {generatedAt:new Date(NOW).toISOString()} }))
   await writeFile(join(dir,name+".json"),JSON.stringify(data));
  const h = await writeFeedHealth(dir,NOW);
  assert.equal(h.feeds["ship-details"].sourceUpdatedAt,old.generatedAt);
  assert.equal(h.feeds["ship-details"].stale,true); assert.equal(h.feeds.ships.stale,false);
  assert.match(h.feeds.ships.sha256,/^[a-f0-9]{64}$/);
  assert.throws(()=>validateFeed({ ...payload(NOW), ships:[] },"ships",NOW));
 } finally {await rm(dir,{recursive:true,force:true});}
});
test("details hydration selects newer valid snapshot and preserves its date", async () => {
 const dir=await mkdtemp(join(tmpdir(),"feed-preserve-"));
 try {
  const a=payload(NOW-86400_000), b=payload(NOW-3600_000);
  await writeFile(join(dir,"ship-details.json"),JSON.stringify(a)); let call=0;
  await preservePublishedDetails({docs:dir,fetcher:async()=>Response.json(++call===1?a:b)});
  assert.equal(JSON.parse(await readFile(join(dir,"ship-details.json"),"utf8")).generatedAt,b.generatedAt);
 } finally {await rm(dir,{recursive:true,force:true});}
});
test("bounded feed reads reject oversized data", async()=>{
 await assert.rejects(boundedJSON(new Response("x".repeat(128)),64),/byte limit/);
});

import { detailEntriesFromCatalog, hasUsableNewDetail } from "./detail-catalog-seed.mjs";
test("RSI detail seed retains real identities and unknown specs without fabricating data",()=>{
 const data=payload(NOW);data.ships=Array.from({length:270},(_,id)=>({id,name:`Ship ${id}`,aliases:[`Legacy ${id}`],minCrew:2}));
 const entries=detailEntriesFromCatalog(data);
 assert.equal(entries.length,270);assert.deepEqual(entries[0].aliases,["Legacy 0"]);
 assert.equal(entries[0].minCrew,2);assert.deepEqual(entries[0].technicalSpecs,[]);
 assert.equal(entries[0].size,null);
 assert.throws(()=>detailEntriesFromCatalog({...data,ships:data.ships.slice(0,1)}));
});

test("empty or loading specification pages cannot replace last-good details",()=>{
 assert.equal(hasUsableNewDetail({technicalSections:[]}),false);
 assert.equal(hasUsableNewDetail({technicalSections:[{items:[{label:"Mass",value:""}]}]}),false);
 assert.equal(hasUsableNewDetail({technicalSections:[{items:[{label:"Mass",value:"100 kg"}]}]}),true);
});
