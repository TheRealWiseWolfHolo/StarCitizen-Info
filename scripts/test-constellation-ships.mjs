import assert from "node:assert/strict";
import {
  appendSyntheticShipVariants,
  normalizeShip,
  validateConstellationCoverage
} from "./build-ships-json.mjs";

const variants = [
  [45, "Constellation Mk IV Andromeda", "Constellation Andromeda", 24000],
  [47, "Constellation Mk IV Aquila", "Constellation Aquila", 31500],
  [49, "Constellation Mk IV Phoenix", "Constellation Phoenix", 35000],
  [46, "Constellation Mk IV Taurus", "Constellation Taurus", 20000]
];
const ships = variants.map(([id, name, , msrp]) => normalizeShip({
  id,
  name,
  msrp,
  purchasable: true,
  manufacturer: { name: "Roberts Space Industries" },
  imageComposer: []
}));

for (const [, name, legacyName] of variants) {
  assert.deepEqual(ships.find((ship) => ship.name === name)?.aliases, [legacyName]);
}

const withEmerald = appendSyntheticShipVariants(ships);
validateConstellationCoverage(withEmerald);
const emerald = withEmerald.find((ship) => ship.name === "Constellation Mk IV Phoenix Emerald");
assert.ok(emerald);
assert.equal(emerald.msrpUsd, 350);
assert.equal(emerald.purchasable, false);
assert.equal(emerald.focus, "Touring");
assert.ok(emerald.thumbnailUrl.includes("0de3a775"));
assert.deepEqual(emerald.aliases, ["Constellation Phoenix Emerald"]);

const alreadyPresent = appendSyntheticShipVariants([
  ...ships.filter((ship) => ship.name !== "Constellation Mk IV Phoenix Emerald"),
  { ...emerald, name: "Constellation Phoenix Emerald" }
]);
assert.equal(
  alreadyPresent.filter((ship) => ship.name.includes("Phoenix Emerald")).length,
  1
);

assert.throws(
  () => validateConstellationCoverage(ships.filter((ship) => ship.name !== "Constellation Mk IV Taurus")),
  /Missing Constellation variant/
);
console.log("Constellation ship catalog coverage passed.");
