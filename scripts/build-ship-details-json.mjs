import { writeFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as cheerio from "cheerio";
import { chromium } from "playwright";
import { detailEntriesFromCatalog, hasUsableNewDetail } from "./detail-catalog-seed.mjs";
import { preservePublishedDetails } from "./feed-health.mjs";
import {
  buildManufacturerDirectory,
  resolveManufacturer
} from "./manufacturer-logos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const docsDir = path.resolve(__dirname, "..", "docs");
const outputPath = path.join(docsDir, "ship-details.json");
const shipCatalogPath = path.join(docsDir, "ships.json");

const LIST_URL = "https://starcitizen.tools/List_of_pledge_vehicles";
const SITE_ORIGIN = "https://starcitizen.tools";
const LIST_API_URL = `${SITE_ORIGIN}/api.php`;
const SPVIEWER_ORIGIN = "https://www.spviewer.eu";
const PLEDGE_VEHICLE_API_LIMIT = parsePositiveInteger(
  process.env.PLEDGE_VEHICLE_API_LIMIT,
  500
);
const SPVIEWER_DETAIL_CONCURRENCY = parsePositiveInteger(
  process.env.SPVIEWER_DETAIL_CONCURRENCY,
  8
);
const SPVIEWER_INDEX_GOTO_TIMEOUT_MS = parsePositiveInteger(
  process.env.SPVIEWER_INDEX_GOTO_TIMEOUT_MS,
  45_000
);
const SPVIEWER_INDEX_READY_TIMEOUT_MS = parsePositiveInteger(
  process.env.SPVIEWER_INDEX_READY_TIMEOUT_MS,
  60_000
);
const SPVIEWER_DETAIL_GOTO_TIMEOUT_MS = parsePositiveInteger(
  process.env.SPVIEWER_DETAIL_GOTO_TIMEOUT_MS,
  20_000
);
const SPVIEWER_DETAIL_READY_TIMEOUT_MS = parsePositiveInteger(
  process.env.SPVIEWER_DETAIL_READY_TIMEOUT_MS,
  25_000
);
const SHIP_DETAILS_LIMIT = parsePositiveInteger(process.env.SHIP_DETAILS_LIMIT, 0);
const PREVIOUS_SHIP_DETAILS_URLS = parseURLList(
  process.env.PREVIOUS_SHIP_DETAILS_URLS ??
    process.env.PREVIOUS_SHIP_DETAILS_URL ??
    "https://starcitizen-info.pages.dev/ship-details.json," +
      "https://therealwisewolfholo.github.io/StarCitizen-Info/ship-details.json"
);
const PUBLISHED_SHIP_DETAILS_URLS = parseURLList(
  process.env.SHIP_DETAILS_FRESHNESS_URLS || "https://starcitizen-info.pages.dev/ship-details.json"
);
const FORCE_SHIP_DETAILS_REFRESH =
  process.argv.includes("--force") || process.env.FORCE_SHIP_DETAILS_REFRESH === "1";
const SHIP_DETAILS_REFRESH_MAX_AGE_HOURS = parsePositiveInteger(
  process.env.SHIP_DETAILS_REFRESH_MAX_AGE_HOURS,
  12
);
const SHIP_DETAILS_REFRESH_MAX_AGE_MS = SHIP_DETAILS_REFRESH_MAX_AGE_HOURS * 60 * 60 * 1000;
const SPVIEWER_REFRESH_MIN_INTERVAL_HOURS = parsePositiveInteger(
  process.env.SPVIEWER_REFRESH_MIN_INTERVAL_HOURS,
  SHIP_DETAILS_REFRESH_MAX_AGE_HOURS
);
const SPVIEWER_REFRESH_MIN_INTERVAL_MS = SPVIEWER_REFRESH_MIN_INTERVAL_HOURS * 60 * 60 * 1000;

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

const SPVIEWER_WEAPONS_TABS = new Set([
  "Weapons",
  "Manned Turrets",
  "Remote Turrets",
  "PDC Turrets",
  "Missiles & Bombs",
  "EMP",
  "QED",
  "Mining",
  "Salvage",
  "Utility",
  "Defense",
  "Self Destruct"
]);

const SPVIEWER_LOADOUT_TABS = {
  Weapons: "Weapons & Utility",
  "Manned Turrets": "Weapons & Utility",
  "Remote Turrets": "Weapons & Utility",
  "PDC Turrets": "Weapons & Utility",
  "Missiles & Bombs": "Weapons & Utility",
  EMP: "Weapons & Utility",
  QED: "Weapons & Utility",
  Mining: "Weapons & Utility",
  Salvage: "Weapons & Utility",
  Utility: "Weapons & Utility",
  Defense: "Weapons & Utility",
  "Self Destruct": "Weapons & Utility",
  Shields: "Avionics & Systems",
  Coolers: "Avionics & Systems",
  "Power Plants": "Avionics & Systems",
  "Quantum Drives": "Propulsion & Thrusters",
  "Jump Drives": "Propulsion & Thrusters",
  "Fuel Intakes": "Propulsion & Thrusters",
  "Fuel Tanks": "Fuel",
  "Quantum Fuel Tanks": "Fuel",
  "Flight Controller": "Avionics & Systems",
  "Life Support": "Avionics & Systems",
  Radar: "Avionics & Systems",
  Cargo: "Cargo & Facilities"
};

const SPVIEWER_LOADOUT_SECTION_TITLES = new Set(Object.keys(SPVIEWER_LOADOUT_TABS));

const SPVIEWER_CONTROL_LINES = new Set([
  "RESET",
  "QUICK SELRESET",
  "QUICK SEL",
  "more_vert",
  "expand_less",
  "expand_more",
  "launch",
  "lock",
  "No hardpoint",
  "drag_indicator"
]);

const SPVIEWER_SPECIAL_ITEM_NAMES = new Set([
  "Countermeasure",
  "Self Destruct",
  "Fuel Port",
  "Utility Port",
  "Cargo Grid",
  "Storage"
]);

const SPVIEWER_TECHNICAL_SECTION_DEFINITIONS = [
  {
    title: "Hull",
    labels: ["Dimensions", "Mass", "Total health points", "Vital Part"],
    endTitles: ["Armor", "Weaponry", "Carrying Capacity", "Fuel", "Flight Performances", "Insurance"]
  },
  {
    title: "Armor",
    labels: ["Health points", "Damage Deflection Threshold", "Durability Damage Modifiers"],
    endTitles: ["Weaponry", "Carrying Capacity", "Fuel", "Flight Performances", "Insurance"]
  },
  {
    title: "Weaponry",
    labels: ["Pilot DPS", "Crew DPS", "Missiles & Bombs", "Shield(Bubble)"],
    endTitles: ["Carrying Capacity", "Fuel", "Flight Performances", "Insurance"]
  },
  {
    title: "Carrying Capacity",
    labels: ["Cargo Grid", "Storage"],
    endTitles: ["Fuel", "Flight Performances", "Insurance"]
  },
  {
    title: "Fuel",
    labels: ["Hydrogen", "Quantum", "subdirectory_arrow_rightRange", "Refuel Cost"],
    endTitles: ["Flight Performances", "Insurance"]
  },
  {
    title: "Flight Performances",
    labels: [
      "Mode toggling",
      "SCM / Forward Boost",
      "NAV",
      "Boost Ramp Up / Ramp Down",
      "Pitch / Yaw / Roll",
      "Boosted",
      "Accelerations",
      "Main",
      "Retro",
      "Up",
      "Down",
      "Strafe"
    ],
    endTitles: ["Insurance", "Continuous fire info", "POWER - COOLING - WEIGHT DISTRIBUTION"]
  },
  {
    title: "Insurance",
    labels: ["Claim / Expedite", "Expedite cost"],
    endTitles: ["Continuous fire info", "POWER - COOLING - WEIGHT DISTRIBUTION"]
  }
];

const SPVIEWER_MANUFACTURER_PREFIXES_BY_SLUG = {
  "aegis-dynamics": ["Aegis"],
  "anvil-aerospace": ["Anvil"],
  aopoa: ["Aopoa"],
  "argo-astronautics": ["Argo"],
  banu: ["Banu", "Banu Suli"],
  "consolidated-outland": ["CNOU", "Consolidated Outland", "C.O."],
  "crusader-industries": ["Crusader"],
  "drake-interplanetary": ["Drake"],
  esperia: ["Esperia"],
  "gatac-manufacture": ["Gatac"],
  "greys-market": ["Grey's Market", "Greys Market"],
  "greycat-industrial": ["Greycat"],
  "kruger-intergalactic": ["Kruger"],
  misc: ["MISC"],
  mirai: ["Mirai"],
  "origin-jumpworks": ["Origin"],
  "roberts-space-industries": ["RSI"],
  tumbril: ["Tumbril"]
};

const SPVIEWER_NAME_ALIASES = {
  "600i Executive Edition": ["600i", "Origin 600i"],
  "600i Explorer": ["600i", "Origin 600i"],
  "85X": ["85X Limited", "Origin 85X Limited"],
  "A.T.L.S.": ["ATLS", "Argo ATLS"],
  "ATLS": ["ATLS", "Argo ATLS"],
  "ATLS GEO": ["ATLS", "Argo ATLS"],
  "ATLS GEO IKTI": ["ATLS", "Argo ATLS"],
  "ATLS IKTI": ["ATLS", "Argo ATLS"],
  "Aurora Mk I CL": ["Aurora CL", "RSI Aurora CL"],
  "Aurora Mk I LN": ["Aurora LN", "RSI Aurora LN"],
  "Aurora Mk I LX": ["Aurora LX", "RSI Aurora LX"],
  "Aurora Mk I MR": ["Aurora MR", "RSI Aurora MR"],
  "Ballista Dunestalker": ["Ballista", "Anvil Ballista"],
  "Ballista Snowblind": ["Ballista", "Anvil Ballista"],
  "Blade (replica)": ["Blade", "Esperia Blade"],
  "Carrack Expedition": ["Carrack", "Anvil Carrack"],
  "Caterpillar Best In Show Edition": ["Caterpillar", "Drake Caterpillar"],
  "F8C Lightning Executive Edition": ["F8C Lightning", "Anvil F8C Lightning"],
  "Constellation Phoenix Emerald": ["Constellation Phoenix", "RSI Constellation Phoenix"],
  "Cutlass Black Best In Show Edition": ["Cutlass Black", "Drake Cutlass Black"],
  "Dragonfly Black": ["Dragonfly", "Drake Dragonfly"],
  "Dragonfly Star Kitten": ["Dragonfly", "Drake Dragonfly"],
  "F7C Hornet Wildfire Mk I": ["F7C Hornet Wildfire", "Anvil F7C Hornet Wildfire"],
  "F7C-M Super Hornet Heartseeker Mk I": [
    "F7C-M Hornet Heartseeker Mk I",
    "Anvil F7C-M Hornet Heartseeker Mk I"
  ],
  "F7C-R Hornet Tracker Mk I": ["F7C-R Hornet Tracker", "Anvil F7C-R Hornet Tracker"],
  "F7C-S Hornet Ghost Mk I": ["F7C-S Hornet Ghost", "Anvil F7C-S Hornet Ghost"],
  "Glaive (replica)": ["Glaive", "Esperia Glaive"],
  "Hammerhead Best In Show Edition": ["Hammerhead", "Aegis Hammerhead"],
  HoverQuad: ["C.O. HoverQuad", "CNOU HoverQuad"],
  "MOLE - Carbon Edition": ["MOLE", "Argo MOLE"],
  "MOLE Carbon": ["MOLE", "Argo MOLE"],
  "MOLE Talus": ["MOLE", "Argo MOLE"],
  "M50": ["M50 Interceptor", "Origin M50 Interceptor"],
  Merchantman: ["Banu Merchantman", "Banu Suli Merchantman"],
  "Mustang Alpha Vindicator": ["Mustang Alpha", "C.O. Mustang Alpha", "CNOU Mustang Alpha"],
  "Nautilus Solstice Edition": ["Nautilus", "Aegis Nautilus"],
  "Nox Kue": ["Nox", "Aopoa Nox"],
  "P-72 Archimedes Emerald": ["P-72 Archimedes", "Kruger P-72 Archimedes"],
  "Reclaimer Best In Show Edition": ["Reclaimer", "Aegis Reclaimer"],
  "Sabre Raven": ["Sabre", "Aegis Sabre"],
  "Scythe (replica)": ["Scythe", "Vanduul Scythe"],
  "Stinger (replica)": ["Stinger", "Esperia Stinger"],
  "Ursa Fortuna": ["Ursa", "RSI Ursa"],
  "Valkyrie Liberator": ["Valkyrie", "Anvil Valkyrie"],
  "Dragonfly Star Kitten Edition": ["Dragonfly", "Drake Dragonfly"],
  "Caterpillar 2949 Best in Show": ["Caterpillar", "Drake Caterpillar"],
  "Cutlass Black 2949 Best in Show": ["Cutlass Black", "Drake Cutlass Black"],
  "Hammerhead 2949 Best in Show": ["Hammerhead", "Aegis Hammerhead"],
  "Reclaimer 2949 Best in Show": ["Reclaimer", "Aegis Reclaimer"],
  "Valkyrie Liberator Edition": ["Valkyrie", "Anvil Valkyrie"]
};

const DETAIL_DISPLAY_DUPLICATES = {
  "315p": "315p Explorer",
  "A2 Hercules Starlifter": "Hercules Starlifter A2",
  "Ares Star Fighter Inferno": "Ares Inferno",
  "Ares Star Fighter Ion": "Ares Ion",
  "Blade (replica)": "Blade",
  "C2 Hercules Starlifter": "Hercules Starlifter C2",
  "C8R Pisces Rescue": "C8R Pisces",
  "Dragonfly Star Kitten": "Dragonfly Star Kitten Edition",
  "M2 Hercules Starlifter": "Hercules Starlifter M2",
  "Ursa": "Ursa Rover",
  "Valkyrie Liberator": "Valkyrie Liberator Edition"
};

const SYNTHETIC_SHIP_DETAIL_ALIASES = [
  { name: "A.T.L.S.", sourceName: "ATLS" },
  { name: "315p Explorer", sourceName: "315p" },
  { name: "Ares Inferno", sourceName: "Ares Star Fighter Inferno" },
  { name: "Ares Ion", sourceName: "Ares Star Fighter Ion" },
  { name: "Blade", sourceName: "Blade (replica)" },
  { name: "C8R Pisces", sourceName: "C8R Pisces Rescue" },
  { name: "Caterpillar 2949 Best in Show", sourceName: "Caterpillar Best In Show Edition" },
  { name: "Cutlass Black 2949 Best in Show", sourceName: "Cutlass Black Best In Show Edition" },
  { name: "Dragonfly Star Kitten Edition", sourceName: "Dragonfly Star Kitten" },
  { name: "F8C Lightning Executive Edition", sourceName: "F8C Lightning" },
  { name: "Gladius Pirate Edition", sourceName: "Gladius Pirate" },
  { name: "Hercules Starlifter A2", sourceName: "A2 Hercules Starlifter" },
  { name: "Hercules Starlifter C2", sourceName: "C2 Hercules Starlifter" },
  { name: "Hercules Starlifter M2", sourceName: "M2 Hercules Starlifter" },
  { name: "Hammerhead 2949 Best in Show", sourceName: "Hammerhead Best In Show Edition" },
  { name: "MOLE - Carbon Edition", sourceName: "MOLE" },
  { name: "Mustang Omega : AMD Edition", sourceName: "Mustang Omega" },
  { name: "Nautilus Solstice Edition", sourceName: "Nautilus" },
  { name: "Reclaimer 2949 Best in Show", sourceName: "Reclaimer Best In Show Edition" },
  { name: "Sabre Raven", sourceName: "Sabre" },
  { name: "Ursa Rover", sourceName: "Ursa" },
  { name: "Valkyrie Liberator Edition", sourceName: "Valkyrie Liberator" }
];

const PLEDGE_VEHICLE_ASK_CONDITIONS = [
  "[[:+]]",
  "[[Category:Pledge ships||Pledge vehicles]]"
];

const PLEDGE_VEHICLE_ASK_PRINTOUTS = [
  "?Page Image",
  "?Manufacturer",
  "?Career",
  "?Role",
  "?Ship matrix size=Size",
  "?Production state",
  "?Pledge availability",
  "?Entity length=Length",
  "?Entity width=Width",
  "?Entity height=Height",
  "?Mass",
  "?Minimum crew=Min crew",
  "?Maximum crew=Max crew",
  "?Vehicle inventory=Stowage",
  "?Cargo capacity=Cargo",
  "?SCM speed",
  "?Maximum speed=Max speed",
  "?Roll rate=Roll",
  "?Pitch rate=Pitch",
  "?Yaw rate=Yaw",
  "?Concept announcement date=Concept date"
];

let previousShipDetailSnapshotPromise = null;

async function main() {
  if (await shouldReuseFreshShipDetailsOutput()) {
    return;
  }

  console.log(`Fetching vehicle list from ${LIST_API_URL}`);
  let baseEntries;
  let listSource = { name: "StarCitizen.tools", pageUrl: LIST_URL, apiUrl: LIST_API_URL };
  try {
    baseEntries = await fetchPledgeVehicleEntries();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`StarCitizen.tools vehicle list is unavailable: ${reason}`);
    try {
      const catalog = JSON.parse(await readFile(shipCatalogPath, "utf8"));
      baseEntries = detailEntriesFromCatalog(catalog);
      listSource = { name: "Published RSI ship catalog", pageUrl: catalog.source?.page ?? "https://robertsspaceindustries.com/en/pledge/ships", apiUrl: null };
      console.warn("Using validated RSI catalog identities for the independent specification refresh");
    } catch {
      if (await reusePreviousShipDetailsOutput()) return;
      throw new Error("No valid ship identity list or prior detail snapshot is available");
    }
  }
  const generatedAt = new Date().toISOString();
  const details = await buildShipDetails(baseEntries, generatedAt);
  const storeAvailabilityIndex = await loadStoreAvailabilityIndex();
  const ships = annotateShipsWithStoreAvailability(
    applyShipDetailDisplayMetadata(details.ships),
    storeAvailabilityIndex.byName
  );

  if (details.usedSpviewerFallback) {
    // Retain the complete validated snapshot; a failed refresh must not drop old identities.
    if (await reusePreviousShipDetailsOutput()) return;
    throw new Error("No successful complete specification snapshot is available");
  }
  const payload = {
    generatedAt: details.usedSpviewerFallback ? details.spviewerLastSuccessfulUpdateAt : generatedAt,
    sourcePageUrl: listSource.pageUrl,
    sourceApiUrl: listSource.apiUrl,
    listSourceName: listSource.name,
    detailSourceUrl: SPVIEWER_ORIGIN,
    storeAvailabilitySource: storeAvailabilityIndex.source,
    detailSource: {
      name: "SPViewer",
      url: SPVIEWER_ORIGIN,
      lastSuccessfulUpdateAt: details.spviewerLastSuccessfulUpdateAt,
      usedFallback: details.usedSpviewerFallback,
      fallbackReason: details.spviewerFallbackReason
    },
    shipCount: ships.length,
    manufacturers: buildManufacturerDirectory(ships.map((ship) => ship.manufacturer)),
    ships
  };

  await mkdir(docsDir, { recursive: true });
  await writeFile(outputPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  console.log(`Wrote ${ships.length} ship detail entries to ${outputPath}`);
}

async function shouldReuseFreshShipDetailsOutput() {
  if (FORCE_SHIP_DETAILS_REFRESH) {
    console.log("Force refresh requested; ignoring published ship-details output.");
    return false;
  }

  const reusablePayload = await loadFreshPublishedShipDetailsPayload();
  if (!reusablePayload) {
    return false;
  }

  await mkdir(docsDir, { recursive: true });
  await writeFile(outputPath, JSON.stringify(reusablePayload.payload, null, 2) + "\n", "utf8");
  console.log(
    `Reused published ship details output from ${reusablePayload.url}; last ` +
      `StarCitizen.tools/SPViewer refresh at ${reusablePayload.generatedAt} is less than ` +
      `${SHIP_DETAILS_REFRESH_MAX_AGE_HOURS} hours old; next refresh allowed at ` +
      reusablePayload.nextRefreshAt
  );
  return true;
}

async function reusePreviousShipDetailsOutput() {
  try {
    await preservePublishedDetails({ docs: docsDir });
    return true;
  } catch {
    console.warn("No complete valid published ship detail snapshot was available");
    return false;
  }
}

async function loadFreshPublishedShipDetailsPayload() {
  for (const url of PUBLISHED_SHIP_DETAILS_URLS) {
    try {
      const payload = await loadPublishedShipDetailsPayloadFromURL(url);
      const snapshot = previousShipDetailSnapshotFromPayload(payload);

      if (!snapshot.ships.length || !snapshot.generatedAt) {
        throw new Error("published payload did not contain generatedAt and ships");
      }

      const generatedAtTime = Date.parse(snapshot.generatedAt);
      if (!Number.isFinite(generatedAtTime)) {
        throw new Error(`published payload has invalid generatedAt: ${snapshot.generatedAt}`);
      }

      const elapsedMs = Date.now() - generatedAtTime;
      if (elapsedMs < 0 || elapsedMs >= SHIP_DETAILS_REFRESH_MAX_AGE_MS) {
        const ageHours = Math.max(0, elapsedMs / 60 / 60 / 1000).toFixed(1);
        console.log(
          `Published ship details at ${url} are ${ageHours} hours old; refreshing sources.`
        );
        continue;
      }

      return {
        payload,
        url,
        generatedAt: snapshot.generatedAt,
        nextRefreshAt: new Date(generatedAtTime + SHIP_DETAILS_REFRESH_MAX_AGE_MS).toISOString()
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(`Could not check published ship details freshness from ${url}: ${reason}`);
    }
  }

  return null;
}

async function loadPublishedShipDetailsPayloadFromURL(url) {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
    headers: {
      "user-agent": USER_AGENT,
      accept: "application/json"
    }
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return JSON.parse(await response.text());
}

async function buildShipDetails(baseEntries, generatedAt) {
  if (!baseEntries.length) {
    throw new Error("Parsed 0 pledge vehicle rows from StarCitizen.tools.");
  }

  const entriesToBuild = SHIP_DETAILS_LIMIT > 0
    ? baseEntries.slice(0, SHIP_DETAILS_LIMIT)
    : baseEntries;

  if (entriesToBuild.length !== baseEntries.length) {
    console.log(`SHIP_DETAILS_LIMIT=${SHIP_DETAILS_LIMIT}; building ${entriesToBuild.length} entries`);
  }

  const previousSnapshot = await loadPreviousShipDetailSnapshot();
  const refreshThrottleReason = spviewerRefreshThrottleReason(previousSnapshot, generatedAt);

  if (refreshThrottleReason) {
    console.warn(`${refreshThrottleReason}; reusing previous detail snapshot where possible.`);
    const fallback = buildFallbackShipDetailsFromSnapshot(
      entriesToBuild,
      previousSnapshot,
      refreshThrottleReason
    );

    return {
      ships: appendSyntheticShipDetailAliases(fallback.ships),
      spviewerLastSuccessfulUpdateAt: fallback.lastSuccessfulUpdateAt,
      usedSpviewerFallback: true,
      spviewerFallbackReason: refreshThrottleReason
    };
  }

  try {
    const scrapedShips = await buildSpviewerShipDetails(entriesToBuild);
    const ships = await fillUnavailableSpviewerDetailsFromPreviousSnapshot(
      scrapedShips.map(ship => hasUsableSpviewerDetail(ship) ? { ...ship, specificationsUpdatedAt: generatedAt } : ship)
    );
    // Reused old records cannot make an unsuccessful scrape look freshly updated.
    const usableDetailCount = scrapedShips.filter(hasUsableSpviewerDetail).length;
    const minimumUsableDetailCount = minimumUsableSpviewerDetailCount(entriesToBuild.length);

    if (usableDetailCount < minimumUsableDetailCount) {
      throw new Error(
        `SPViewer detail scrape produced only ${usableDetailCount}/${entriesToBuild.length} usable entries`
      );
    }

    return {
      ships: appendSyntheticShipDetailAliases(ships),
      spviewerLastSuccessfulUpdateAt: generatedAt,
      usedSpviewerFallback: false,
      spviewerFallbackReason: null
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`SPViewer scrape failed; reusing previous detail snapshot where possible: ${reason}`);

    const fallback = await buildFallbackShipDetailsFromPreviousSnapshot(entriesToBuild, reason);
    return {
      ships: appendSyntheticShipDetailAliases(fallback.ships),
      spviewerLastSuccessfulUpdateAt: fallback.lastSuccessfulUpdateAt,
      usedSpviewerFallback: true,
      spviewerFallbackReason: reason
    };
  }
}

async function fetchPledgeVehicleEntries() {
  try {
    const entries = await fetchPledgeVehicleEntriesFromSemanticApi();
    if (entries.length) {
      return entries;
    }

    throw new Error("Semantic MediaWiki API returned no pledge vehicles");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(
      `StarCitizen.tools API fetch failed; falling back to list page HTML parsing: ${reason}`
    );
    const listHTML = await fetchText(LIST_URL);
    return parsePledgeVehicleEntriesFromHTML(listHTML);
  }
}

async function fetchPledgeVehicleEntriesFromSemanticApi() {
  const results = [];
  let offset = 0;

  while (true) {
    const url = new URL(LIST_API_URL);
    url.searchParams.set("action", "ask");
    url.searchParams.set("format", "json");
    url.searchParams.set(
      "query",
      buildPledgeVehicleAskQuery({
        limit: PLEDGE_VEHICLE_API_LIMIT,
        offset
      })
    );

    const payload = await fetchJSON(url.toString());
    const pageResults = Object.values(payload?.query?.results ?? {});
    results.push(...pageResults);

    const nextOffset = Number(payload?.["query-continue-offset"]);
    if (!Number.isFinite(nextOffset) || nextOffset <= offset) {
      break;
    }

    offset = nextOffset;
  }

  const seenNames = new Set();
  const entries = results
    .map(parseSemanticPledgeVehicleResult)
    .filter(Boolean)
    .filter((entry) => {
      if (seenNames.has(entry.name)) {
        return false;
      }

      seenNames.add(entry.name);
      return true;
    })
    .sort((left, right) => left.name.localeCompare(right.name));

  console.log(`Parsed ${entries.length} rows from the StarCitizen.tools API`);
  return entries;
}

function buildPledgeVehicleAskQuery({ limit, offset }) {
  return [
    ...PLEDGE_VEHICLE_ASK_CONDITIONS,
    ...PLEDGE_VEHICLE_ASK_PRINTOUTS,
    `limit=${limit}`,
    `offset=${offset}`
  ].join("|");
}

function parseSemanticPledgeVehicleResult(result) {
  const printouts = result?.printouts ?? {};
  const rawName = normalizeWhitespace(result?.fulltext);

  if (!rawName) {
    return null;
  }

  const pageUrl = typeof result?.fullurl === "string"
    ? result.fullurl
    : absoluteURL(wikiPagePathForTitle(rawName));
  const pagePath = wikiPagePathFromURL(pageUrl, rawName);
  const manufacturerName = semanticPrintoutText(printouts, "Manufacturer") || null;
  const manufacturer = resolveManufacturer(manufacturerName);

  const technicalSpecs = compactSpecs([
    spec("Length", semanticPrintoutText(printouts, "Length")),
    spec("Width", semanticPrintoutText(printouts, "Width")),
    spec("Height", semanticPrintoutText(printouts, "Height")),
    spec("Mass", semanticPrintoutText(printouts, "Mass")),
    spec("Minimum Crew", semanticPrintoutText(printouts, "Min crew")),
    spec("Maximum Crew", semanticPrintoutText(printouts, "Max crew")),
    spec("Vehicle Inventory", semanticPrintoutText(printouts, "Stowage")),
    spec("Cargo Capacity", semanticPrintoutText(printouts, "Cargo")),
    spec("SCM Speed", semanticPrintoutText(printouts, "SCM speed")),
    spec("Maximum Speed", semanticPrintoutText(printouts, "Max speed")),
    spec("Roll Rate", semanticPrintoutText(printouts, "Roll")),
    spec("Pitch Rate", semanticPrintoutText(printouts, "Pitch")),
    spec("Yaw Rate", semanticPrintoutText(printouts, "Yaw")),
    spec("Concept Announcement Date", semanticPrintoutText(printouts, "Concept date"))
  ]);

  return {
    name: rawName,
    pagePath,
    pageUrl,
    manufacturer: manufacturerName,
    manufacturerSlug: manufacturer.slug,
    career: semanticPrintoutText(printouts, "Career") || null,
    role: semanticPrintoutText(printouts, "Role") || null,
    size: semanticPrintoutText(printouts, "Size") || null,
    inGameStatus: semanticPrintoutText(printouts, "Production state") || null,
    pledgeAvailability: semanticPrintoutText(printouts, "Pledge availability") || null,
    minCrew: parseNullableInteger(semanticPrintoutText(printouts, "Min crew")),
    maxCrew: parseNullableInteger(semanticPrintoutText(printouts, "Max crew")),
    technicalSpecs
  };
}

function semanticPrintoutText(printouts, label) {
  return (printouts?.[label] ?? [])
    .map(formatSemanticPrintoutValue)
    .filter(Boolean)
    .join(", ");
}

function formatSemanticPrintoutValue(value) {
  if (typeof value === "string") {
    return normalizeWhitespace(value);
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return formatSemanticNumber(value);
  }

  if (!value || typeof value !== "object") {
    return "";
  }

  if (typeof value.timestamp === "string" || typeof value.timestamp === "number") {
    const timestamp = Number(value.timestamp);
    if (Number.isFinite(timestamp)) {
      return new Date(timestamp * 1000).toISOString().slice(0, 10);
    }
  }

  if (typeof value.value === "number" && Number.isFinite(value.value)) {
    return [formatSemanticNumber(value.value), normalizeWhitespace(value.unit)]
      .filter(Boolean)
      .join(" ");
  }

  if (typeof value.fulltext === "string") {
    return normalizeWhitespace(value.fulltext);
  }

  if (typeof value.raw === "string") {
    return normalizeWhitespace(value.raw);
  }

  return "";
}

function formatSemanticNumber(value) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 2
  }).format(value);
}

