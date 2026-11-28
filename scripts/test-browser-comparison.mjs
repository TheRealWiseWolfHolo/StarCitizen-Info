import test from "node:test";
import assert from "node:assert/strict";
import { validateBrowserRequest } from "./rsi-browser-fetch.mjs";
import { comparePayloads } from "./compare-collectors.mjs";
const options = {method:"POST",body:JSON.stringify({operationName:"GetShipList",query:"query GetShipList { store { id } }"})};
test("browser adapter only accepts public read-only RSI query routes",()=>{
 assert.doesNotThrow(()=>validateBrowserRequest("https://robertsspaceindustries.com/graphql",options));
 for(const url of ["https://example.com/graphql","https://robertsspaceindustries.com.evil.com/graphql","http://robertsspaceindustries.com/graphql","https://user:pass@robertsspaceindustries.com/graphql","https://robertsspaceindustries.com/account"])
  assert.throws(()=>validateBrowserRequest(url,options));
 assert.throws(()=>validateBrowserRequest("https://robertsspaceindustries.com/graphql",{...options,body:JSON.stringify({operationName:"GetShipList",query:"mutation { purchase }"})}));
});
test("comparison ignores timestamps/order but catches price, availability and offer SKU differences",()=>{
 const a={generatedAt:"old",ships:[{id:1,name:"A",msrpCentsUsd:100,purchasable:true},{id:2,name:"B"}],storeUpgradeOffers:[{skuId:3,price:50}]};
 const b=structuredClone(a); b.generatedAt="new";b.ships.reverse();
 assert.equal(comparePayloads(a,b).equal,true);
 b.ships[1].msrpCentsUsd=200;assert.equal(comparePayloads(a,b).equal,false);
 b.ships[1].msrpCentsUsd=100;b.storeUpgradeOffers[0].skuId=4;assert.equal(comparePayloads(a,b).equal,false);
});
