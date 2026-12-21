import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { boundedJSON, DOCS, validateFeed } from "./feed-health.mjs";
import { buildManufacturerDirectory } from "./manufacturer-logos.mjs";
import { normalizeShipName } from "./build-ships-json.mjs";
import { clean, positiveInt, specifications } from "./matrix-specifications.mjs";
import { BUCKET_API, fetchBucket, wikiMetadata } from "./bucket-vehicles.mjs";

const MATRIX = "https://robertsspaceindustries.com/ship-matrix/index";
const MATRIX_PAGE = "https://robertsspaceindustries.com/en/ship-matrix";
const states = new Map([["flight-ready", "Flight ready"], ["in-concept", "In concept"], ["in-production", "In production"]]);

function indexMatrix(payload, catalog) {
  if (payload?.success !== 1 || !Array.isArray(payload.data)) throw new Error("Invalid RSI Ship Matrix");
  const matrix = new Map();
  for (const record of payload.data) {
    const id = positiveInt(record?.id);
    if (!id || matrix.has(id)) throw new Error("Invalid or duplicate Matrix ID");
    matrix.set(id, record);
  }
  const ids = new Set();
  for (const ship of catalog.ships) {
    if (!clean(ship.name) || !clean(ship.manufacturer)) throw new Error("Invalid catalog identity");
    if (ship.canonicalName) continue;
    const id = positiveInt(ship.id);
    const record = matrix.get(id);
    if (!record || ids.has(id) || clean(normalizeShipName(record.name)) !== clean(ship.name) ||
        !positiveInt(ship.manufacturerId) || typeof ship.purchasable !== "boolean" ||
        positiveInt(record.manufacturer_id) !== positiveInt(ship.manufacturerId) ||
        clean(record.manufacturer?.name) !== clean(ship.manufacturer))
      throw new Error("Missing or inconsistent RSI identity for " + ship.name);
    ids.add(id);
  }
  if (ids.size < 200 || (catalog.totalCount != null && ids.size !== catalog.totalCount))
    throw new Error("Incomplete RSI catalog");
  return matrix;
}

async function metadata(ships, getJSON, previousPath, generatedAt) {
  try {
    const tables = await fetchBucket(getJSON);
    const rows = ships.map(ship => wikiMetadata(ship, tables));
    const uuids = rows.map(row => row?.uuid).filter(Boolean);
    // Allow unreleased ships without entity IDs. Detect a missing column, ambiguous
    // matches, or a returned subset before replacing dated wiki metadata.
    if (new Set(uuids).size !== uuids.length || uuids.length < ships.length * 0.7 ||
        rows.filter(row => row?.role && row.pledgeAvailability).length < ships.length * 0.8)
      throw new Error("Insufficient wiki coverage");
    return { status: "live", lastSuccessfulUpdateAt: new Date().toISOString(), rows };
  } catch {
    console.warn(JSON.stringify({ event: "bucket_unavailable" }));
  }

  // Only reuse the wiki slice of our own last snapshot. Never roll back the
  // Matrix, availability or timestamps to the previous whole-file snapshot.
  try {
    const previous = validateFeed(JSON.parse(await readFile(previousPath, "utf8")), "ship-details");
    const last = previous.bucketSource?.lastSuccessfulUpdateAt;
    if (previous.bucketSource?.url !== BUCKET_API || !(Date.parse(last) <= Date.parse(generatedAt)))
      throw new Error("No dated Bucket snapshot");
    const cached = new Map(previous.ships.filter(s => !s.hiddenInCatalog).map(ship => [ship.name, ship]));
    const rows = ships.map(ship => {
      const old = cached.get(clean(ship.name));
      if (old?.manufacturer !== ship.manufacturer || old.rsiId !== (ship.canonicalName ? undefined : Number(ship.id))) return;
      return old.bucket;
    });
    if (rows.some(Boolean)) return { status: "cached", lastSuccessfulUpdateAt: last, rows };
  } catch { /* A first run can start with only the verified RSI records. */ }
  return { status: "unavailable", lastSuccessfulUpdateAt: null, rows: [] };
}

function detail(ship, matrix, bucket) {
  const { manufacturer, manufacturerSlug, aliases, canonicalName, hiddenInCatalog, displayDuplicateOf, duplicateReason } = ship;
  // Only genuine RSI identities have their own listing. Synthetic editions
  // inherit some parent fields in ships.json and must never use them as evidence.
  const listing = matrix ? ship : undefined;
  const status = clean(matrix?.production_status) ?? clean(listing?.productionStatus);
  const min = positiveInt(matrix?.min_crew) ?? positiveInt(listing?.minCrew);
  const max = positiveInt(matrix?.max_crew) ?? positiveInt(listing?.maxCrew);
  if (min && max && min > max) throw new Error("Invalid Matrix crew range for " + ship.name);
  const minCrew = min ?? (bucket?.minCrew > max ? undefined : bucket?.minCrew);
  const maxCrew = max ?? (bucket?.maxCrew < minCrew ? undefined : bucket?.maxCrew);
  const storeAvailable = typeof ship.purchasable === "boolean" && (matrix || ship.purchasable === false)
    ? ship.purchasable : undefined;
  const size = clean(matrix?.size)?.toLowerCase();
  return {
    name: clean(ship.name), manufacturer, manufacturerSlug, aliases, canonicalName,
    hiddenInCatalog, displayDuplicateOf, duplicateReason,
    rsiId: positiveInt(matrix?.id), matrixModifiedAt: clean(matrix?.["time_modified.unfiltered"]),
    productionStatus: status, inGameStatus: states.get(status) ?? status ?? bucket?.inGameStatus,
    career: clean(matrix?.type) ?? clean(listing?.type) ?? bucket?.career,
    role: clean(matrix?.focus) ?? clean(listing?.focus) ?? bucket?.role,
    size: size ? size[0].toUpperCase() + size.slice(1) : bucket?.size, minCrew, maxCrew,
    description: clean(matrix?.description)?.replaceAll("&amp;", "&"),
    storeAvailable, storeAvailability: storeAvailable == null ? undefined : storeAvailable ? "Available" : "Unavailable",
    pledgeAvailability: bucket?.pledgeAvailability, bucket,
    pageUrl: bucket ? "https://starcitizen.tools/" + encodeURIComponent(bucket.page.replaceAll(" ", "_")) : undefined,
    ...specifications(matrix)
  };
}