function wikiPagePathFromURL(pageUrl, fallbackName) {
  try {
    return new URL(pageUrl).pathname;
  } catch {
    return wikiPagePathForTitle(fallbackName);
  }
}

function parsePledgeVehicleEntriesFromHTML(listHTML) {
  const $ = cheerio.load(listHTML);
  const table = $("table.srf-datatable").first();

  if (!table.length) {
    throw new Error("Could not find the pledge vehicle table on starcitizen.tools.");
  }

  const headers = table
    .find("tr")
    .first()
    .find("th")
    .map((_, header) => normalizeWhitespace($(header).text()))
    .get();

  const headerIndex = buildHeaderIndex(headers);

  const rows = table.find("tbody tr").toArray();
  const baseEntries = rows
    .map((row) => parseListRow($, row, headerIndex))
    .filter(Boolean);

  console.log(`Parsed ${baseEntries.length} rows from the list page HTML`);

  if (!baseEntries.length) {
    throw new Error("Parsed 0 pledge vehicle rows from the list page.");
  }

  return baseEntries;
}

function spviewerRefreshThrottleReason(previousSnapshot, generatedAt) {
  if (!previousSnapshot.ships.length || !previousSnapshot.lastSuccessfulUpdateAt) {
    return null;
  }

  const lastSuccessfulUpdateTime = Date.parse(previousSnapshot.lastSuccessfulUpdateAt);
  const currentUpdateTime = Date.parse(generatedAt);

  if (!Number.isFinite(lastSuccessfulUpdateTime) || !Number.isFinite(currentUpdateTime)) {
    return null;
  }

  const elapsedMs = currentUpdateTime - lastSuccessfulUpdateTime;
  if (elapsedMs >= SPVIEWER_REFRESH_MIN_INTERVAL_MS) {
    return null;
  }

  const nextAllowedAt = new Date(
    lastSuccessfulUpdateTime + SPVIEWER_REFRESH_MIN_INTERVAL_MS
  ).toISOString();
  return (
    "SPViewer refresh skipped because last successful update at " +
    `${previousSnapshot.lastSuccessfulUpdateAt} is less than ` +
    `${SPVIEWER_REFRESH_MIN_INTERVAL_HOURS} hours old; next refresh allowed at ${nextAllowedAt}`
  );
}

