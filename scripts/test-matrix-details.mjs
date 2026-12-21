import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildFeeds } from "./build-feeds.mjs";
import { buildMatrixDetails, checkBudget } from "./build-matrix-details.mjs";
import { appendSyntheticShipVariants } from "./build-ships-json.mjs";
import { wikiMetadata } from "./bucket-vehicles.mjs";
import { specifications } from "./matrix-specifications.mjs";

function fixture() {
  const catalog = { generatedAt: "2026-01-01T00:00:00Z", storeUpgradeOffers: [],
    ships: Array.from({ length: 200 }, (_, i) => ({
      name: "Ship " + i, id: String(i + 1), manufacturerId: 12, manufacturer: "Aegis Dynamics",
      purchasable: false, storeAvailable: false
    })) };
  const matrix = { success: 1, data: catalog.ships.map(s => ({
    id: Number(s.id), name: s.name, manufacturer_id: 12, manufacturer: { name: s.manufacturer },
    description: "Test &amp; test", production_status: "flight-ready", min_crew: 2, max_crew: 3,
    size: "small", length: 10, beam: 0, height: 5, mass: null, cargocapacity: 0, type: "Combat", focus: "Fighter",
    compiled: {
      RSIWeapon: { weapons: [{ name: "Mount", mounts: 1, loadout: [{ name: "Gun", count: 1 }] }] },
      RSIModular: { power_plants: [{ name: "PowerBolt", mounts: 1, size: "1" }] } }
  })) };
  const vehicle = { bucket: catalog.ships.map(s => ({
    page_name: s.name, career: "Multi-role", role: ["Starter", "[[Touring]]"], minimum_crew: 1, maximum_crew: 4,
    production_state: "Flight Ready", ship_matrix_size: "Medium", pledge_availability: "[https://example.com/ Retiring]"
  })) };
  const entity = { bucket: catalog.ships.map(s => ({
    page_name: s.name, manufacturer: s.manufacturer, kind: "Vehicle", class_name: "AEGS_" + s.id,
    uuid: "00000000-0000-4000-8000-" + s.id.padStart(12, "0")
  })) };
  return { catalog, matrix, vehicle, entity };
}

async function setup(t) {
  const docs = await mkdtemp(join(tmpdir(), "matrix-test-"));
  t.after(() => rm(docs, { force: true, recursive: true }));
  const source = fixture();
  const calls = [];
  const fetcher = async input => {
    const url = new URL(input);
    const name = url.pathname === "/ship-matrix/index" ? "matrix"
      : url.searchParams.get("query")?.match(/^bucket\("(entity|vehicle)"\)/)?.[1];
    calls.push(name);
    return source[name] instanceof Response ? source[name] : Response.json(source[name]);
  };
  const build = async () => {
    await writeFile(join(docs, "ships.json"), JSON.stringify(source.catalog));
    return buildMatrixDetails({ docs, fetcher });
  };
  return { source, calls, build, output: join(docs, "ship-details.json") };
}

test("details job runs only the bulk collector and health step", async () => {
  const ran = [];
  await buildFeeds({ details: true, run: name => ran.push(name), health: () => ran.push("health") });
  assert.deepEqual(ran, ["build-matrix-details.mjs", "health"]);
});

test("ID join, units, missing dimensions, release state, crew and sale policy", async t => {
  const { source, calls, build } = await setup(t);
  source.matrix.data[0].production_status = "in-production";
  source.matrix.data.reverse();
  const data = await build();
  assert.deepEqual(calls.sort(), ["entity", "matrix", "vehicle"]);
  const first = data.ships[0];
  assert.equal(first.rsiId, 1);
  assert.equal(first.productionStatus, "in-production");
  assert.equal(first.inGameStatus, "In production");
  assert.equal(first.bucket.inGameStatus, "Flight ready");
  assert.equal(first.technicalSections[0].items[0].value, "Provisional");
  assert.equal(first.size, "Small");
  assert.equal(first.career, "Combat");
  assert.equal(first.role, "Fighter");
  assert.equal(first.bucket.role, "Starter / Touring");
  assert.equal(first.pledgeAvailability, "Retiring");
  assert.equal(first.storeAvailable, false);
  assert.equal(first.storeAvailability, "Unavailable");
  assert.equal(data.storeAvailabilitySource.generatedAt, source.catalog.generatedAt);
  assert.equal(first.minCrew, 2);
  assert.equal(first.maxCrew, 3);
  assert.equal(first.description, "Test & test");
  assert.deepEqual(first.technicalSpecs, [{ label: "Length", value: "10 m" }, { label: "Height", value: "5 m" }, { label: "Cargo", value: "0 SCU" }]);
});

