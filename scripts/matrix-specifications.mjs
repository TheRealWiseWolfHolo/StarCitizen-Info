// Keep the tab names used by Hangar Express when splitting the two loadout views.
const WEAPONS = "Weapons & Utility";
const SYSTEMS = "Avionics & Systems";
const PROPULSION = "Propulsion & Thrusters";
const sections = {
  radar: [SYSTEMS, "Radar"], computers: [SYSTEMS, "Computers"],
  power_plants: [SYSTEMS, "Power Plants"], coolers: [SYSTEMS, "Coolers"],
  shield_generators: [SYSTEMS, "Shield Generators"], life_support: [SYSTEMS, "Life Support"],
  quantum_drives: [PROPULSION, "Quantum Drives"], jump_modules: [PROPULSION, "Jump Modules"],
  main_thrusters: [PROPULSION, "Main Thrusters"], maneuvering_thrusters: [PROPULSION, "Maneuvering Thrusters"],
  fuel_tanks: ["Fuel", "Fuel Tanks"], quantum_fuel_tanks: ["Fuel", "Quantum Fuel Tanks"],
  fuel_intakes: ["Fuel", "Fuel Intakes"],
  weapons: [WEAPONS, "Weapons"], turrets: [WEAPONS, "Turrets"],
  missiles: [WEAPONS, "Missiles"], utility_items: [WEAPONS, "Utility Items"]
};

export function clean(value) {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/\s+/g, " ").trim();
  return !text || /^(?:-|tbd|n\/a|unknown|none)$/i.test(text) ? undefined : text;
}

export function positiveInt(value) {
  if (!/^\d+$/.test(String(value))) return undefined;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

function equipmentSize(raw) {
  const value = clean(String(raw ?? ""))?.toUpperCase();
  if (/^\d{1,2}$/.test(value)) return { size: "S" + value, sizeNumber: Number(value) };
  if (["S", "M", "L", "C", "V", "SN"].includes(value)) return { size: value };
}

function equipmentItems(mount) {
  const items = [];
  const mounts = positiveInt(mount.mounts);
  const quantity = mount.quantity == null ? 1 : positiveInt(mount.quantity);
  const count = mounts && quantity ? mounts * quantity : undefined;
  const name = clean(mount.name);
  const named = name && !/\bTBD\b/i.test(name);
  if (named) {
    items.push({ name, count, ...(equipmentSize(mount.component_size) ?? equipmentSize(mount.size)),
      ...(quantity > 1 ? { mounts, quantity } : {}),
      subtitle: /^S\d+ (Weapon|Missiles?)$/i.test(name) ? "Model unspecified" : clean(mount.details) });
  }
  // RSI's children are per installation. A pair of identical gimbals is
  // represented by a single parent carrying two mounts, each with one gun.
  for (const child of mount.loadout ?? []) {
    const childName = clean(child.name);
    if (!childName || /\bTBD\b/i.test(childName)) continue;
    const perMount = positiveInt(child.count);
    const ammo = positiveInt(child.ammo);
    const ammoName = clean(child.ammo_name);
    items.push({ name: childName, ...equipmentSize(child.size),
      count: count && perMount ? count * perMount : undefined,
      level: named ? 1 : 0, subtitle: ammo && ammoName ? ammo + "x " + ammoName + " each" : undefined });
  }
  return items;
}

function bySize(items) {
  const groups = new Map();
  for (const { size, sizeNumber, count } of items) {
    const group = groups.get(size) ?? { size, sizeNumber, entryCount: 0, count: 0 };
    group.entryCount++;
    group.count += count ?? 0;
    groups.set(size, group);
  }
  return [...groups.values()].sort((a, b) => (a.sizeNumber ?? Infinity) - (b.sizeNumber ?? Infinity));
}

function summarize(groups) {
  const entries = groups.flatMap(({ tab, title, items }) =>
    items.map(item => ({ tab, section: title, ...item })));
  const summary = {
    totalEntries: entries.length, totalCount: entries.reduce((sum, item) => sum + (item.count ?? 0), 0),
    bySize: bySize(entries),
    bySection: groups.flatMap(({ tab, title, summaryBySize }) =>
      summaryBySize.map(group => ({ tab, section: title, ...group })))
  };
  return { entries, summary };
}

export function specifications(matrix) {
  const technicalSpecs = [];
  for (const [field, label, unit] of [
    ["length", "Length", "m"], ["beam", "Width", "m"], ["height", "Height", "m"],
    ["mass", "Mass", "kg"], ["cargocapacity", "Cargo", "SCU"],
    ["scm_speed", "SCM Speed", "m/s"], ["afterburner_speed", "Afterburner Speed", "m/s"]
  ]) {
    const value = matrix?.[field];
    if (Number.isFinite(value) && (value > 0 || (field === "cargocapacity" && value === 0))) {
      technicalSpecs.push({ label, value: value + " " + unit });
    }
  }

  const specificationSections = [];
  const groups = Object.values(matrix?.compiled ?? {});
  for (const [key, [tab, title]] of Object.entries(sections)) {
    const items = groups.flatMap(group => group[key] ?? []).flatMap(equipmentItems);
    if (items.length) specificationSections.push({ tab, title, items, summaryBySize: bySize(items) });
  }
  const components = summarize(specificationSections.filter(s => s.tab !== WEAPONS));
  const weapons = summarize(specificationSections.filter(s => s.tab === WEAPONS));
  const provisional = matrix && matrix.production_status !== "flight-ready";
  const technicalSections = provisional ? [
    { title: "RSI Ship Matrix", items: [{ label: "Specifications", value: "Provisional" }] }
  ] : [];
  return { technicalSpecs, technicalSections, specificationSections,
    componentEntries: components.entries, componentSummary: components.summary,
    weaponsUtilityEntries: weapons.entries, weaponsUtilitySummary: weapons.summary };
}