function hasUsableSpviewerDetail(ship) {
  return !ship.unavailableReason;
}

function minimumUsableSpviewerDetailCount(entryCount) {
  return Math.min(50, Math.max(1, Math.floor(entryCount * 0.25)));
}

async function buildFallbackShipDetailsFromPreviousSnapshot(entries, reason) {
  const previousSnapshot = await loadPreviousShipDetailSnapshot();
  return buildFallbackShipDetailsFromSnapshot(entries, previousSnapshot, reason);
}

function buildFallbackShipDetailsFromSnapshot(entries, previousSnapshot, reason) {
  const previousByName = new Map(previousSnapshot.ships.map((ship) => [ship.name, ship]));

  if (!previousByName.size) {
    console.warn("No previous ship detail snapshot was available for fallback data.");
    return {
      ships: entries.map((entry) =>
        unavailableShip(entry, `SPViewer unavailable and no previous snapshot exists: ${reason}`)
      ),
      lastSuccessfulUpdateAt: null
    };
  }

  let reusedCount = 0;
  const ships = entries.map((entry) => {
    const previousShip = previousByName.get(entry.name);

    if (!previousShip) {
      return unavailableShip(entry, `SPViewer unavailable and no previous detail snapshot exists: ${reason}`);
    }

    reusedCount += 1;
    return mergePreviousShipDetail(entry, previousShip, previousSnapshot.lastSuccessfulUpdateAt);
  });

  console.warn(
    `Reused previous SPViewer detail snapshot for ${reusedCount}/${entries.length} ships` +
      (previousSnapshot.lastSuccessfulUpdateAt ? ` from ${previousSnapshot.lastSuccessfulUpdateAt}` : "")
  );
  return {
    ships,
    lastSuccessfulUpdateAt: previousSnapshot.lastSuccessfulUpdateAt
  };
}

