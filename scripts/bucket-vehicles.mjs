import { resolveManufacturer } from "./manufacturer-logos.mjs";
import { clean, positiveInt } from "./matrix-specifications.mjs";

export const BUCKET_API = "https://starcitizen.tools/api.php";
const queries = [
  'bucket("vehicle").select("page_name","career","role","minimum_crew","maximum_crew","production_state","pledge_availability","ship_matrix_size").limit(500).run()',
  'bucket("entity").select("page_name","class_name","manufacturer","uuid","kind").where("kind","Vehicle").limit(500).run()'
];

// Only reviewed alternate titles, scoped to the catalog ID and exact variant.
// Synthetic IDs move as new vehicles are added. Never use one as a stable RSI ID.
const alternateTitles = new Map([
  ["8:315p Explorer", "315p"], ["198:Ares Inferno", "Ares Star Fighter Inferno"],
  ["200:Ares Ion", "Ares Star Fighter Ion"], ["241:C8R Pisces", "C8R Pisces Rescue"],
  ["112:Dragonfly Black", "Dragonfly"], ["91:Genesis", "Genesis Starliner"],
  ["188:Gladius Pirate Edition", "Gladius Pirate"], ["183:HM6 Ballista", "Ballista"],
  ["233:HM6 Centurion", "Centurion"], ["225:HM6 Spartan", "Spartan"],
  ["164:Hercules Starlifter A2", "A2 Hercules Starlifter"],
  ["162:Hercules Starlifter C2", "C2 Hercules Starlifter"],
  ["163:Hercules Starlifter M2", "M2 Hercules Starlifter"],
  ["332:RAPTOR", "R.A.P.T.O.R"], ["139:Ursa Rover", "Ursa"],
  ["171:Valkyrie Liberator Edition", "Valkyrie Liberator"],
  ["108:Blade", "Blade (replica)"], ["93:Glaive", "Glaive (replica)"],
  ["303:Stinger", "Stinger (replica)"], ["variant:Dragonfly Star Kitten Edition", "Dragonfly Star Kitten"]
]);

const key = value => clean(value)?.normalize("NFC").toLowerCase();
function label(value) {
  const text = clean(value)?.replace(/\[https?:\/\/[^\s\]]+\s+([^\]]+)\]/gi, "$1")
    .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, "$1").replace(/\*+$/, "").trim();
  return text && !/[\[\]{}<>]|https?:\/\//i.test(text) ? text : undefined;
}

function index(payload) {
  const rows = payload?.bucket;
  // A full page can mean truncation. Do not treat partial results as a snapshot.
  if (payload?.error || !Array.isArray(rows) || rows.length < 200 || rows.length >= 500)
    throw new Error("Incomplete Bucket response");
  const pages = new Map();
  for (const row of rows) {
    const title = key(row?.page_name);
    if (!title) throw new Error("Invalid Bucket title");
    pages.set(title, pages.has(title) ? null : row);
  }
  return pages;
}

export async function fetchBucket(getJSON) {
  const [vehicles, entities] = await Promise.all(queries.map(async query => {
    const params = new URLSearchParams({ action: "bucket", format: "json", query });
    return index(await getJSON(BUCKET_API + "?" + params));
  }));
  return { vehicles, entities };
}

export function wikiMetadata(ship, { vehicles, entities }) {
  const name = clean(ship.name);
  const title = alternateTitles.get((ship.canonicalName ? "variant" : ship.id) + ":" + name) ?? name;
  const vehicle = vehicles.get(key(title));
  const entity = entities.get(key(title));
  if (!vehicle || entity?.kind !== "Vehicle" || !entity.manufacturer) return undefined;
  // Bucket credits Aegis for the Gemini. Its exact MISC class corroborates the RSI variant.
  const gemini = !ship.canonicalName && Number(ship.id) === 89 && name === "Starfarer Gemini" &&
    ship.manufacturer === "MISC" && entity.manufacturer === "Aegis Dynamics" &&
    entity.class_name === "MISC_Starfarer_Gemini";
  if (!gemini && resolveManufacturer(entity.manufacturer).slug !== resolveManufacturer(ship.manufacturer).slug)
    return undefined;
  // Squadron 42 availability does not establish release in the Persistent Universe.
  const production = label(vehicle.production_state);
  const state = /Squadron 42|Lore-only/i.test(production) ? undefined : production;
  const roles = Array.isArray(vehicle.role) ? vehicle.role : [vehicle.role];
  return {
    page: vehicle.page_name, manufacturer: entity.manufacturer,
    className: clean(entity.class_name),
    uuid: /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(entity.uuid) ? entity.uuid.toLowerCase() : undefined,
    career: label(vehicle.career), role: [...new Set(roles.map(label).filter(Boolean))].join(" / ") || undefined,
    size: label(vehicle.ship_matrix_size), minCrew: positiveInt(vehicle.minimum_crew),
    maxCrew: positiveInt(vehicle.maximum_crew),
    inGameStatus: /^flight ready$/i.test(state) ? "Flight ready" : state,
    pledgeAvailability: label(vehicle.pledge_availability)
  };
}