test("prefer RSI listing values when Matrix fields are absent, then use verified Bucket metadata", async t => {
  const { source, build } = await setup(t);
  for (const row of source.matrix.data.slice(0, 2)) {
    Object.assign(row, { type: null, focus: "", min_crew: null, max_crew: null, size: null, production_status: null });
  }
  Object.assign(source.catalog.ships[0], {
    type: "Exploration", focus: "Pathfinder", productionStatus: "in-concept", minCrew: 2, maxCrew: 5
  });
  const { ships: [listing, wiki] } = await build();
  assert.deepEqual([listing.career, listing.role, listing.inGameStatus, listing.minCrew, listing.maxCrew],
    ["Exploration", "Pathfinder", "In concept", 2, 5]);
  assert.deepEqual([wiki.career, wiki.role, wiki.inGameStatus, wiki.minCrew, wiki.maxCrew, wiki.size],
    ["Multi-role", "Starter / Touring", "Flight ready", 1, 4, "Medium"]);
});

test("parent mounts, nested guns, EMP, legacy quantities and unknowns", () => {
  const detail = specifications({ compiled: { RSIWeapon: {
    weapons: [{ name: "Gimbal", mounts: 2, quantity: 1, size: "3",
      loadout: [{ name: "Quarreler Cannon", size: 3, count: 1 }] }],
    utility_items: [{ name: "TroMag Burst Generator", mounts: 2, size: "2" }],
    turrets: [{ name: "S4 Weapon", mounts: "2", quantity: "2", size: "4" }, { name: "TBD Missile" }],
    missiles: [{ name: null, mounts: 4 }]
  } } });
  assert.deepEqual(detail.weaponsUtilityEntries.map(x => x.count), [2, 2, 4, 2]);
  assert.equal(detail.weaponsUtilityEntries[1].level, 1);
  assert.equal(detail.weaponsUtilityEntries[2].subtitle, "Model unspecified");
  assert.equal(detail.weaponsUtilitySummary.totalCount, 10);
  assert.equal(detail.weaponsUtilitySummary.bySize.find(s => s.size === "S3").count, 4);
  assert.equal(detail.weaponsUtilitySummary.totalEntries, 4);
  assert.equal(detail.componentEntries.length, 0);
});

test("Blade chooses the Esperia replica only with a verified identity", () => {
  const ship = { name: "Blade", id: "108", manufacturer: "Esperia" };
  const entity = { kind: "Vehicle", manufacturer: "Esperia", class_name: "VNCL_Blade" };
  const tables = { vehicles: new Map([["blade (replica)", { page_name: "Blade (replica)" }]]),
    entities: new Map([["blade (replica)", entity]]) };
  assert.equal(wikiMetadata(ship, tables).className, entity.class_name);
  assert.equal(wikiMetadata({ ...ship, id: "109" }, tables), undefined);
  entity.manufacturer = "Vanduul Clans";
  assert.equal(wikiMetadata(ship, tables), undefined);
});

test("aliases mirror only the explicit parent, separate variants get no invented loadout", async t => {
  const { source, build } = await setup(t);
  const base = source.catalog.ships[0];
  base.purchasable = true;
  source.catalog.ships.push({ ...base, id: "201", name: "Edition", canonicalName: base.name },
    { ...base, id: "202", name: "Alias", hiddenInCatalog: true, displayDuplicateOf: base.name, canonicalName: base.name });
  const { ships } = await build();
  assert.equal(ships[200].storeAvailable, undefined);
  assert.equal(ships[200].specificationSections.length, 0);
  assert.equal(ships[201].componentEntries[0].name, "PowerBolt");
  assert.equal(ships[201].rsiId, undefined);
  assert.equal(ships[201].hiddenInCatalog, true);
});