async function loadPreviousShipDetailSnapshot() {
  if (!previousShipDetailSnapshotPromise) {
    previousShipDetailSnapshotPromise = loadPreviousShipDetailSnapshotUncached();
  }

  return previousShipDetailSnapshotPromise;
}

async function loadPreviousShipDetailSnapshotUncached() {
  for (const url of PREVIOUS_SHIP_DETAILS_URLS) {
    const deployedSnapshot = await loadPreviousShipDetailSnapshotFromURL(url);
    if (deployedSnapshot) {
      return deployedSnapshot;
    }
  }

  return loadPreviousShipDetailSnapshotFromFile(outputPath);
}

async function loadPreviousShipDetailSnapshotFromURL(url) {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
      headers: {
        "user-agent": USER_AGENT,
        accept: "application/json"
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const payload = JSON.parse(await response.text());
    const snapshot = previousShipDetailSnapshotFromPayload(payload);

    if (!snapshot.ships.length) {
      throw new Error("snapshot did not contain any ships");
    }

    console.log(`Loaded previous ship detail snapshot from ${url}`);
    return snapshot;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`Could not read previous ship detail snapshot from ${url}: ${reason}`);
    return null;
  }
}

async function loadPreviousShipDetailSnapshotFromFile(filePath) {
  try {
    const raw = await readFile(filePath, "utf8");
    const payload = JSON.parse(raw);
    return previousShipDetailSnapshotFromPayload(payload);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`Could not read previous ship detail snapshot from ${filePath}: ${reason}`);
    return emptyPreviousShipDetailSnapshot();
  }
}