// Swift BoundedJSON counts opening strings, braces, brackets, commas and colons.
// Measure the same pretty-printed bytes preserved by the fast catalog job.
export function checkBudget(json) {
  const bytes = Buffer.byteLength(json);
  if (bytes > 8 * 1024 * 1024) throw new Error("Exceeded Hangar Express byte limit");
  let tokens = 0;
  for (const [token] of json.matchAll(/"(?:\\.|[^"\\])*"|[\[{:,]/g)) {
    if (++tokens > 500_000 || Buffer.byteLength(token) > 1024 * 1024)
      throw new Error("Exceeded Hangar Express JSON limit");
  }
  return { bytes, tokens };
}

export async function buildMatrixDetails({ docs = DOCS, fetcher = fetch } = {}) {
  const getJSON = async url => boundedJSON(await fetcher(url, {
    signal: AbortSignal.timeout(30_000), cache: "no-store", headers: { Accept: "application/json" }
  }));
  const output = join(docs, "ship-details.json");
  const catalog = validateFeed(JSON.parse(await readFile(join(docs, "ships.json"), "utf8")), "ships");
  const matrix = indexMatrix(await getJSON(MATRIX), catalog);
  const matrixFetchedAt = new Date().toISOString();
  // The Swift lookup keeps the first row for each normalized name.
  const primary = catalog.ships.filter(s => !s.canonicalName);
  const variants = catalog.ships.filter(s => s.canonicalName && !s.displayDuplicateOf);
  const identities = [...primary, ...variants];
  const { rows, ...bucketSource } = await metadata(identities, getJSON, output, matrixFetchedAt);
  const generatedAt = new Date().toISOString();
  const ships = identities.map((ship, i) => detail(ship, ship.canonicalName ? undefined : matrix.get(Number(ship.id)), rows[i]));
  const ready = ships.filter(s => s.productionStatus === "flight-ready");
  // Reject broad section loss even when all IDs are present. Ground vehicles and
  // some packages legitimately lack individual systems or named nested weapons.
  if (ready.length < primary.length * 0.8 || ready.some(s => !s.specificationSections.length) ||
      ready.filter(s => s.technicalSpecs.length >= 3 && s.description && s.minCrew && s.maxCrew && s.size).length < ready.length * 0.9 ||
      ready.filter(s => s.componentEntries.length).length < ready.length * 0.9 ||
      ready.filter(s => s.weaponsUtilityEntries.some(item => item.level === 1)).length < ready.length * 0.7)
    throw new Error("Incomplete RSI specifications");
  const byName = new Map(ships.filter(s => s.rsiId).map(s => [s.name, s]));
  for (const alias of catalog.ships.filter(s => s.canonicalName && s.displayDuplicateOf)) {
    const original = byName.get(clean(alias.displayDuplicateOf));
    if (!original || !alias.hiddenInCatalog || original.manufacturer !== alias.manufacturer)
      throw new Error("Unverified display alias " + alias.name);
    ships.push({ ...original, name: clean(alias.name), rsiId: undefined, aliases: alias.aliases,
      canonicalName: alias.canonicalName, hiddenInCatalog: true, displayDuplicateOf: original.name,
      duplicateReason: alias.duplicateReason });
  }
  const payload = {
    generatedAt, shipCount: ships.length, sourcePageUrl: MATRIX_PAGE, sourceApiUrl: MATRIX,
    listSourceName: "RSI ship catalog", detailSourceUrl: MATRIX_PAGE,
    storeAvailabilitySource: { ...catalog.source?.storeAvailability, generatedAt: catalog.generatedAt },
    detailSource: { name: "RSI Ship Matrix", url: MATRIX, lastSuccessfulUpdateAt: matrixFetchedAt,
      usedFallback: false, gameBuild: null },
    bucketSource: { name: "StarCitizen.tools Bucket", url: BUCKET_API, ...bucketSource },
    manufacturers: buildManufacturerDirectory(ships.map(s => s.manufacturer)), ships
  };
  const json = JSON.stringify(validateFeed(payload, "ship-details"), null, 2) + "\n";
  const budget = checkBudget(json);
  const temporary = output + "." + process.pid + ".tmp";
  try {
    await writeFile(temporary, json);
    await rename(temporary, output);
  } finally { await unlink(temporary).catch(() => {}); }
  console.log(JSON.stringify({ event: "matrix_details", records: ships.length, rsi: primary.length,
    ready: ready.length, bucket: bucketSource.status, matched: rows.filter(Boolean).length, ...budget }));
  return payload;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await buildMatrixDetails();