test("reward editions never inherit a base listing's positive sale flag", () => {
  const ships = appendSyntheticShipVariants(["Gladius", "Dragonfly Black"].map((name, id) => ({
    name, id, purchasable: true, storeAvailable: true, storeAvailability: "Available"
  })));
  for (const name of ["Gladius Dunlevy", "Dragonfly Star Kitten Edition"]) {
    const ship = ships.find(s => s.name === name);
    assert.equal(ship.purchasable, false);
    assert.equal(ship.storeAvailable, false);
    assert.equal(ship.storeAvailability, "Unavailable");
  }
  assert.ok(ships.slice(0, 2).every(s => s.storeAvailable));
});

test("invalid Matrix, HTTP errors, duplicate IDs and wrong variants preserve previous bytes", async t => {
  const { source, build, output } = await setup(t);
  await writeFile(output, "unchanged");
  for (const mutate of [m => m.data.pop(), m => m.data.push(m.data[0]),
    m => { m.data[0].manufacturer_id = 99; }, m => { m.data[0].name = "Wrong"; },
    m => { m.data.forEach(s => { delete s.compiled.RSIWeapon; }); },
    m => { m.data[0].compiled = {}; }, m => { m.success = 0; }]) {
    source.matrix = fixture().matrix;
    mutate(source.matrix);
    await assert.rejects(build());
    assert.equal(await readFile(output, "utf8"), "unchanged");
  }
  for (const status of [403, 429, 200]) {
    source.matrix = new Response("<html>no data</html>", { status });
    await assert.rejects(build());
    assert.equal(await readFile(output, "utf8"), "unchanged");
  }
});

test("Bucket outage preserves only dated metadata while refreshing Matrix and current sale", async t => {
  const { source, build } = await setup(t);
  const original = await build();
  source.matrix.data[0].length = 12;
  source.matrix.data[0].focus = "Interceptor";
  source.matrix.data[0].production_status = "in-production";
  source.catalog.ships[0].purchasable = true;
  for (const failed of [{ error: { code: "badquery" } }, { bucket: [] }, new Response("", { status: 429 })]) {
    source.entity = failed;
    const data = await build();
    assert.equal(data.bucketSource.status, "cached");
    assert.equal(data.bucketSource.lastSuccessfulUpdateAt, original.bucketSource.lastSuccessfulUpdateAt);
    assert.equal(data.ships[0].pledgeAvailability, "Retiring");
    assert.equal(data.ships[0].storeAvailable, true);
    assert.equal(data.ships[0].role, "Interceptor");
    assert.equal(data.ships[0].inGameStatus, "In production");
    assert.equal(data.ships[0].technicalSpecs[0].value, "12 m");
  }
});

test("no valid cache, malformed Bucket or ambiguous wiki names leave clean RSI rows", async t => {
  const { source, build } = await setup(t);
  source.vehicle.bucket.push(source.vehicle.bucket[0]);
  const first = await build();
  assert.equal(first.ships[0].bucket, undefined);
  assert.equal(first.ships[0].role, "Fighter");
  const other = await setup(t);
  other.source.vehicle = new Response("HTML");
  const second = await other.build();
  assert.equal(second.bucketSource.status, "unavailable");
  assert.equal(second.bucketSource.lastSuccessfulUpdateAt, null);
  assert.equal(second.ships[0].pledgeAvailability, undefined);
  assert.equal(second.ships.length, 200);
});

test("app JSON guard accounts for quoted punctuation and independent limits", () => {
  assert.equal(checkBudget(JSON.stringify({ a: 'a"b,[:{' })).tokens, 4);
  assert.throws(() => checkBudget(" ".repeat(8 * 1024 * 1024 + 1)), /byte limit/);
  assert.throws(() => checkBudget(JSON.stringify(Array(250_001).fill("x"))), /JSON limit/);
});