function previousShipDetailSnapshotFromPayload(payload) {
  const ships = Array.isArray(payload.ships) ? payload.ships : [];

  return {
    generatedAt: typeof payload.generatedAt === "string" ? payload.generatedAt : null,
    lastSuccessfulUpdateAt: detailSourceLastSuccessfulUpdateAt(payload),
    ships
  };
}

function emptyPreviousShipDetailSnapshot() {
  return {
    generatedAt: null,
    lastSuccessfulUpdateAt: null,
    ships: []
  };
}

function detailSourceLastSuccessfulUpdateAt(payload) {
  if (typeof payload.detailSource?.lastSuccessfulUpdateAt === "string") {
    return payload.detailSource.lastSuccessfulUpdateAt;
  }

  return typeof payload.generatedAt === "string" ? payload.generatedAt : null;
}

async function fillUnavailableSpviewerDetailsFromPreviousSnapshot(ships) {
  const unavailableShips = ships.filter((ship) => !hasUsableSpviewerDetail(ship));

  if (!unavailableShips.length) {
    return ships;
  }

  const previousSnapshot = await loadPreviousShipDetailSnapshot();
  const previousByName = new Map(
    previousSnapshot.ships
      .filter(hasUsableSpviewerDetail)
      .map((ship) => [ship.name, ship])
  );

  if (!previousByName.size) {
    return ships;
  }

  let reusedCount = 0;
  const mergedShips = ships.map((ship) => {
    if (hasUsableSpviewerDetail(ship)) {
      return ship;
    }

    const previousShip = previousByName.get(ship.name);
    if (!previousShip) {
      return ship;
    }

    reusedCount += 1;
    return mergePreviousShipDetail(ship, previousShip, previousSnapshot.lastSuccessfulUpdateAt);
  });

  if (reusedCount > 0) {
    console.warn(
      `Reused previous SPViewer detail snapshot for ${reusedCount}/${unavailableShips.length} unavailable ships`
    );
  }

  return mergedShips;
}

async function loadStoreAvailabilityIndex() {
  try {
    const raw = await readFile(shipCatalogPath, "utf8");
    const payload = JSON.parse(raw);
    const ships = Array.isArray(payload.ships) ? payload.ships : [];
    const byName = new Map();

    for (const ship of ships) {
      const key = storeAvailabilityKey(ship.name ?? ship.title);
      if (!key) {
        continue;
      }

      const storeAvailable = typeof ship.storeAvailable === "boolean"
        ? ship.storeAvailable
        : typeof ship.purchasable === "boolean"
          ? ship.purchasable
          : null;
      const storeAvailability =
        normalizeWhitespace(ship.storeAvailability).trim() ||
        (typeof storeAvailable === "boolean" ? deriveStoreAvailability(storeAvailable) : null);

      if (storeAvailability || typeof storeAvailable === "boolean") {
        byName.set(key, {
          storeAvailability,
          storeAvailable
        });
      }
    }

    return {
      source: payload.source?.storeAvailability ?? null,
      byName
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`Could not read RSI store availability from ships.json: ${reason}`);
    return {
      source: null,
      byName: new Map()
    };
  }
}

function annotateShipsWithStoreAvailability(ships, availabilityByName) {
  return ships.map((ship) => {
    const availability = availabilityByName.get(storeAvailabilityKey(ship.name));

    if (!availability) {
      return ship;
    }

    return {
      ...ship,
      storeAvailable: availability.storeAvailable,
      storeAvailability: availability.storeAvailability
    };
  });
}

function applyShipDetailDisplayMetadata(ships) {
  return ships.map((ship) => {
    const displayDuplicateOf = DETAIL_DISPLAY_DUPLICATES[ship.name];
    if (!displayDuplicateOf) {
      return ship;
    }

    const aliases = Array.from(new Set([...(ship.aliases ?? []), ship.name].filter(Boolean)));

    return {
      ...ship,
      canonicalName: ship.canonicalName ?? displayDuplicateOf,
      displayDuplicateOf,
      hiddenInCatalog: true,
      duplicateReason: ship.duplicateReason ?? "Alternate name for an RSI catalog display entry",
      ...(aliases.length ? { aliases } : {})
    };
  });
}

