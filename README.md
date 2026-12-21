# StarCitizen-Info

Public Star Citizen ship and event data feeds generated from official RSI sources, StarCitizen.tools, and Bar Citizens International.

## What It Publishes

- `ships.json`
  - JSON feed your mobile app can fetch directly, including current public Warbond CCU offers from the RSI ship upgrade app
- `ship-details.json`
  - RSI Ship Matrix specifications and equipment with StarCitizen.tools Bucket metadata
- `limited-ships.json`
  - alpha feed of timed limited-ship purchase targets for Hangar Express cart automation
- `events.json`
  - validated official Star Citizen and community Bar Citizen dates for the Hangar Express Event Calendar
- `item-translations/zh-Hans.json`
  - manually curated Simplified Chinese item-name dictionary for strict on-device Hangar display translation
- `resource-manifest.json`
  - map of mirrored ship media published by the feed
- `index.html`
  - Human-friendly browser view of the same data
- `media/ships/*`
  - mirrored ship images served from GitHub Pages instead of RSI
- `media/manufacturers/*`
  - published manufacturer logo assets used by the JSON feeds

The feed is built from:

- source page:
  - `https://robertsspaceindustries.com/en/pledge/ships?sale=true&sale=false&sortField=name&sortDirection=asc`
- source GraphQL endpoint:
  - `https://robertsspaceindustries.com/graphql`
- source ship upgrade GraphQL endpoint:
  - `https://robertsspaceindustries.com/pledge-store/api/upgrade/v2/graphql`
