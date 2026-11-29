import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { preservePublishedDetails, writeFeedHealth } from "./feed-health.mjs";
import { recoverPublishedCatalog } from "./published-catalog-fallback.mjs";
const runScript = (script) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [`scripts/${script}`], { stdio: "inherit" });
  child.on("error", reject);
  child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`${script} failed (${code})`)));
});
export async function buildFeeds({ run = runScript, recover = recoverPublishedCatalog,
  preserve = preservePublishedDetails, health = writeFeedHealth, env = process.env,
  details = process.argv.includes("--details") } = {}) {
  // Slow specifications have their own workflow; store collection never waits for a scrape.
  if (details) {
    await run("build-ship-details-json.mjs");
  } else {
    try { await run("build-ships-json.mjs"); }
    catch (error) {
      if (env.CF_PAGES !== "1") throw error;
      console.warn(JSON.stringify({ event: "live_catalog_failed_trying_independent_network" }));
      await recover();
      return; // Keep the imported timestamps and checksums; do not regenerate health.
    }
    await preserve();
    await run("build-item-translations-json.mjs");
    await run("build-events-json.mjs");
  }
  await health();
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await buildFeeds();