function storeAvailabilityKey(name) {
  return normalizeWhitespace(name).toLowerCase();
}

function deriveStoreAvailability(storeAvailable) {
  return storeAvailable ? "Available" : "Unavailable";
}

function mergePreviousShipDetail(entry, previousShip, previousUpdatedAt) {
  return {
    ...previousShip,
    ...entry,
    specificationsUpdatedAt: previousShip.specificationsUpdatedAt ?? previousUpdatedAt,
    description: previousShip.description ?? null,
    technicalSections: Array.isArray(previousShip.technicalSections) ? previousShip.technicalSections : [],
    specificationSections: Array.isArray(previousShip.specificationSections)
      ? previousShip.specificationSections
      : [],
    componentEntries: Array.isArray(previousShip.componentEntries) ? previousShip.componentEntries : [],
    weaponsUtilityEntries: Array.isArray(previousShip.weaponsUtilityEntries)
      ? previousShip.weaponsUtilityEntries
      : [],
    componentSummary: previousShip.componentSummary ?? emptySpecificationSummary(),
    weaponsUtilitySummary: previousShip.weaponsUtilitySummary ?? emptySpecificationSummary(),
    spviewerId: previousShip.spviewerId ?? null,
    spviewerName: previousShip.spviewerName ?? null,
    spviewerPageUrl: previousShip.spviewerPageUrl ?? null,
    unavailableReason: previousShip.unavailableReason ?? null
  };
}

function parseListRow($, row, headerIndex) {
  const cells = $(row).find("td").toArray();
  if (!cells.length) {
    return null;
  }

  const cellForHeader = (header) => {
    const index = headerIndex[header];
    return Number.isInteger(index) ? cells[index] : null;
  };
  const cellText = (header) => normalizeWhitespace($(cellForHeader(header)).text());
  const cellHTML = (header) => $(cellForHeader(header));

  const nameCell = cellHTML("Name");
  const nameLink = nameCell.find("a").first();
  const rawName = normalizeWhitespace(nameLink.text()) || cellText("Name");
  const pagePath = nameLink.attr("href")?.trim() || wikiPagePathForTitle(rawName);

  if (!rawName) {
    return null;
  }

  const technicalSpecs = compactSpecs([
    spec("Length", cellText("Entity length")),
    spec("Width", cellText("Entity width")),
    spec("Height", cellText("Entity height")),
    spec("Mass", cellText("Mass")),
    spec("Minimum Crew", cellText("Minimum crew")),
    spec("Maximum Crew", cellText("Maximum crew")),
    spec("Vehicle Inventory", cellText("Vehicle inventory")),
    spec("Cargo Capacity", cellText("Cargo capacity")),
    spec("SCM Speed", cellText("SCM speed")),
    spec("Maximum Speed", cellText("Maximum speed")),
    spec("Roll Rate", cellText("Roll rate")),
    spec("Pitch Rate", cellText("Pitch rate")),
    spec("Yaw Rate", cellText("Yaw rate")),
    spec("Concept Announcement Date", cellText("Concept announcement date"))
  ]);
  const manufacturerName = cellText("Manufacturer") || null;
  const manufacturer = resolveManufacturer(manufacturerName);

  return {
    name: rawName,
    pagePath,
    pageUrl: absoluteURL(pagePath),
    manufacturer: manufacturerName,
    manufacturerSlug: manufacturer.slug,
    career: cellText("Career") || null,
    role: cellText("Role") || null,
    size: cellText("Ship matrix size") || null,
    inGameStatus: cellText("Production state") || null,
    pledgeAvailability: cellText("Pledge availability") || null,
    minCrew: parseNullableInteger(cellText("Minimum crew")),
    maxCrew: parseNullableInteger(cellText("Maximum crew")),
    technicalSpecs
  };
}

function buildHeaderIndex(headers) {
  const headerIndex = {};

  headers.forEach((header, index) => {
    const normalizedHeader = header || (index === 0 ? "Name" : "");
    if (normalizedHeader && headerIndex[normalizedHeader] === undefined) {
      headerIndex[normalizedHeader] = index;
    }
  });

  return headerIndex;
}

async function buildSpviewerShipDetails(entries) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    serviceWorkers: "block",
    viewport: { width: 1440, height: 1400 }
  });

  await context.route("**/*", (route) => {
    const request = route.request();
    const resourceType = request.resourceType();
    const url = request.url();

    if (
      resourceType === "image" ||
      resourceType === "media" ||
      resourceType === "font" ||
      url.includes("fonts.googleapis.com") ||
      url.includes("fonts.gstatic.com") ||
      url.includes("data.spviewer.eu/js/script.js")
    ) {
      return route.abort();
    }

    return route.continue();
  });

  try {
    const spviewerIndex = await loadSpviewerVehicleIndex(context);
    const resolveVehicle = buildSpviewerVehicleResolver(spviewerIndex);
    const matchedEntries = entries.map((entry) => ({
      entry,
      vehicle: resolveVehicle(entry)
    }));
    const matchCount = matchedEntries.filter((item) => item.vehicle).length;
    console.log(`Matched ${matchCount}/${entries.length} ships to SPViewer vehicle pages`);

    const ships = await asyncPool(
      SPVIEWER_DETAIL_CONCURRENCY,
      matchedEntries,
      async ({ entry, vehicle }, index) => {
        if ((index + 1) % 25 === 0 || index === matchedEntries.length - 1) {
          console.log(`Resolving SPViewer ship detail pages ${index + 1}/${matchedEntries.length}`);
        }

        if (!vehicle) {
          return unavailableShip(entry, "No matching SPViewer vehicle entry");
        }

        try {
          const detailData = await scrapeSpviewerDetailPage(context, vehicle);
          if (!hasUsableNewDetail(detailData)) throw new Error("SPViewer returned no usable specification sections");
          return {
            ...entry,
            description: detailData.description,
            technicalSections: detailData.technicalSections,
            specificationSections: detailData.specificationSections,
            componentEntries: detailData.componentEntries,
            weaponsUtilityEntries: detailData.weaponsUtilityEntries,
            componentSummary: detailData.componentSummary,
            weaponsUtilitySummary: detailData.weaponsUtilitySummary,
            spviewerId: vehicle.id,
            spviewerName: vehicle.name,
            spviewerPageUrl: vehicle.pageUrl,
            unavailableReason: null
          };
        } catch (error) {
          return unavailableShip(
            entry,
            error instanceof Error ? error.message : String(error),
            vehicle
          );
        }
      }
    );

    return ships;
  } finally {
    await browser.close();
  }
}

async function loadSpviewerVehicleIndex(context) {
  const page = await context.newPage();

  try {
    await page.goto(SPVIEWER_ORIGIN, {
      waitUntil: "domcontentloaded",
      timeout: SPVIEWER_INDEX_GOTO_TIMEOUT_MS
    });
    await page.waitForFunction(
      () => {
        const shipCount = document.querySelectorAll(".ship[id]").length;
        const text = document.body.innerText || "";

        return (
          shipCount > 50 ||
          text.includes("API error") ||
          text.includes("Loading time is abnormally long")
        );
      },
      null,
      { timeout: SPVIEWER_INDEX_READY_TIMEOUT_MS }
    );

    const vehicles = await page.evaluate((origin) => {
      const byId = new Map();
      const ignoredLabels = new Set([
        "search",
        "released",
        "concept",
        "production",
        "prod.on hold",
        "next patch"
      ]);

      for (const element of Array.from(document.querySelectorAll(".ship[id]"))) {
        const id = element.id;
        const name = element.textContent?.replace(/\s+/g, " ").trim() ?? "";

        if (!id || !name || ignoredLabels.has(name.toLowerCase())) {
          continue;
        }

        const existing = byId.get(id);
        if (!existing || name.length > existing.name.length) {
          byId.set(id, {
            id,
            name,
            pageUrl: `${origin}/performance?ship=${encodeURIComponent(id)}`
          });
        }
      }

      return Array.from(byId.values());
    }, SPVIEWER_ORIGIN);

    console.log(`Loaded ${vehicles.length} SPViewer performance vehicle index entries`);

    if (vehicles.length < 50) {
      throw new Error(`SPViewer vehicle index unavailable (${vehicles.length} entries loaded)`);
    }

    return vehicles;
  } finally {
    await page.close();
  }
}