- [RSI Ship Matrix](https://robertsspaceindustries.com/en/ship-matrix) specifications and equipment
  - `https://robertsspaceindustries.com/ship-matrix/index`
- [StarCitizen.tools](https://starcitizen.tools/) vehicle and entity records
  - `https://starcitizen.tools/api.php?action=bucket`
- curated item translation source:
  - `data/item-translations/zh-Hans.json`
- official event source:
  - `https://robertsspaceindustries.com/en/comm-link`
- Bar Citizen event source:
  - `https://www.barcitizen.org/eventlist`
- curated official event records:
  - `data/events/official-events.json`
- annual anticipated-event templates:
  - `data/events/anticipated-events.json`

Read-only RSI GraphQL requests retry HTTP 403, 408, 429, and selected server
errors, plus transient network failures, up to three times with 5, 10, and
20-second delays. A persistent failure still stops the build, leaving the
previous published catalog in place. Build logs include the HTTP status and
CF-Ray identifier when RSI provides one, without logging response bodies.

## Credits And Data Attribution

- RSI Ship Matrix supplies measurements, descriptions, crew and stock loadouts. These are website specifications with no guaranteed LIVE build.
- StarCitizen.tools supplies pledge classifications, entity IDs and supplemental vehicle information. Each matched ship links to its source page. Historical SPViewer snapshots retain their original attribution.
- RSI provides the pledge ship listing, MSRP data, current store availability, public Warbond ship upgrade offers, production status, and source ship media mirrored by `docs/ships.json`.
- Item translations are manually curated in this repository and are not machine translated during the build.
- Official event dates are manually verified against CIG Comm-Link announcements. Bar Citizen dates are imported from Bar Citizens International, validated, and quarantined when a range is suspicious.
- Anticipated annual dates are generated from the official 2025 month/day windows. They use `dateConfidence: "anticipated"`, retain the prior-year official reference, and roll to the next occurrence after the feed generation date; they must not be presented as confirmed CIG dates.

`docs/events.json` publishes the calendar contract:

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-07-26T12:00:00.000Z",
  "count": 2,
  "sources": [
    {
      "id": "barCitizen",
      "status": "fresh",
      "usedPreviousData": false,
      "quarantinedCount": 1
    }
  ],
  "events": [
    {
      "id": "barcitizen:pax-west-2026-bar-citizen",
      "title": "PAX West 2026 Bar Citizen",
      "category": "barCitizen",
      "eventType": "inPerson",
      "organizer": "Bar Citizens International",
      "verification": "communityPublished",
      "dateConfidence": "confirmed",
      "status": "scheduled",
      "schedule": {
        "kind": "timed",
        "startsAt": "2026-09-05T01:00:00.000Z",
        "endsAt": "2026-09-05T04:00:00.000Z",
        "originalTimeZone": "PDT"
      },
      "location": {
        "isOnline": false,
        "city": "Seattle",
        "countryCode": "US",
        "formattedAddress": "1158 Broadway, Seattle, WA 98122, USA"
      },
      "links": [
        {
          "role": "source",
          "label": "Event details and RSVP",
          "url": "https://www.barcitizen.org/event-details/pax-west-2026-bar-citizen"
        }
      ]
    }
  ],
  "quarantine": [
    {
      "sourceURL": "https://www.barcitizen.org/event-details/example",
      "reasons": ["Bar Citizen event duration exceeds seven days"]
    }
  ]
}
```

## JSON Shape

`docs/ships.json` looks like this:

```json
{
  "generatedAt": "2026-04-18T21:00:00.000Z",
  "count": 250,
  "storeUpgradeOfferCount": 4,
  "summary": {
    "purchasableCount": 120,
    "unavailableCount": 130
  },
  "manufacturers": [
    {
      "slug": "origin-jumpworks",
      "name": "Origin Jumpworks",
      "logos": {
        "default": {
          "path": "media/manufacturers/origin-jumpworks/black.png",
          "primaryUrl": "https://starcitizen-info.pages.dev/media/manufacturers/origin-jumpworks/black.png",
          "fallbackUrl": "https://therealwisewolfholo.github.io/StarCitizen-Info/media/manufacturers/origin-jumpworks/black.png"
        }
      }
    }
  ],
  "storeUpgradeOffers": [
    {
      "id": "rsi-upgrade-sku-9001",
      "type": "warbond",
      "skuId": 9001,
      "title": "Warbond Edition",
      "targetShipId": "56",
      "targetShipName": "Cutlass Black",
      "targetShipMsrpCentsUsd": 11000,
      "targetShipMsrpUsd": 110,
      "priceCentsUsd": 9500,
      "priceUsd": 95,
      "savingsCentsUsd": 1500,
      "savingsUsd": 15,
      "available": true,
      "unlimitedStock": true,
      "availableStock": 0
    }
  ],
  "ships": [
    {
      "id": "159",
      "name": "100i",
      "manufacturer": "Origin Jumpworks",
      "manufacturerSlug": "origin-jumpworks",
      "msrpCentsUsd": 5000,
      "msrpUsd": 50,
      "purchasable": true,
      "storeAvailable": true,
      "storeAvailability": "Available",
      "productionStatus": "flight-ready",
      "thumbnailUrl": "https://therealwisewolfholo.github.io/StarCitizen-Info/media/ships/....webp",
      "sourceThumbnailUrl": "https://robertsspaceindustries.com/i/..."
    }
  ]
}
```

### Ship details

`docs/ship-details.json` keeps the Hangar Express overview, technical tiles, equipment sections, flat entries, summaries and manufacturer assets.

- Membership and spelling follow `ships.json`. Real listings match on RSI ID, normalized model name and manufacturer. Only explicit hidden display aliases mirror the same record. Separate editions have no borrowed stock equipment or RSI ID.
- `storeAvailable` and `storeAvailability` reflect the catalog sale flag at `storeAvailabilitySource.generatedAt`. `pledgeAvailability` describes the normal wiki sale category. Neither field predicts the other. `productionStatus` preserves RSI state and `inGameStatus` displays that state when available.
- RSI takes precedence for size, crew, career, role and status. The Matrix is checked first, then the matching RSI listing for missing fields. Verified Bucket data fills remaining gaps. Separate editions never inherit their base listing’s specifications. The `bucket` object retains the source classifications alongside the selected values, including discrepancies. Unverified matches stay absent.
- `technicalSpecs` carries measurements and units. Zero cargo is valid. Unknown dimensions are omitted. `technicalSections` flags provisional Matrix data for unreleased listings. The website supplies no patch number.
- `specificationSections`, `componentEntries` and `weaponsUtilityEntries` preserve separate equipment cards. A nested gun has `level: 1`. Counts include mounts and per-mount quantity. A summary counts both hardware and its installed items, so its total is not a gun count. Generic hardpoints are marked as unspecified. Unknown equipment is omitted.
- `detailSource.lastSuccessfulUpdateAt` records Matrix collection time. `matrixModifiedAt` preserves the upstream timestamp as supplied. `bucketSource` reports `live`, `cached` or `unavailable` and the last successful wiki timestamp, when known.
- Both feeds now publish a top-level `manufacturers` directory. Each entry includes a stable `slug`, any known aliases, and `logos` with:
  - relative `path`
  - `primaryUrl` for `https://starcitizen-info.pages.dev`
  - `fallbackUrl` for GitHub Pages
  - optional `onLightBackground`, `onDarkBackground`, and per-variant addresses when multiple logo treatments are available
- Ship entries include `manufacturerSlug` so clients can join a ship to the top-level manufacturer logo directory without reparsing the display name.
- `storeUpgradeOffers` contains target-level Warbond upgrade offers from the RSI ship upgrade app. The generator first finds Warbond candidates in the upgrade initializer, then verifies each candidate still appears in the live `ship(id, from).skus` detail response before publishing it. Clients can combine each offer with any lower-MSRP source ship where `source.msrpUsd < priceUsd`; the CCU purchase price is `priceUsd - source.msrpUsd`, the direct value is `targetShipMsrpUsd - source.msrpUsd`, and the savings are `savingsUsd`.
  A failed offer request stops the build so it cannot replace the last published
  catalog with a fresh timestamp and an empty WBCCU list. A legitimate response
  with no active offers can still publish an empty list. The build also rejects
  ship lists below 200 entries.

## Local Usage

Run the generator locally:

```bash
npm run build
```

Run `npm run build:details` independently with a validated catalog, events and translations in `docs/`. This updates local ship details and health. `npm run test:recovery` exercises both collectors with offline fixtures. The historical `build-ship-details-json.mjs` SPViewer scraper is outside the active build path.

The two builds together maintain the following files.

- `docs/ships.json`
- `docs/ship-details.json`
- `docs/item-translations/zh-Hans.json`
- `docs/resource-manifest.json`
- `docs/media/ships/*`
- `docs/media/manufacturers/*`

## GitHub Pages

The catalog, details and translation feeds have separate GitHub Pages workflows.

`Publish ship feed` (`.github/workflows/publish-ships.yml`) is the full refresh workflow. It:

- builds the JSON feed on non-translation pushes to `main`
- lets you run it manually with `workflow_dispatch`
- refreshes the feed every 12 hours at `00:00 UTC` and `12:00 UTC`
- preserves the latest valid detail snapshot while refreshing the RSI ship list and store availability

`Publish item translations` (`.github/workflows/publish-item-translations.yml`) is the translation-only workflow. It:

- runs on pushes that touch item translation source, generated item translation JSON, translation build scripts, or related workflow files
- hydrates `docs/` from the currently published Pages feeds before generating the translation feed
- runs only `node scripts/build-item-translations-json.mjs`
- deploys the updated `docs/item-translations/zh-Hans.json` without calling RSI, StarCitizen.tools, SPViewer, Playwright, or the full `npm run build`

This keeps manual translation edits fast and avoids triggering a full ship refresh just to publish
`zh-Hans.json`. Mixed commits that include non-translation feed changes are intentionally left to the
full workflow.

The translation-only path does not break the scheduled refresh. GitHub Actions `paths` and
`paths-ignore` filters apply to `push` events only; the existing `schedule` entries still run the full
refresh every day at `00:00 UTC` and `12:00 UTC`, and `workflow_dispatch` still runs the full refresh
when selected manually.
Translation-only deploys share the same Pages concurrency group and queue behind an active full refresh.

As of May 16, 2026 in `America/New_York`, those scheduled runs are:

- `8:00 PM EDT` and `8:00 AM EDT`
- `7:00 PM EST` and `7:00 AM EST` after the fall time change

After the first push:

1. Open the repo on GitHub.
2. Go to `Settings -> Pages`.
3. Make sure the source is `GitHub Actions`.
4. Run the `Publish ship feed` workflow once if GitHub does not do it automatically.

Your public URLs should then be:

- `https://therealwisewolfholo.github.io/StarCitizen-Info/`
- `https://therealwisewolfholo.github.io/StarCitizen-Info/ships.json`
- `https://therealwisewolfholo.github.io/StarCitizen-Info/item-translations/zh-Hans.json`

### Publishing Item Translations Only

To update Simplified Chinese item translations without a full refresh:

1. Edit `data/item-translations/zh-Hans.json`.
2. Run `node scripts/build-item-translations-json.mjs` locally if you want to validate before pushing.
3. Commit and push the source file and generated `docs/item-translations/zh-Hans.json`.
4. Let the `Publish item translations` workflow deploy the existing published feed plus the updated translation JSON.

The workflow first downloads the current published top-level JSON files and any referenced media assets
into `docs/`. That safeguard matters because the daily full refresh serves generated artifacts directly
from GitHub Pages and does not commit those generated files back into the repository. Hydrating first
prevents a translation-only deploy from replacing a newer published ship feed with older repository
copies.

For Cloudflare Pages mirrors, keep the same `docs` output directory and use the same no-refresh
translation publish strategy. This repository does not contain a checked-in Cloudflare Pages project
configuration, so dashboard build settings still control what `starcitizen-info.pages.dev` does on a
Git push. If the Cloudflare Pages project is configured to run `npm run build` on every push, it will
still perform the full refresh; configure that project to use the committed `docs` output for
translation-only deploys, or deploy `docs` directly with Wrangler, when you only want to publish
`zh-Hans.json`.

## App Consumption

Swift example:

```swift
struct ShipFeed: Decodable {
    let generatedAt: String
    let count: Int
    let ships: [Ship]
}

struct Ship: Decodable, Identifiable {
    let id: String
    let name: String?
    let manufacturer: String?
    let msrpUsd: Double?
    let purchasable: Bool
}

let url = URL(string: "https://therealwisewolfholo.github.io/StarCitizen-Info/ships.json")!
let (data, _) = try await URLSession.shared.data(from: url)
let feed = try JSONDecoder().decode(ShipFeed.self, from: data)
```

## Notes

- RSI exposes MSRP in cents, so this feed publishes both `msrpCentsUsd` and `msrpUsd`.
- RSI store availability comes directly from RSI's pledge ship listing. `purchasable` is the raw RSI flag, while `storeAvailable` and `storeAvailability` are app-friendly derived fields.
- Some alternate RSI/wiki naming variants are retained as records for matching, but marked with `displayDuplicateOf` and `hiddenInCatalog` so catalog UIs can hide duplicate display rows without losing alias coverage.
- The detailed ship spec feed is separate from the lightweight MSRP feed so apps can choose between smaller list payloads and richer per-ship specification data.
- When RSI marks a ship as unavailable and does not publish a live MSRP, the feed publishes `msrpLabel: "Not For Sale"` so apps can distinguish that from truly incomplete pricing data.
- Ship thumbnails are mirrored into GitHub Pages on every build. The feed preserves the original RSI URL in `sourceThumbnailUrl` and `sourceThumbnailUrls` so clients can rewrite matching live RSI assets to the mirrored copy without changing fallback behavior.
- Manufacturer logos are published as static PNG assets under `docs/media/manufacturers/*`. When a manufacturer logo is available from the supplied fan kit, the feeds expose both relative paths and absolute URLs for the primary and fallback hosts.
- The workflow does not commit generated JSON back into the repo on each daily run.
  - GitHub Pages serves the freshly generated artifact from the workflow instead.
- Hangar item translations are manually curated source data copied into `docs/item-translations/*` by the build, so apps can fetch the dictionary without bundling it. Blank draft rows remain in `data/item-translations/*` until a translation is filled in.
- If you ever want Cloudflare Pages instead, you can keep the same `docs` output and point Cloudflare at this repo.


## Collection reliability and independent specifications

The default `npm run build` collects live RSI catalog/prices/upgrade offers, preserves
its newest valid published specification snapshot, then builds translations/events
and `feed-health.json`. It no longer waits for SPViewer specifications. Existing
ship-count, Constellation and live SKU verification gates remain mandatory. Failed
live collection does not publish a fresh empty catalog. Preserved source timestamps
are never advanced merely because another feed publishes.

`npm run build:details` runs the slower specification job independently. The
`Publish ship details` workflow runs daily and can be dispatched manually. It
hydrates the newest validated published catalog and its referenced assets before
refreshing details. The collector makes one Matrix request and two Bucket queries.
An incomplete Matrix, a mismatched listing or an oversized payload aborts the details
write. A Bucket outage can reuse a dated wiki slice for matching records. With no
usable wiki snapshot, the Matrix can still refresh, leaving unknown wiki fields absent.
The collector rejects a full 500-row Bucket page to avoid silently accepting truncation.
The output must fit the app's 8 MiB and 500,000-token limits.

RSI error logs contain status, a bounded operation label, elapsed time, attempt,
coarse content type, validated Ray ID when present and failure classification.
They exclude bodies, URLs, cookies and arbitrary headers. Explicit Cloudflare
challenges stop; other transient failures use at most three delayed retries
(15/45/120 seconds plus jitter), a 25-second attempt timeout, a five-minute request
budget and applicable Retry-After guidance. A 403 without a challenge header remains
unclassified. No challenge-solving or fingerprint spoofing is added.

`npm run compare:collectors` compares the direct collector with ordinary isolated
Playwright Chromium. Both use the same normalization and SKU checks. Temporary
outputs are separate from `docs/`, images are not mirrored for the comparison,
and only status/count/hash/equality results are retained. A mismatch can also
reflect offers changing between the sequential runs. It never chooses production
results. The existing full scheduled/manual workflow retains comparison reports
for 14 days during an experiment ending **2026-12-04 00:00 UTC**; after that date
the comparison makes no upstream requests. `COLLECTOR_COMPARISON_UNTIL` can set a
new explicit experiment end for a later manual comparison.

All publishing workflows pin Ubuntu 24.04 so the browser environment does not
silently follow a newer unsupported Ubuntu release. Test with:

```sh
npm run test:ships
npm run test:events
npm run test:recovery
npm run test:browser-offline
```

`feed-health.json` contains per-feed source timestamps and SHA-256 checksums. A
fresh store catalog and old specifications are reported separately. Shared GitHub
Pages publishing queues rather than cancelling an in-progress publication.

When live RSI collection fails in a Cloudflare Pages build, the build tries the
independent GitHub Pages publication. GitHub continues collecting live data and
never falls back to its own output. Recovery requires a catalog collected within
18 hours, at least 200 ships, an offers array, matching timestamps and SHA-256
checksums for all four feeds. It rejects a catalog older than the available current
publication. Referenced media must download successfully; bounded reads, a total
download budget, a three-minute deadline and path checks apply before replacing
the build output. An unavailable, stale or invalid backup fails the build.

Recovered publications report `collectionSource: "github-pages"` and the original
`sourcePublishedBuildAt` in `feed-health.json`. Every feed retains its original
collection timestamp and checksum, including old specifications. A new publication
time indicates copying a verified snapshot, not another successful RSI request.
This changes the collection network through the existing independent runner; it
does not select a Cloudflare egress IP or attempt to solve upstream challenges.
