import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createBrowserFetcher } from "./rsi-browser-fetch.mjs";
const request = {method:"POST",body:JSON.stringify({operationName:"GetShipList",query:"query GetShipList { store { id } }"})};
function offlineBrowser(status=200,challenge=false,landingDenied=false) {
 let closed=false;
 return { get closed(){return closed;}, chromium:{launch:async()=>{
  const browser=await chromium.launch({headless:true});
  return {newContext:async()=>{
   const context=await browser.newContext();
   await context.route("**/*",async route=>{
    const url=route.request().url();
    if(url.endsWith("/graphql"))return route.fulfill({status,headers:{"content-type":"application/json",...(challenge?{"cf-mitigated":"challenge"}:{})},body:status===200?JSON.stringify({data:{store:{id:42}}}):"private error content"});
    return route.fulfill({status:landingDenied?403:200,headers:landingDenied?{"cf-mitigated":"challenge"}:{},contentType:"text/html",body:"<!doctype html><title>Offline public RSI fixture</title>"});
   });
   return context;
  },close:async()=>{closed=true;await browser.close();}};
 }} };
}
test("real Chromium runs an intercepted offline query without visiting RSI",async()=>{
 const fake=offlineBrowser(); const client=await createBrowserFetcher({chromium:fake.chromium});
 try {const r=await client.fetcher("https://robertsspaceindustries.com/graphql",request);assert.equal((await r.json()).data.store.id,42);}
 finally {await client.close();} assert.equal(fake.closed,true);
});
test("real Chromium exports challenge classification without error body",async()=>{
 const fake=offlineBrowser(403,true);const client=await createBrowserFetcher({chromium:fake.chromium});
 try {const r=await client.fetcher("https://robertsspaceindustries.com/graphql",request);assert.equal(r.status,403);assert.equal(r.headers.get("cf-mitigated"),"challenge");assert.equal(await r.text(),"");}
 finally {await client.close();} assert.equal(fake.closed,true);
});

test("a challenged landing page stops and closes Chromium",async()=>{
 const fake=offlineBrowser(200,false,true);
 await assert.rejects(createBrowserFetcher({chromium:fake.chromium}),/denied or challenged/);
 assert.equal(fake.closed,true);
});