function buildSpviewerVehicleResolver(vehicles) {
  const vehicleByKey = new Map();

  for (const vehicle of vehicles) {
    const keys = new Set([
      spviewerNameKey(vehicle.name),
      spviewerNameKey(stripSpviewerManufacturerPrefix(vehicle.name))
    ]);

    for (const key of keys) {
      if (key && !vehicleByKey.has(key)) {
        vehicleByKey.set(key, vehicle);
      }
    }
  }

  return (entry) => {
    for (const candidate of buildSpviewerNameCandidates(entry)) {
      const vehicle = vehicleByKey.get(spviewerNameKey(candidate));
      if (vehicle) {
        return vehicle;
      }
    }

    return null;
  };
}

function buildSpviewerNameCandidates(entry) {
  const candidates = new Set([entry.name, ...(entry.aliases ?? [])]);
  const prefixes = SPVIEWER_MANUFACTURER_PREFIXES_BY_SLUG[entry.manufacturerSlug] ?? [];

  for (const prefix of prefixes) {
    candidates.add(`${prefix} ${entry.name}`);
  }

  if (entry.manufacturer) {
    candidates.add(`${entry.manufacturer} ${entry.name}`);
  }

  for (const alias of SPVIEWER_NAME_ALIASES[entry.name] ?? []) {
    candidates.add(alias);
  }

  return Array.from(candidates).filter(Boolean);
}

function stripSpviewerManufacturerPrefix(value) {
  const normalized = normalizeWhitespace(value);
  const prefixes = Object.values(SPVIEWER_MANUFACTURER_PREFIXES_BY_SLUG).flat();

  for (const prefix of prefixes.sort((left, right) => right.length - left.length)) {
    if (normalized.toLowerCase().startsWith(`${prefix.toLowerCase()} `)) {
      return normalized.slice(prefix.length + 1);
    }
  }

  return normalized;
}

