import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildManufacturerDirectory,
  resolveManufacturer
} from "./manufacturer-logos.mjs";
import { fetchRSIGraphQLWithRetry } from "./rsi-graphql-retry.mjs";

const ORIGIN = "https://robertsspaceindustries.com";
const GRAPHQL_URL = `${ORIGIN}/graphql`;
const SOURCE_PAGE_URL =
  `${ORIGIN}/en/pledge/ships?sale=true&sale=false&sortField=name&sortDirection=asc`;
const SHIP_UPGRADE_PAGE_URL = `${ORIGIN}/pledge-store/ship-upgrades`;
const SHIP_UPGRADE_GRAPHQL_URL = `${ORIGIN}/pledge-store/api/upgrade/v2/graphql`;
const STORE_AVAILABILITY_SOURCE = {
  name: "Roberts Space Industries pledge ship listing",
  url: SOURCE_PAGE_URL,
  field: "purchasable"
};
const STORE_UPGRADE_SOURCE = {
  name: "Roberts Space Industries ship upgrade app",
  url: SHIP_UPGRADE_PAGE_URL,
  graphql: SHIP_UPGRADE_GRAPHQL_URL,
  field: "ship(id, from).skus"
};
const PRIMARY_PUBLISHED_BASE_URL = "https://starcitizen-info.pages.dev";
const PAGE_SIZE = 100;
const NOT_FOR_SALE_MSRP_LABEL = "Not For Sale";
const MEDIA_DIRECTORY_NAME = "media/ships";
const IMAGE_COMPOSERS = [
  { name: "900", size: "SIZE_900", ratio: "RATIO_16_9", extension: "WEBP" },
  { name: "1000", size: "SIZE_1000", ratio: "RATIO_16_9", extension: "WEBP" }
];
const SHIP_NAME_OVERRIDES = new Map([
  ["A2 Hercules", "Hercules Starlifter A2"],
  ["C2 Hercules", "Hercules Starlifter C2"],
  ["M2 Hercules", "Hercules Starlifter M2"],
  ["Mercury", "Mercury Star Runner"],
  ["Ursa", "Ursa Rover"],
  ["315p", "315p Explorer"],
  ["Caterpillar Best In Show Edition 2949", "Caterpillar 2949 Best in Show"],
  ["Cutlass Black Best In Show Edition 2949", "Cutlass Black 2949 Best in Show"],
  ["Hammerhead Best In Show Edition 2949", "Hammerhead 2949 Best in Show"],
  ["Reclaimer Best In Show Edition 2949", "Reclaimer 2949 Best in Show"]
]);
const CONSTELLATION_MK_IV_LEGACY_NAMES = new Map([
  ["Constellation Mk IV Andromeda", "Constellation Andromeda"],
  ["Constellation Mk IV Aquila", "Constellation Aquila"],
  ["Constellation Mk IV Phoenix", "Constellation Phoenix"],
  ["Constellation Mk IV Taurus", "Constellation Taurus"]
]);
const SYNTHETIC_SHIP_VARIANTS = [
  {
    // RSI no longer includes this limited variant in the pledge ship listing.
    // Preserve its last published, distinct record rather than using Phoenix
    // imagery or silently dropping its MSRP and role.
    name: "Constellation Mk IV Phoenix Emerald",
    sourceName: "Constellation Mk IV Phoenix",
    canonicalName: "Constellation Mk IV Phoenix Emerald",
    equivalentNames: ["Constellation Phoenix Emerald"],
    aliases: ["Constellation Phoenix Emerald"],
    thumbnailUrl: "https://robertsspaceindustries.com/i/0de3a7751934fa99af9f97b82f213264dc48564f/resize(1820,1024,cover,ADdPNihJzmPbNuTnFsH1DqUeqBRpXdSXVVtgJTyDDgscGKrzJuoFjResipDjw3i1JRppQ6EUgPvJD8WH4SsnGnzrr)/source.webp",
    overrides: {
      slug: "11fgef6c3lmni",
      url: "https://robertsspaceindustries.com/pledge/ships/rsi-constellation/Constellation-Phoenix-Emerald",
      type: "exploration",
      focus: "Touring",
      minCrew: 3,
      maxCrew: 4,
      msrpCentsUsd: 35000,
      msrpUsd: 350,
      purchasable: false,
      storeAvailable: false,
      storeAvailability: "Unavailable"
    }
  },
  {
    name: "A.T.L.S.",
    sourceName: "ATLS",
    displayDuplicateOf: "ATLS",
    hiddenInCatalog: true
  },
  {
    name: "Gladius Dunlevy",
    sourceName: "Gladius",
    overrides: { purchasable: false },
    thumbnailUrl: "https://media.robertsspaceindustries.com/nuv5c3lkfqrbd/source.jpg"
  },
  {
    name: "Mustang Omega : AMD Edition",
    sourceName: "Mustang Omega",
    overrides: {
      msrpCentsUsd: null,
      msrpUsd: null,
      msrpLabel: NOT_FOR_SALE_MSRP_LABEL,
      purchasable: false
    }
  },
  {
    name: "Genesis Starliner",
    sourceName: "Genesis",
    displayDuplicateOf: "Genesis",
    hiddenInCatalog: true
  },
  {
    name: "Cutlass 2949 Best In Show",
    sourceName: "Cutlass Black 2949 Best in Show",
    displayDuplicateOf: "Cutlass Black 2949 Best in Show",
    hiddenInCatalog: true
  },
  {
    name: "Reliant Tana - Skirmisher",
    sourceName: "Reliant Tana",
    displayDuplicateOf: "Reliant Tana",
    hiddenInCatalog: true
  },
  {
    name: "350r Racer",
    sourceName: "350r",
    displayDuplicateOf: "350r",
    hiddenInCatalog: true
  },
  {
    name: "600i Touring Module",
    sourceName: "600i Touring",
    displayDuplicateOf: "600i Touring",
    hiddenInCatalog: true
  },
  {
    name: "600i Exploration Module",
    sourceName: "600i Explorer",
    displayDuplicateOf: "600i Explorer",
    hiddenInCatalog: true
  },
  {
    name: "600i Executive Edition",
    sourceName: "600i Explorer",
    thumbnailUrl:
      "https://media.starcitizen.tools/thumb/f/fe/600i_-_Legatus_Navium_Edition.jpg/800px-600i_-_Legatus_Navium_Edition.jpg.webp",
    overrides: {
      msrpCentsUsd: null,
      msrpUsd: null,
      msrpLabel: NOT_FOR_SALE_MSRP_LABEL,
      purchasable: false
    }
  },
  {
    name: "Ursa Rover Fortuna",
    sourceName: "Ursa Fortuna",
    displayDuplicateOf: "Ursa Fortuna",
    hiddenInCatalog: true
  },
  {
    name: "Nova Tank",
    sourceName: "Nova",
    displayDuplicateOf: "Nova",
    hiddenInCatalog: true
  },
  {
    name: "Dragonfly Star Kitten Edition",
    sourceName: "Dragonfly Black",
    overrides: {
      msrpCentsUsd: null,
      msrpUsd: null,
      msrpLabel: NOT_FOR_SALE_MSRP_LABEL,
      purchasable: false
    }
  },
  {
    name: "MOLE - Carbon Edition",
    sourceName: "Argo Mole Carbon Edition",
    displayDuplicateOf: "Argo Mole Carbon Edition",
    hiddenInCatalog: true
  }
];

