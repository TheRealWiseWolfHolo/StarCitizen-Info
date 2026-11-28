import { validateFeed } from "./feed-health.mjs";
// Public RSI catalog identities can seed the existing SPViewer resolver when the wiki list is unavailable.
// Missing specifications remain unknown; prices/offers never come from this slow pipeline.
export function detailEntriesFromCatalog(catalog) {
  validateFeed(catalog, "ships");
  const entries = catalog.ships.filter(s => typeof s.name === "string" && s.name.trim()).map(ship => ({
    name: ship.name, aliases: Array.isArray(ship.aliases) ? ship.aliases.filter(x => typeof x === "string") : [],
    pageUrl: typeof ship.url === "string" ? ship.url : null,
    manufacturer: ship.manufacturer ?? null, manufacturerSlug: ship.manufacturerSlug ?? null,
    career: ship.type ?? null, role: ship.focus ?? null, size: null,
    inGameStatus: ship.productionStatus ?? null,
    pledgeAvailability: typeof ship.purchasable === "boolean" ? (ship.purchasable ? "Available" : "Unavailable") : null,
    minCrew: Number.isInteger(ship.minCrew) ? ship.minCrew : null,
    maxCrew: Number.isInteger(ship.maxCrew) ? ship.maxCrew : null,
    technicalSpecs: [],
  }));
  if (entries.length < 200) throw new Error("RSI detail seed is incomplete");
  return entries;
}

export function hasUsableNewDetail(detail) {
  return Array.isArray(detail?.technicalSections) && detail.technicalSections.some(section =>
    Array.isArray(section.items) && section.items.some(item => typeof item.value === "string" && item.value.trim()));
}
