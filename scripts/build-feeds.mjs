import { spawn } from "node:child_process";
import { preservePublishedDetails, writeFeedHealth } from "./feed-health.mjs";
const run = (script) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [`scripts/${script}`], { stdio: "inherit" });
  child.on("error", reject);
  child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`${script} failed (${code})`)));
});
// Slow specifications have their own workflow; store collection never waits for a scrape.
if (process.argv.includes("--details")) {
  await run("build-ship-details-json.mjs");
} else {
  await run("build-ships-json.mjs");
  await preservePublishedDetails();
  await run("build-item-translations-json.mjs");
  await run("build-events-json.mjs");
}
await writeFeedHealth();