const SHIP_LIST_QUERY = `query GetShipList($query: SearchQuery!, $storeFront: String = "pledge") {
  store(name: $storeFront, browse: true) {
    search(query: $query) {
      count
      totalCount
      resources {
        ...RSIShipListFragment
        __typename
      }
      __typename
    }
    __typename
  }
}

fragment RSIShipListFragment on RSIShip {
  ...RSIShipBaseFragment
  manufacturerId
  featuredForShipList
  minCrew
  maxCrew
  manufacturer {
    ...RSIManufacturerMinimalFragment
    __typename
  }
  imageComposer {
    ...ImageComposerFragment
    __typename
  }
  __typename
}

fragment RSIManufacturerMinimalFragment on RSIManufacturer {
  name
  __typename
}

fragment ImageComposerFragment on ImageComposer {
  name
  slot
  url
  __typename
}

fragment RSIShipBaseFragment on RSIShip {
  id
  title
  name
  url
  slug
  type
  focus
  msrp
  purchasable
  productionStatus
  lastUpdate
  publishStart
  __typename
}`;

const SHIP_UPGRADE_QUERY = `query initShipUpgrade {
  ships {
    id
    name
    msrp
    skus {
      id
      title
      available
      price
      body
      unlimitedStock
      availableStock
    }
  }
}`;

