import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
export function comparisonData(payload) {
  const ships = payload.ships.map(({ id, name, msrpCentsUsd, purchasable, productionStatus }) =>
    ({ id, name, msrpCentsUsd, purchasable, productionStatus })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const canonical = (value) => Array.isArray(value) ? value.map(canonical) :
    value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
  const offers = payload.storeUpgradeOffers.map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return { ships, offers };
}
export function comparePayloads(direct, browser) {
  const a = comparisonData(direct), b = comparisonData(browser);
  const hash = data => createHash("sha256").update(JSON.stringify(data)).digest("hex");
  return { equal: hash(a) === hash(b), directHash: hash(a), browserHash: hash(b),
    directShips: a.ships.length, browserShips: b.ships.length,
    directOffers: a.offers.length, browserOffers: b.offers.length };
}
async function runCollector(mode, directory) {
  await mkdir(directory, { recursive: true });
  const startedAt = Date.now();
  const status = await new Promise(resolve => {
    const child = spawn(process.execPath, ["scripts/build-ships-json.mjs"], { stdio: "inherit",
      env: { ...process.env, RSI_COLLECTION_TRANSPORT: mode, RSI_COMPARE_ONLY: "1", CATALOG_OUTPUT_DIR: directory },
      signal: AbortSignal.timeout(360_000), killSignal: "SIGTERM" });
    child.on("error", () => resolve("timeout_or_launch_error"));
    child.on("exit", code => resolve(code === 0 ? "success" : "failed"));
  });
  return { status, elapsedMs: Date.now() - startedAt };
}
async function main() {
  const reportPath = resolve(process.env.COLLECTOR_COMPARISON_REPORT ?? "collector-comparison.json");
  const until = Date.parse(process.env.COLLECTOR_COMPARISON_UNTIL ?? "2026-12-04T00:00:00Z");
  if (!Number.isFinite(until) || Date.now() >= until) {
    await writeFile(reportPath, JSON.stringify({ status: "experiment_expired", until: Number.isFinite(until) ? new Date(until).toISOString() : null }, null, 2));
    return;
  }
  const temporary = await mkdtemp(join(tmpdir(), "rsi-comparison-"));
  try {
    // Sequential, bounded read-only runs; no stealth, account login or challenge solving.
    const direct = await runCollector("direct", join(temporary, "direct"));
    const browser = await runCollector("browser", join(temporary, "browser"));
    const report = { generatedAt: new Date().toISOString(), direct, browser,
      status: direct.status === "success" && browser.status === "success" ? "completed" : "inconclusive" };
    if (report.status === "completed") {
      report.comparison = comparePayloads(
        JSON.parse(await readFile(join(temporary, "direct/ships.json"), "utf8")),
        JSON.parse(await readFile(join(temporary, "browser/ships.json"), "utf8")));
    }
    await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
    console.log(JSON.stringify({ event: "collector_comparison", ...report }));
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