function spviewerNameKey(value) {
  return normalizeWhitespace(value)
    .toLowerCase()
    .replace(/\bmk\s*1\b/g, "mk i")
    .replace(/\bmk\s*2\b/g, "mk ii")
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(the|edition)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function scrapeSpviewerDetailPage(context, vehicle) {
  const page = await context.newPage();

  try {
    await page.goto(vehicle.pageUrl, {
      waitUntil: "domcontentloaded",
      timeout: SPVIEWER_DETAIL_GOTO_TIMEOUT_MS
    });
    await page.waitForFunction(
      () => {
        const text = document.body.innerText || "";
        return text.includes("Hull") || text.includes("No vehicle") || text.includes("No hardpoint");
      },
      null,
      { timeout: SPVIEWER_DETAIL_READY_TIMEOUT_MS }
    );

    const lines = await page.evaluate(() =>
      document.body.innerText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
    );

    return parseSpviewerDetailLines(vehicle, lines);
  } finally {
    await page.close();
  }
}

function parseSpviewerDetailLines(vehicle, rawLines) {
  const lines = rawLines.map(normalizeWhitespace).filter(Boolean);
  const technicalSections = extractSpviewerTechnicalSections(lines);
  const specificationSections = extractSpviewerSpecificationSections(lines);
  const componentSections = specificationSections.filter(
    (section) => !SPVIEWER_WEAPONS_TABS.has(section.title)
  );
  const weaponsUtilitySections = specificationSections.filter((section) =>
    SPVIEWER_WEAPONS_TABS.has(section.title)
  );

  return {
    description: extractSpviewerDescription(lines),
    technicalSections: [
      ...technicalSections,
      ...specificationSections.map(toLegacyTechnicalSection)
    ],
    specificationSections,
    componentEntries: flattenSectionItems(componentSections),
    weaponsUtilityEntries: flattenSectionItems(weaponsUtilitySections),
    componentSummary: buildSpecificationSummary(componentSections),
    weaponsUtilitySummary: buildSpecificationSummary(weaponsUtilitySections),
    sourceVehicle: vehicle
  };
}

function extractSpviewerDescription(lines) {
  return sanitizeDescription(
    lines.find((line) =>
      line.length >= 80 &&
      !line.startsWith("SC Ships Performances Viewer") &&
      !line.includes("This simulation is based on")
    )
  );
}

function extractSpviewerTechnicalSections(lines) {
  return SPVIEWER_TECHNICAL_SECTION_DEFINITIONS
    .map((definition) => {
      const items = extractSpviewerKnownLabelItems(lines, definition);
      return items.length ? { title: definition.title, items } : null;
    })
    .filter(Boolean);
}

function extractSpviewerKnownLabelItems(lines, definition) {
  const start = lines.indexOf(definition.title);
  if (start === -1) {
    return [];
  }

  const end = findNextLineIndex(lines, start + 1, [
    ...definition.endTitles,
    "POWER - COOLING - WEIGHT DISTRIBUTION",
    "Continuous fire info",
    "drag_indicator"
  ]);
  const labels = new Set(definition.labels);
  const boundaryLabels = new Set([...definition.labels, ...definition.endTitles]);
  const items = [];

  for (let index = start + 1; index < end; index += 1) {
    const label = lines[index];
    if (!labels.has(label)) {
      continue;
    }

    const valueParts = [];
    let cursor = index + 1;

    while (cursor < end && !boundaryLabels.has(lines[cursor]) && !isSpviewerHardBoundary(lines[cursor])) {
      if (!isSpviewerControlLine(lines[cursor])) {
        valueParts.push(lines[cursor]);
      }
      cursor += 1;
    }

    const value = normalizeWhitespace(valueParts.join(" "));
    if (value) {
      items.push({ label, value });
    }
  }

  return dedupeSpecs(items);
}

function extractSpviewerSpecificationSections(lines) {
  const sections = [];

  for (let index = 0; index < lines.length - 1; index += 1) {
    if (lines[index] !== "drag_indicator") {
      continue;
    }

    const title = lines[index + 1];
    if (!SPVIEWER_LOADOUT_SECTION_TITLES.has(title)) {
      continue;
    }

    const next = findNextLineIndex(lines, index + 2, ["drag_indicator"]);
    const body = lines.slice(index + 2, next);
    const items = parseSpviewerLoadoutItems(body);

    if (items.length) {
      sections.push({
        tab: SPVIEWER_LOADOUT_TABS[title],
        title,
        items,
        summaryBySize: buildSectionSizeSummary(items)
      });
    }

    index = next - 1;
  }

  return sections;
}

function parseSpviewerLoadoutItems(sectionLines) {
  const lines = sectionLines.filter((line) => !isSpviewerControlLine(line));
  const items = [];
  let index = 0;

  while (index < lines.length) {
    const size = parseSpviewerSizeLabel(lines[index]);

    if (size) {
      const name = lines[index + 1];
      if (!name || isSpviewerControlLine(name) || isSpviewerNoDataLine(name)) {
        index += 1;
        continue;
      }

      const detailStart = index + 2;
      let detailEnd = detailStart;
      while (detailEnd < lines.length && !parseSpviewerSizeLabel(lines[detailEnd])) {
        if (SPVIEWER_SPECIAL_ITEM_NAMES.has(lines[detailEnd])) {
          break;
        }
        detailEnd += 1;
      }

      const details = lines.slice(detailStart, detailEnd).filter((line) => !isSpviewerNoDataLine(line));
      items.push(buildSpviewerLoadoutItem(name, size.label, details));
      index = detailEnd;
      continue;
    }

    if (SPVIEWER_SPECIAL_ITEM_NAMES.has(lines[index]) && !isSpviewerNoDataLine(lines[index + 1])) {
      const name = lines[index];
      const details = [];
      let detailEnd = index + 1;

      while (
        detailEnd < lines.length &&
        !parseSpviewerSizeLabel(lines[detailEnd]) &&
        !SPVIEWER_SPECIAL_ITEM_NAMES.has(lines[detailEnd])
      ) {
        details.push(lines[detailEnd]);
        detailEnd += 1;
      }

      items.push(buildSpviewerLoadoutItem(name, null, details));
      index = detailEnd;
      continue;
    }

    index += 1;
  }

  return items;
}

function buildSpviewerLoadoutItem(name, size, details) {
  const countAndSize = details.map(parseSpviewerCountAndSize).find(Boolean);
  const countLabel = details.find((line) => /^x\d+$/i.test(line)) ?? countAndSize?.countLabel ?? null;
  const normalizedCountLabel = countLabel?.startsWith("x")
    ? `${countLabel.slice(1)}x`
    : countLabel;
  const itemSize = size ?? countAndSize?.size ?? null;
  const subtitle = normalizeWhitespace(
    details
      .filter((line) => line !== countLabel && !parseSpviewerCountAndSize(line))
      .join(" · ")
  ) || null;

  return {
    name,
    internalName: null,
    countLabel: normalizedCountLabel,
    count: parseNullableInteger(normalizedCountLabel ?? ""),
    size: itemSize,
    sizeNumber: parseSizeNumber(itemSize),
    subtitle,
    level: null,
    pagePath: null,
    pageUrl: null
  };
}

function parseSpviewerSizeLabel(value) {
  const match = normalizeWhitespace(value).match(/^S(\d+)$/i);
  return match
    ? {
        label: `S${match[1]}`,
        sizeNumber: Number.parseInt(match[1], 10)
      }
    : null;
}

function parseSpviewerCountAndSize(value) {
  const match = normalizeWhitespace(value).match(/(\d+)x\s*S(\d+)/i);
  return match
    ? {
        countLabel: `${match[1]}x`,
        size: `S${match[2]}`
      }
    : null;
}

function unavailableShip(entry, reason, vehicle = null) {
  return {
    ...entry,
    description: null,
    technicalSections: [],
    specificationSections: [],
    componentEntries: [],
    weaponsUtilityEntries: [],
    componentSummary: emptySpecificationSummary(),
    weaponsUtilitySummary: emptySpecificationSummary(),
    spviewerId: vehicle?.id ?? null,
    spviewerName: vehicle?.name ?? null,
    spviewerPageUrl: vehicle?.pageUrl ?? null,
    unavailableReason: reason
  };
}

function findNextLineIndex(lines, start, targets) {
  const targetSet = new Set(targets);
  for (let index = start; index < lines.length; index += 1) {
    if (targetSet.has(lines[index])) {
      return index;
    }
  }

  return lines.length;
}

function isSpviewerControlLine(line) {
  return SPVIEWER_CONTROL_LINES.has(line);
}

function isSpviewerNoDataLine(line) {
  return !line || line === "No hardpoint" || line === "N/A";
}

function isSpviewerHardBoundary(line) {
  return line === "drag_indicator" || line === "POWER - COOLING - WEIGHT DISTRIBUTION";
}

function sanitizeDescription(value) {
  const normalized = normalizeWhitespace(value);
  if (!normalized) {
    return null;
  }

  return normalized
    .replace(/\[\d+\]/g, "")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function parseSizeNumber(size) {
  const matchedSize = size?.match(/^S(\d+)$/i);
  return matchedSize ? Number.parseInt(matchedSize[1], 10) : null;
}

function toLegacyTechnicalSection(section) {
  return {
    title: section.title || "Components",
    items: section.items.map((item) => ({
      label: item.name || "Component",
      value: legacyValueForItem(item)
    }))
  };
}

function legacyValueForItem(item) {
  const value = normalizeWhitespace(
    [item.countLabel, item.size, item.internalName, item.subtitle].filter(Boolean).join(" · ")
  );
  return value || null;
}

function flattenSectionItems(sections) {
  return sections.flatMap((section) =>
    section.items.map((item) => ({
      tab: section.tab,
      section: section.title,
      ...item
    }))
  );
}

function buildSpecificationSummary(sections) {
  const entries = flattenSectionItems(sections);

  return {
    totalEntries: entries.length,
    totalCount: entries.reduce((sum, entry) => sum + effectiveItemCount(entry), 0),
    bySection: sections.flatMap((section) =>
      section.summaryBySize.map((summary) => ({
        tab: section.tab,
        section: section.title,
        ...summary
      }))
    ),
    bySize: buildSizeSummary(entries)
  };
}

function buildSectionSizeSummary(items) {
  return buildSizeSummary(items);
}

function buildSizeSummary(entries) {
  const grouped = new Map();

  for (const entry of entries) {
    const key = entry.size || "Unknown";
    const current =
      grouped.get(key) ?? {
        size: entry.size || null,
        sizeNumber: entry.sizeNumber ?? null,
        count: 0,
        entryCount: 0
      };

    current.count += effectiveItemCount(entry);
    current.entryCount += 1;

    if (current.sizeNumber === null && entry.sizeNumber !== null) {
      current.sizeNumber = entry.sizeNumber;
    }

    grouped.set(key, current);
  }

  return Array.from(grouped.values()).sort(compareSizeSummary);
}

function compareSizeSummary(left, right) {
  if (left.sizeNumber !== null && right.sizeNumber !== null && left.sizeNumber !== right.sizeNumber) {
    return left.sizeNumber - right.sizeNumber;
  }

  if (left.sizeNumber !== null) {
    return -1;
  }

  if (right.sizeNumber !== null) {
    return 1;
  }

  return (left.size || "").localeCompare(right.size || "");
}

function effectiveItemCount(entry) {
  return typeof entry.count === "number" && Number.isFinite(entry.count) ? entry.count : 1;
}

function emptySpecificationSummary() {
  return {
    totalEntries: 0,
    totalCount: 0,
    bySection: [],
    bySize: []
  };
}

function dedupeSpecs(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = `${item.label}:::${item.value}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function spec(label, value) {
  if (!label || !value) {
    return null;
  }

  return { label, value };
}

function compactSpecs(items) {
  return items.filter(Boolean);
}

function appendSyntheticShipDetailAliases(ships) {
  const existingNames = new Set(ships.map((ship) => ship.name));

  for (const alias of SYNTHETIC_SHIP_DETAIL_ALIASES) {
    if (existingNames.has(alias.name)) {
      continue;
    }

    const sourceShip = ships.find((ship) => ship.name === alias.sourceName);
    if (!sourceShip) {
      continue;
    }

    const {
      displayDuplicateOf: _sourceDisplayDuplicateOf,
      hiddenInCatalog: _sourceHiddenInCatalog,
      duplicateReason: _sourceDuplicateReason,
      aliases: _sourceAliases,
      ...sourceShipFields
    } = sourceShip;

    ships.push({
      ...sourceShipFields,
      name: alias.name,
      canonicalName: alias.canonicalName ?? sourceShip.canonicalName ?? sourceShip.name
    });
    existingNames.add(alias.name);
  }

  return ships;
}

function normalizeWhitespace(value) {
  if (!value) {
    return "";
  }

  return value
    .replace(/\u00A0/g, " ")
    .replace(/\u202F/g, " ")
    .replace(/\u2764\uFE0F?/g, "HP")
    .replace(/\u{1F5E1}\uFE0F?/gu, "damage")
    .replace(/\s+/g, " ")
    .trim();
}

function parseNullableInteger(value) {
  const normalized = value.replace(/[^0-9]/g, "");
  return normalized ? Number.parseInt(normalized, 10) : null;
}

function absoluteURL(pathname) {
  return new URL(pathname, SITE_ORIGIN).toString();
}

function wikiPagePathForTitle(title) {
  const normalizedTitle = normalizeWhitespace(title).replace(/ /g, "_");
  return normalizedTitle ? `/${encodeURIComponent(normalizedTitle)}` : null;
}

async function fetchText(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(20_000),
    headers: {
      "user-agent": USER_AGENT,
      accept: "text/html,application/xhtml+xml"
    }
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} while loading ${url}`);
  }

  return response.text();
}

async function fetchJSON(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(20_000),
    headers: {
      "user-agent": USER_AGENT,
      accept: "application/json"
    }
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} while loading ${url}`);
  }

  return response.json();
}

function parsePositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseURLList(value) {
  return (value ?? "")
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean);
}

async function asyncPool(limit, items, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;

      if (index >= items.length) {
        return;
      }

      results[index] = await mapper(items[index], index);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

await main();