const SHIP_UPGRADE_DETAILS_QUERY = `query getShipDetails($id: Int!, $fromShipId: Int) {
  ship(id: $id, from: $fromShipId) {
    id
    name
    msrp
    skus {
      id
      title
      price
      upgradePrice
      unlimitedStock
      showStock
      available
      availableStock
      limitedTimeOffer
      body
    }
  }
}`;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = resolve(__dirname, "..");
const OUTPUT_DIRECTORY = process.env.CATALOG_OUTPUT_DIR ? resolve(process.env.CATALOG_OUTPUT_DIR) : resolve(PROJECT_ROOT, "docs");
const OUTPUT_PATH = resolve(OUTPUT_DIRECTORY, "ships.json");
const RESOURCE_MANIFEST_OUTPUT_PATH = resolve(OUTPUT_DIRECTORY, "resource-manifest.json");
const MEDIA_OUTPUT_PATH = resolve(OUTPUT_DIRECTORY, "media", "ships");

function buildQueryVariables(page) {
  return {
    storeFront: "pledge",
    query: {
      page,
      limit: PAGE_SIZE,
      sort: {
        field: "name",
        direction: "asc"
      },
      ships: {
        filters: {
          sale: [true, false]
        },
        imageComposer: IMAGE_COMPOSERS,
        all: false
      }
    }
  };
}

function absoluteUrl(value) {
  if (!value) {
    return null;
  }

  try {
    return new URL(value, ORIGIN).toString();
  } catch {
    return null;
  }
}

function createThumbnailUrls(imageComposer) {
  const thumbnails = {};

  for (const item of imageComposer ?? []) {
    if (!item?.name || !item?.url) {
      continue;
    }

    thumbnails[item.name] = absoluteUrl(item.url);
  }

  return thumbnails;
}

function pickPrimaryThumbnail(thumbnailUrls) {
  return (
    thumbnailUrls["1000"] ??
    thumbnailUrls["900"] ??
    Object.values(thumbnailUrls)[0] ??
    null
  );
}

function normalizeShipName(name) {
  if (!name) {
    return null;
  }

  return SHIP_NAME_OVERRIDES.get(name) ?? name;
}

function deriveMsrpLabel({ msrpCentsUsd, purchasable }) {
  if (msrpCentsUsd === null && purchasable === false) {
    return NOT_FOR_SALE_MSRP_LABEL;
  }

  return null;
}

function deriveStoreAvailability(purchasable) {
  return purchasable ? "Available" : "Unavailable";
}

function normalizeCents(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeInteger(value) {
  if (typeof value === "number" && Number.isInteger(value)) {
    return value;
  }

  if (typeof value === "string") {
    const parsedValue = Number.parseInt(value, 10);
    return Number.isInteger(parsedValue) ? parsedValue : null;
  }

  return null;
}

function centsToUsd(cents) {
  return cents === null ? null : cents / 100;
}

function isWarbondSku(sku) {
  const haystack = [sku?.title, sku?.body]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return haystack.includes("warbond");
}

function normalizeShip(resource) {
  const normalizedName = normalizeShipName(resource.name ?? resource.title ?? null);
  const legacyConstellationName = CONSTELLATION_MK_IV_LEGACY_NAMES.get(normalizedName);
  const thumbnailUrls = createThumbnailUrls(resource.imageComposer);
  const msrpCentsUsd =
    typeof resource.msrp === "number" && Number.isFinite(resource.msrp)
      ? resource.msrp
      : null;
  const purchasable = Boolean(resource.purchasable);
  const msrpLabel = deriveMsrpLabel({ msrpCentsUsd, purchasable });
  const manufacturerName = resource.manufacturer?.name ?? null;
  const manufacturer = resolveManufacturer(manufacturerName);

  return {
    id: String(resource.id ?? ""),
    title: normalizedName,
    name: normalizedName,
    ...(legacyConstellationName ? { aliases: [legacyConstellationName] } : {}),
    slug: resource.slug ?? null,
    url: absoluteUrl(resource.url),
    manufacturerId:
      typeof resource.manufacturerId === "number" ? resource.manufacturerId : null,
    manufacturer: manufacturerName,
    manufacturerSlug: manufacturer.slug,
    type: resource.type ?? null,
    focus: resource.focus ?? null,
    msrpCentsUsd,
    msrpUsd: msrpCentsUsd === null ? null : msrpCentsUsd / 100,
    ...(msrpLabel ? { msrpLabel } : {}),
    purchasable,
    storeAvailable: purchasable,
    storeAvailability: deriveStoreAvailability(purchasable),
    productionStatus: resource.productionStatus ?? null,
    featuredForShipList: Boolean(resource.featuredForShipList),
    minCrew: typeof resource.minCrew === "number" ? resource.minCrew : null,
    maxCrew: typeof resource.maxCrew === "number" ? resource.maxCrew : null,
    publishStart: resource.publishStart ?? null,
    lastUpdate: resource.lastUpdate ?? null,
    thumbnailUrl: pickPrimaryThumbnail(thumbnailUrls),
    thumbnailUrls
  };
}

function mediaRequestHeaders(referer = SOURCE_PAGE_URL) {
  return {
    "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": referer,
    "User-Agent": "Mozilla/5.0"
  };
}

function hashSourceURL(sourceURL) {
  return createHash("sha256").update(sourceURL).digest("hex");
}

function extensionForContentType(contentType) {
  const normalizedType = contentType?.split(";")[0]?.trim().toLowerCase();
  switch (normalizedType) {
    case "image/jpeg":
      return ".jpg";
    case "image/png":
      return ".png";
    case "image/webp":
      return ".webp";
    case "image/avif":
      return ".avif";
    case "image/gif":
      return ".gif";
    default:
      return "";
  }
}

function inferMirroredExtension(sourceURL, contentType) {
  try {
    const sourceExtension = extname(new URL(sourceURL).pathname).toLowerCase();
    if (sourceExtension) {
      return sourceExtension;
    }
  } catch {
    // Fall back to content type below.
  }

  return extensionForContentType(contentType) || ".bin";
}

function mirroredMediaURL(fileName) {
  return `${PRIMARY_PUBLISHED_BASE_URL}/${MEDIA_DIRECTORY_NAME}/${fileName}`;
}

async function mirrorMediaAsset(sourceURL) {
  const response = await fetch(sourceURL, {
    headers: mediaRequestHeaders(sourceURL)
  });

  if (!response.ok) {
    throw new Error(`Media mirror request failed with HTTP ${response.status}`);
  }

  const contentType = response.headers.get("content-type");
  const extension = inferMirroredExtension(sourceURL, contentType);
  const fileName = `${hashSourceURL(sourceURL)}${extension}`;
  const outputPath = resolve(MEDIA_OUTPUT_PATH, fileName);
  const body = Buffer.from(await response.arrayBuffer());

  await writeFile(outputPath, body);

  return {
    sourceUrl: sourceURL,
    mirroredUrl: mirroredMediaURL(fileName),
    fileName,
    contentType: contentType ?? null
  };
}

function rewriteThumbnailMap(thumbnailUrls, mirroredResourcesBySource) {
  return Object.fromEntries(
    Object.entries(thumbnailUrls).map(([key, value]) => [
      key,
      mirroredResourcesBySource.get(value)?.mirroredUrl ?? value
    ])
  );
}

async function mirrorShipMedia(ships) {
  await rm(MEDIA_OUTPUT_PATH, { recursive: true, force: true });
  await mkdir(MEDIA_OUTPUT_PATH, { recursive: true });

  const sourceURLs = Array.from(
    new Set(
      ships.flatMap((ship) => [
        ship.thumbnailUrl,
        ...Object.values(ship.thumbnailUrls ?? {})
      ]).filter(Boolean)
    )
  );

  const mirroredResourcesBySource = new Map();

  for (const sourceURL of sourceURLs) {
    try {
      const mirroredResource = await mirrorMediaAsset(sourceURL);
      mirroredResourcesBySource.set(sourceURL, mirroredResource);
    } catch (error) {
      console.warn(`Unable to mirror ${sourceURL}: ${error.message}`);
    }
  }

  const mirroredShips = ships.map((ship) => {
    const sourceThumbnailUrl = ship.thumbnailUrl;
    const sourceThumbnailUrls = { ...ship.thumbnailUrls };
    const mirroredThumbnailUrls = rewriteThumbnailMap(sourceThumbnailUrls, mirroredResourcesBySource);

    return {
      ...ship,
      sourceThumbnailUrl,
      sourceThumbnailUrls,
      thumbnailUrl: sourceThumbnailUrl
        ? mirroredResourcesBySource.get(sourceThumbnailUrl)?.mirroredUrl ?? sourceThumbnailUrl
        : null,
      thumbnailUrls: mirroredThumbnailUrls
    };
  });

  return {
    ships: mirroredShips,
    resources: Array.from(mirroredResourcesBySource.values()).sort((left, right) =>
      left.fileName.localeCompare(right.fileName)
    )
  };
}

function appendSyntheticShipVariants(ships) {
  const existingNames = new Set(ships.map((ship) => ship.name));
  let nextSyntheticID = ships.reduce((currentMax, ship) => {
    const numericID = Number.parseInt(ship.id, 10);
    return Number.isFinite(numericID) ? Math.max(currentMax, numericID) : currentMax;
  }, 0);

  for (const variant of SYNTHETIC_SHIP_VARIANTS) {
    if (existingNames.has(variant.name) ||
        variant.equivalentNames?.some((name) => existingNames.has(name))) {
      continue;
    }

    const sourceShip = ships.find((ship) => ship.name === variant.sourceName);
    if (!sourceShip) {
      continue;
    }

    const displayDuplicateOf =
      variant.displayDuplicateOf ?? variant.overrides?.displayDuplicateOf ?? null;
    const hiddenInCatalog = Boolean(
      variant.hiddenInCatalog ?? variant.overrides?.hiddenInCatalog ?? false
    );
    const canonicalName =
      variant.canonicalName ?? displayDuplicateOf ?? variant.sourceName ?? null;

    if (hiddenInCatalog || displayDuplicateOf) {
      sourceShip.aliases = Array.from(
        new Set([...(sourceShip.aliases ?? []), variant.name].filter(Boolean))
      );
    }

    const { aliases: _sourceAliases, ...sourceShipFields } = sourceShip;
    const variantAliases = Array.from(
      new Set([...(variant.aliases ?? []), ...(hiddenInCatalog ? [variant.name] : [])].filter(Boolean))
    );

    // Separate reward editions can override their base model's sale flag.
    // The app displays the derived label before consulting the details feed.
    const purchasable = variant.overrides?.purchasable ?? sourceShip.purchasable;
    nextSyntheticID += 1;
    ships.push({
      ...sourceShipFields,
      id: String(nextSyntheticID),
      title: variant.name,
      name: variant.name,
      ...(variant.overrides ?? {}),
      purchasable,
      storeAvailable: purchasable,
      storeAvailability: deriveStoreAvailability(purchasable),
      ...(canonicalName ? { canonicalName } : {}),
      ...(displayDuplicateOf ? { displayDuplicateOf } : {}),
      ...(hiddenInCatalog ? { hiddenInCatalog } : {}),
      ...(variant.duplicateReason ? { duplicateReason: variant.duplicateReason } : {}),
      ...(variantAliases.length ? { aliases: variantAliases } : {}),
      thumbnailUrl: variant.thumbnailUrl ?? sourceShip.thumbnailUrl,
      thumbnailUrls: variant.thumbnailUrl
        ? {
            ...sourceShip.thumbnailUrls,
            "900": variant.thumbnailUrl,
            "1000": variant.thumbnailUrl
          }
        : sourceShip.thumbnailUrls
    });
    existingNames.add(variant.name);
  }

  return ships;
}

function validateConstellationCoverage(ships) {
  for (const [currentName, legacyName] of CONSTELLATION_MK_IV_LEGACY_NAMES) {
    const current = ships.find((ship) => ship.name === currentName);
    const legacy = ships.find((ship) => ship.name === legacyName);
    if (!current && !legacy) {
      throw new Error(`Missing Constellation variant: ${currentName}`);
    }
    if (current && !current.aliases?.includes(legacyName)) {
      throw new Error(`${currentName} is missing its legacy name alias.`);
    }
  }

  const emerald = ships.find((ship) =>
    ["Constellation Mk IV Phoenix Emerald", "Constellation Phoenix Emerald"].includes(ship.name)
  );
  if (!emerald || !Number.isFinite(emerald.msrpUsd) ||
      !emerald.thumbnailUrl || !emerald.focus) {
    throw new Error("Constellation Phoenix Emerald is missing price, image, or role data.");
  }
}

function buildSummary(ships) {
  const manufacturers = new Map();
  let purchasableCount = 0;
  let unavailableCount = 0;
  let flightReadyCount = 0;
  let inConceptCount = 0;

  for (const ship of ships) {
    if (ship.purchasable) {
      purchasableCount += 1;
    } else {
      unavailableCount += 1;
    }

    if (ship.productionStatus === "flight-ready") {
      flightReadyCount += 1;
    }

    if (ship.productionStatus === "in-concept") {
      inConceptCount += 1;
    }

    const key = ship.manufacturer ?? "Unknown";
    manufacturers.set(key, (manufacturers.get(key) ?? 0) + 1);
  }

  return {
    purchasableCount,
    unavailableCount,
    flightReadyCount,
    inConceptCount,
    manufacturers: Array.from(manufacturers.entries())
      .sort((left, right) => {
        if (right[1] !== left[1]) {
          return right[1] - left[1];
        }

        return left[0].localeCompare(right[0]);
      })
      .map(([name, count]) => ({ name, count }))
  };
}

let rsiFetcher = fetch;

async function fetchShipPage(page) {
  const response = await fetchRSIGraphQLWithRetry(GRAPHQL_URL, {
    method: "POST",
    headers: {
      "Accept": "application/json",
      "Accept-Language": "en-US,en;q=0.9",
      "Content-Type": "application/json;charset=UTF-8",
      "Origin": ORIGIN,
      "Referer": SOURCE_PAGE_URL,
      "User-Agent": "Mozilla/5.0"
    },
    body: JSON.stringify([
      {
        operationName: "GetShipList",
        variables: buildQueryVariables(page),
        query: SHIP_LIST_QUERY
      }
    ])
  }, { label: `RSI ship catalog GraphQL page ${page}`, fetcher: rsiFetcher });

  if (!response.ok) {
    throw new Error(`RSI GraphQL request failed with HTTP ${response.status}.`);
  }

  const payload = await response.json();
  const result = Array.isArray(payload) ? payload[0] : payload;

  if (result?.errors?.length) {
    const message = result.errors
      .map((entry) => entry?.message ?? "Unknown GraphQL error")
      .join("; ");
    throw new Error(`RSI GraphQL returned errors: ${message}`);
  }

  const search = result?.data?.store?.search;
  if (!search) {
    throw new Error("RSI GraphQL response did not contain store.search data.");
  }

  return search;
}

async function fetchAllShips() {
  const collected = [];
  const seenIds = new Set();
  let totalCount = 0;
  let page = 1;

  while (true) {
    const search = await fetchShipPage(page);
    const resources = search.resources ?? [];

    if (!totalCount) {
      totalCount = search.totalCount ?? resources.length;
    }

    for (const resource of resources) {
      const id = String(resource.id ?? "");
      if (!id || seenIds.has(id)) {
        continue;
      }

      seenIds.add(id);
      collected.push(resource);
    }

    if (!resources.length || collected.length >= totalCount) {
      break;
    }

    page += 1;
  }

  return {
    totalCount,
    ships: collected
  };
}

function normalizeStoreUpgradeOffer(ship, sku) {
  const targetShipID = normalizeInteger(ship?.id);
  const targetShipName = normalizeShipName(ship?.name ?? null);
  const targetShipMsrpCentsUsd = normalizeCents(ship?.msrp);
  const priceCentsUsd = normalizeCents(sku?.price);

  if (
    targetShipID === null ||
    !targetShipName ||
    targetShipMsrpCentsUsd === null ||
    priceCentsUsd === null ||
    priceCentsUsd <= 0 ||
    priceCentsUsd >= targetShipMsrpCentsUsd
  ) {
    return null;
  }

  const savingsCentsUsd = targetShipMsrpCentsUsd - priceCentsUsd;
  const skuID = normalizeInteger(sku?.id);
  const fallbackID = `${targetShipID}-${sku?.title ?? "warbond"}-${priceCentsUsd}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  return {
    id: skuID === null ? `rsi-upgrade-${fallbackID}` : `rsi-upgrade-sku-${skuID}`,
    type: "warbond",
    skuId: skuID,
    title: sku?.title ?? "Warbond Edition",
    targetShipId: String(targetShipID),
    targetShipName,
    targetShipMsrpCentsUsd,
    targetShipMsrpUsd: centsToUsd(targetShipMsrpCentsUsd),
    priceCentsUsd,
    priceUsd: centsToUsd(priceCentsUsd),
    savingsCentsUsd,
    savingsUsd: centsToUsd(savingsCentsUsd),
    available: sku?.available !== false,
    unlimitedStock:
      typeof sku?.unlimitedStock === "boolean" ? sku.unlimitedStock : null,
    showStock:
      typeof sku?.showStock === "boolean" ? sku.showStock : null,
    availableStock:
      typeof sku?.availableStock === "number" ? sku.availableStock : null,
    limitedTimeOffer:
      typeof sku?.limitedTimeOffer === "boolean" ? sku.limitedTimeOffer : null,
    source: STORE_UPGRADE_SOURCE
  };
}

function storeUpgradeProbeSource(ships, targetShip, sku) {
  const targetShipID = normalizeInteger(targetShip?.id);
  const priceCentsUsd = normalizeCents(sku?.price);

  if (targetShipID === null || priceCentsUsd === null) {
    return null;
  }

  return ships
    .filter((ship) => {
      const shipID = normalizeInteger(ship?.id);
      const msrpCentsUsd = normalizeCents(ship?.msrp);
      return shipID !== null &&
        shipID !== targetShipID &&
        msrpCentsUsd !== null &&
        msrpCentsUsd < priceCentsUsd;
    })
    .sort((left, right) => normalizeCents(right.msrp) - normalizeCents(left.msrp))[0] ?? null;
}

async function fetchShipUpgradeDetails(targetShipID, sourceShipID) {
  const response = await fetchRSIGraphQLWithRetry(SHIP_UPGRADE_GRAPHQL_URL, {
    method: "POST",
    headers: {
      "Accept": "application/json",
      "Accept-Language": "en-US,en;q=0.9",
      "Content-Type": "application/json",
      "Origin": ORIGIN,
      "Referer": SHIP_UPGRADE_PAGE_URL,
      "User-Agent": "Mozilla/5.0"
    },
    body: JSON.stringify({
      operationName: "getShipDetails",
      variables: {
        id: targetShipID,
        fromShipId: sourceShipID
      },
      query: SHIP_UPGRADE_DETAILS_QUERY
    })
  }, { label: "RSI ship upgrade detail GraphQL", fetcher: rsiFetcher });

  if (!response.ok) {
    throw new Error(`RSI ship upgrade detail GraphQL request failed with HTTP ${response.status}.`);
  }

  const payload = await response.json();

  if (payload?.errors?.length) {
    const message = payload.errors
      .map((entry) => entry?.message ?? "Unknown GraphQL error")
      .join("; ");
    throw new Error(`RSI ship upgrade detail GraphQL returned errors: ${message}`);
  }

  return payload?.data?.ship ?? null;
}

async function verifiedStoreUpgradeOffer(ships, ship, sku) {
  const targetShipID = normalizeInteger(ship?.id);
  const skuID = normalizeInteger(sku?.id);
  const sourceShip = storeUpgradeProbeSource(ships, ship, sku);

  if (targetShipID === null || skuID === null || !sourceShip) {
    return null;
  }

  const sourceShipID = normalizeInteger(sourceShip.id);
  if (sourceShipID === null) {
    return null;
  }

  const detailShip = await fetchShipUpgradeDetails(targetShipID, sourceShipID);
  const liveSku = detailShip?.skus?.find((entry) => normalizeInteger(entry?.id) === skuID);

  if (!liveSku || liveSku.available === false) {
    return null;
  }

  return normalizeStoreUpgradeOffer(ship, {
    ...sku,
    ...liveSku,
    price: sku.price
  });
}

async function fetchStoreUpgradeOffers() {
  const response = await fetchRSIGraphQLWithRetry(SHIP_UPGRADE_GRAPHQL_URL, {
    method: "POST",
    headers: {
      "Accept": "application/json",
      "Accept-Language": "en-US,en;q=0.9",
      "Content-Type": "application/json",
      "Origin": ORIGIN,
      "Referer": SHIP_UPGRADE_PAGE_URL,
      "User-Agent": "Mozilla/5.0"
    },
    body: JSON.stringify({
      operationName: "initShipUpgrade",
      variables: {},
      query: SHIP_UPGRADE_QUERY
    })
  }, { label: "RSI ship upgrade GraphQL", fetcher: rsiFetcher });

  if (!response.ok) {
    throw new Error(`RSI ship upgrade GraphQL request failed with HTTP ${response.status}.`);
  }

  const payload = await response.json();

  if (payload?.errors?.length) {
    const message = payload.errors
      .map((entry) => entry?.message ?? "Unknown GraphQL error")
      .join("; ");
    throw new Error(`RSI ship upgrade GraphQL returned errors: ${message}`);
  }

  const ships = payload?.data?.ships;
  if (!Array.isArray(ships)) {
    throw new Error("RSI ship upgrade GraphQL response did not contain data.ships.");
  }

  const candidates = ships
    .flatMap((ship) =>
      (ship.skus ?? [])
        .filter((sku) => sku?.available !== false && isWarbondSku(sku))
        .map((sku) => ({ ship, sku }))
    )
    .filter(({ ship, sku }) => normalizeStoreUpgradeOffer(ship, sku));

  const offers = [];
  let verificationErrorCount = 0;
  for (const { ship, sku } of candidates) {
    try {
      const offer = await verifiedStoreUpgradeOffer(ships, ship, sku);
      if (offer) {
        offers.push(offer);
      }
    } catch (error) {
      verificationErrorCount += 1;
      console.warn(`Unable to verify store upgrade SKU ${sku?.id ?? "unknown"}: ${error.message}`);
    }
  }

  if (candidates.length > 0 && verificationErrorCount === candidates.length) {
    throw new Error("Unable to verify any RSI store upgrade offers against live ship details.");
  }

  return offers
    .sort((left, right) => {
      if (right.savingsCentsUsd !== left.savingsCentsUsd) {
        return right.savingsCentsUsd - left.savingsCentsUsd;
      }

      return left.targetShipName.localeCompare(right.targetShipName);
    });
}

async function main() {
  await mkdir(dirname(OUTPUT_PATH), { recursive: true });

  const { totalCount, ships } = await fetchAllShips();
  if (ships.length < 200) {
    throw new Error(`RSI returned only ${ships.length} ships; refusing to publish an incomplete catalog.`);
  }
  // A failed offer request must not publish an empty WBCCU feed with a fresh timestamp.
  const storeUpgradeOffers = await fetchStoreUpgradeOffers();
  const normalizedShips = appendSyntheticShipVariants(
    ships.map(normalizeShip)
  )
    .sort((left, right) => (left.name ?? "").localeCompare(right.name ?? ""));
  validateConstellationCoverage(normalizedShips);
  if (process.env.RSI_COMPARE_ONLY === "1" && !process.env.CATALOG_OUTPUT_DIR) throw new Error("Comparison requires an isolated output directory");
  const mirroredOutput = process.env.RSI_COMPARE_ONLY === "1"
    ? { ships: normalizedShips, resources: [] } : await mirrorShipMedia(normalizedShips);
  const syntheticCount = Math.max(0, normalizedShips.length - totalCount);

  const output = {
    generatedAt: new Date().toISOString(),
    source: {
      page: SOURCE_PAGE_URL,
      graphql: GRAPHQL_URL,
      storeAvailability: STORE_AVAILABILITY_SOURCE,
      storeUpgrades: STORE_UPGRADE_SOURCE
    },
    query: {
      sortField: "name",
      sortDirection: "asc",
      sale: [true, false]
    },
    count: mirroredOutput.ships.length,
    totalCount,
    syntheticCount,
    storeUpgradeOfferCount: storeUpgradeOffers.length,
    summary: buildSummary(mirroredOutput.ships),
    manufacturers: buildManufacturerDirectory(
      mirroredOutput.ships.map((ship) => ship.manufacturer)
    ),
    storeUpgradeOffers,
    ships: mirroredOutput.ships
  };

  const resourceManifest = {
    generatedAt: output.generatedAt,
    count: mirroredOutput.resources.length,
    resources: mirroredOutput.resources
  };

  await writeFile(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, "utf8");
  await writeFile(
    RESOURCE_MANIFEST_OUTPUT_PATH,
    `${JSON.stringify(resourceManifest, null, 2)}\n`,
    "utf8"
  );
  console.log(`Wrote ${mirroredOutput.ships.length} ships to ${OUTPUT_PATH}`);
  console.log(`Wrote ${mirroredOutput.resources.length} mirrored media resources to ${MEDIA_OUTPUT_PATH}`);
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  let transport;
  const mode = process.env.RSI_COLLECTION_TRANSPORT ?? "direct";
  Promise.resolve().then(async () => {
    if (mode === "browser") {
      transport = await (await import("./rsi-browser-fetch.mjs")).createBrowserFetcher();
      rsiFetcher = transport.fetcher;
    } else if (mode !== "direct") { throw new Error("Unknown RSI_COLLECTION_TRANSPORT"); }
    await main();
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  }).finally(async () => { await transport?.close(); });
}

export { appendSyntheticShipVariants, normalizeShip, normalizeShipName, validateConstellationCoverage };
