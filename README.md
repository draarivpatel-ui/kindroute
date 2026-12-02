# KindRoute

Offline civic-dispatch instrument and pure algorithmic engine for mutual-aid
volunteer matching and capacitated neighborhood routing. Zero npm dependencies,
zero backend, zero network requests at runtime. Every preset, request and
volunteer in the browser demo is a **synthetic neighborhood model**: no real
addresses, no community-organization pilots and no field trials are claimed.

**Live demo:** [https://aariv.xyz/kindroute/](https://aariv.xyz/kindroute/)

## Run the app

Serve this folder over HTTP so ES modules and the service worker load from a
real origin. Any subpath works, including `/kindroute/`:

```bash
python3 -m http.server 8000 --directory .
# open http://127.0.0.1:8000/
```

The app works without a build step. Once the service worker has cached the
assets, it also works with the network disconnected.

## Run the tests

```bash
npm test
```

This runs `node --test tests/*.test.mjs`: **385 tests, 385 pass, 0 fail, 0
skipped**. The engine, crypto and QR suites contribute 42 tests; the UI,
offline-hygiene, security, video-contract and print-responsive suites contribute 18 more; the
Wave 1 revamp suite (map bounds, deadline audit, trace matrices, tamper probes,
UI hierarchy and print contract) contributes 20 more; the Wave 2 regression
suite (dual-potential trace invariant, maximum zero matching, brute-force
optimality edges, segment hit-testing, AES-GCM corruption matrix and layout
hygiene) contributes 16 more; the Wave 3 suite (accessible-routing
optimality vs brute force over every simple path, the relaxation ladder,
unreachable diagnostics, dispatch unfulfilled audits, deterministic
route-proof exports, workbench barrel and package-export contracts, keyboard
contracts, invalid-input handling and release-review regressions) contributes
77 more; the ADA workbench suite (mobility-profile metrics, the five upgrade
packages, idempotence, network-wide audits and the non-worsening invariants)
contributes 66 more; the integrity suite (FIPS 180-4 SHA-256 vectors, signed
brief sign/verify/replay, CSV injection safety, bookmark codec hostile cases
and self-test integration) contributes 58 more; and the workbench-engine and
coverage sweeps (closed-segment hard semantics, bench deficit and custom
profile validation, strict-profile Dijkstra optimality against brute force on
seeded barrier-dense graphs, comparator internals, brief corner cases, codec
determinism and the markup contract) contribute 87 more.

## Browser features

- **Interactive vector map:** a canvas-rendered street grid with depot squares,
  urgency-coded resident pins, solid colored optimized routes and an optional
  dashed first-come-first-served (FCFS) baseline. Cursor-anchored wheel and
  button zoom plus drag panning and two-finger pinch read dense clusters, and
  hover or click on any pin, depot or route leg inspects stop-by-stop ETAs,
  distance, skill match and load. The
  world extent is computed from the street grid unioned with every point, so
  routes always fill the canvas.
- **Three synthetic presets:** Oakwood groceries, after-school tutoring and
  winter freeze check-in, plus a deterministic emergency-surge toggle (5 urgent
  requests, seed 4242). The surge note shows the exact savings figure the
  toggle produces for the active preset (52.23% on Oakwood, 40.98% on Winter).
  Add a request or adjust volunteer capacity and the engine re-solves in under
  15 ms in the browser.
- **Baseline comparison card:** distance saved, total km, median arrival
  response, workload Gini, unfulfilled requests, a late-arrival deadline audit
  (stops that arrive past their own deadline, optimized vs FCFS) and measured
  compute time, all computed live from the same dispatch run.
- **Algorithm steppers:** "Under the Hood" steps through the exact six-phase
  Hungarian trace (row reduction, column reduction, star zeros, cover columns,
  augmenting path, final assignment) over a cost-matrix heatmap. Every phase
  now carries its own reduced matrix and full volunteer/request labels, so the
  heatmap always shows the solver's true state. It also steps through every
  accepted 2-opt swap with the exact km shaved per reversal.
- **Accessible street routing lab:** a second routing engine plans a single
  path across an attributed street graph (length, steepness grade, shade
  coverage, curb ramps, surface class, benches, closures, crossings) under a
  chosen profile. Wheelchair requires curb ramps and grades at or under 8%;
  shade priority weights covered pavement; fastest only cares about distance.
  When strict limits leave the destination unreachable, a fixed relaxation
  ladder lifts one limit at a time and names each lifted constraint on the
  violating edges; when even the fully relaxed graph cannot connect, the card
  reports the reachable frontier, the blocked-edge counts and the nearest
  reachable node to the target. Closed sidewalk segments are hard-blocked for
  every profile and are never reopened by the ladder.
- **ADA accessibility workbench:** the "ADA workbench" tab audits one trip
  across four mobility profiles at once (wheelchair zero-step at a strict
  5% grade cap, walker low-slope with rest-bench weighting, heat-sensitive
  max-shade, and a distance-only fastest reference), reporting distance
  overhead in meters, max grade, shade coverage, curb-cut barrier count,
  benches per kilometer and a barrier-blocked verdict. A twelve-place,
  seventeen-segment synthetic neighborhood network (including a closed
  sidewalk, missing curb ramps, an 11% climb and a school corridor) drives
  the audit; every figure is planning-model output, not a real-city claim.
- **Municipal upgrade comparator:** baseline network vs five deterministic
  ADA packages (curb-ramp package, sidewalk gap repair, shade-tree corridor
  planting, raised crosswalk plus audible signal, and a combined
  safe-routes-to-school package), scored over all 66 unordered trips with
  accessible trips unlocked in percentage points, detour reduction in
  meters, barriers removed per `$100k` of disclosed planning-model unit
  rates, and an itemized intervention list per package. A self-test proves
  the non-worsening invariant: no package may break a previously compliant
  wheelchair trip, raise its cost, reduce routability or deepen the
  relaxation it needs.
- **Grade and shade profile strip:** an inline SVG along-route profile draws
  the shortest path and the accessible path side by side, flagging
  segments over the planning grade limit, sun-exposed stretches, missing
  curb cuts, stairs, closures, crossings and school corridors, with a
  legend and per-lane distance labels.
- **Signed audit briefs, bookmarks and in-page self-tests:** the workbench
  exports a SHA-256 signed audit brief (pure-JS digest verified against
  FIPS 180-4 known-answer vectors) as JSON, CSV or Markdown, with the
  honest disclosure that the digest is integrity evidence, not an
  asymmetric signature. Verify, replay and tamper controls recompute every
  recorded figure in-page, and a `#route=...` URL hash bookmarks the whole
  workbench state. The self-test panel proves Dijkstra optimality, the
  wheelchair barrier-exclusion invariant, upgrade non-worsening, CSV
  escaping, tamper detection and the codec round-trip live in the browser.
- **Deterministic route-proof export:** Proof JSON downloads a canonical
  route proof (keys sorted at every depth, a 64-bit FNV-1a fingerprint and
  self-checks that recompute totals, capacity and the deadline audit), and
  Summary CSV downloads a flat metrics-plus-stops table with RFC 4180
  escaping and spreadsheet-formula guards. Each stop row pairs the display
  ETA with the exact audited ETA, so a late flag can be recomputed straight
  from the CSV. Same dispatch, same bytes, same fingerprint shown inline
  before download.
- **Keyboard operation:** the canvas map is focusable and pans with the
  arrow keys, zooms with plus/minus and resets with 0, and the tab bar
  follows the ARIA roving-tabindex pattern (Left/Right to move, Home/End to
  jump). Invalid inputs such as an empty or out-of-range load field show a
  clear error toast instead of silently clamping.
- **Encrypted dispatch cards:** click a volunteer to seal a JSON route card
  with AES-256-GCM using a fresh 256-bit key and random 96-bit IV. The inline
  ISO QR SVG encodes a `#card=...&k=...` link. Copy Link, Printable Route Sheet
  and Preview Volunteer Card decrypt the fragment locally into a mobile
  checklist with no account or server. The one-click **Run tamper test** button
  flips the last ciphertext bit and proves GCM rejection inline next to the QR.
  Malformed or tampered fragments show a clean error and never execute markup.

## Modules

| Module | Purpose |
| --- | --- |
| `src/hungarian.js` | Exact O(n^3) Hungarian matcher with a six-phase visual step trace |
| `src/routing.js` | Clarke-Wright savings merging, 2-opt polish, FCFS baseline, deadline audit and metrics |
| `src/crypto-card.js` | AES-256-GCM encrypted shareable cards using Web Crypto only |
| `src/scenarios.js` | Three seeded synthetic neighborhood presets and a deterministic surge injector |
| `src/dispatch.js` | Cost-matrix construction, constrained matching and the end-to-end pipeline |
| `src/qr-svg.js` | Zero-dependency ISO/IEC 18004 QR encoder and crisp SVG renderer |
| `src/map-viz.js` | Offline canvas vector map with zoom, pan, keyboard pan, hover and click inspection |
| `src/accessible-routing.js` | Multi-objective Dijkstra over attributed street graphs with hard limits, a relaxation ladder and unreachable diagnostics |
| `src/route-proof.js` | Canonical route-proof object, FNV-1a fingerprint, deterministic JSON and CSV export |
| `src/sha256.js` | Pure-JS SHA-256 (FIPS 180-4), Uint8Array and hex output, no Web Crypto dependency |
| `src/ada-comparator.js` | Four ADA mobility profiles, five municipal upgrade packages and OD/network-wide comparators over a synthetic demo network |
| `src/profile-strip.js` | SVG along-route grade and shade profile strip with barrier, closure and corridor markers |
| `src/ada-brief.js` | SHA-256 signed ADA audit brief: canonical JSON, CSV and Markdown export, verification and figure replay |
| `src/routecodec.js` | `#route=` URL-hash bookmark codec with strict validation and hostile-payload rejection |
| `src/selftest.js` | In-page self-test suite covering solver optimality, hard invariants, escaping, tamper detection and hash vectors |
| `src/app.js` | Browser controller, algorithm steppers, tamper proof, encrypted-card flow and the ADA workbench wiring |
| `src/index.js` | Barrel exporting all public APIs |
| `sw.js` | Scope-limited service worker caching only relative app assets |

## Visual stepper data

`hungarian(matrix)` returns `steps[]` with these types: `row-reduction`,
`col-reduction`, `star-zeros`, `cover-cols`, `augment-path` and
`final-assignment`. Each step carries a title, detail, the structured data
needed to animate that phase, and (as of the Wave 1 revamp) its own snapshot
`matrix` plus `rowLabels`/`colLabels` matching the work orientation, so a UI
never has to fall back to raw costs mid-trace.

`optimizeRoutes(assignments)` returns:

- `savingsSteps[]`: one entry per accepted Clarke-Wright merge, with the saving
  value and the before/after stop clusters.
- `swapTrace[]`: accepted 2-opt swaps only, each with `beforeDist`, `afterDist`,
  `delta`, `edgeA`, `edgeB` and the resulting stop order. Every accepted swap is
  strictly distance-improving.
- `evaluations[]`: every candidate edge pair 2-opt considered, including
  rejected ones, so a stepper always has data even for an already-optimal route.

`compareDispatch(optimized, baseline, context)` returns, among other fields, a
`lateArrivals` audit: `{ optimized, baseline, optimizedStops, baselineStops }`
where each stop records `requestId`, `volunteerId`, `arrivalMinutes`,
`deadline` and `latenessMinutes`. The audit measures the honest failure mode of
dispatch planning: a stop can be served yet still arrive late.

## Accessible routing engine

```js
import { findAccessibleRoute, accessDemoGraph } from './src/accessible-routing.js';

const result = findAccessibleRoute(accessDemoGraph(), 'A', 'G', { profile: 'wheelchair' });
// result.status: 'optimal' | 'relaxed' | 'unreachable' | 'trivial'
// result.relaxedConstraints names each lifted limit, in ladder order
```

`findAccessibleRoute(graph, from, to, options)` validates the graph up front
(TypeErrors name the bad field), runs Dijkstra over a binary heap with
deterministic (cost, insertion-order) tie-breaking, then falls back through a
relaxation ladder (grade limit, curb ramps, stairs) when the strict graph
cannot connect. Costs decompose into distance, grade, shade, surface and curb
terms; the test suite checks solver output against a brute-force enumeration
of every simple path on seeded attributed graphs.

`optimizeRoutes(assignments)` also returns `unfulfilled[]`: one entry per
request a volunteer could not honestly serve, with ordered reasons such as
`load-exceeds-capacity`, `travel-exceeds-time-budget` and
`volunteer-missing-depot`. Feasibility is audited on the closed loop (the
volunteer returns home), so a stop cannot be listed as served while failing
its real constraints.

## ADA workbench engine

```js
import { adaDemoNetwork, compareProfiles, compareNetworks } from './src/ada-comparator.js';
import { buildAdaBrief, signAdaBrief, verifyAdaBrief } from './src/ada-brief.js';

const trip = compareProfiles(adaDemoNetwork(), 'Home', 'School');
// trip.rows: one metrics row per mobility profile
// trip.wheelchairBlocked / trip.blockedReasons / trip.verdict

const audit = compareNetworks(adaDemoNetwork());
// audit.rows: baseline + one row per upgrade package over 66 trips

const brief = signAdaBrief(buildAdaBrief(adaDemoNetwork(), 'Home', 'School'));
verifyAdaBrief(brief); // { ok, detail, shaOk, fnvOk }
```

`ada-comparator.js` declares the four mobility profiles and the five upgrade
packages as data. `compareProfiles` runs one trip under all four and reports
per-profile status, distance, detour versus the fastest reference, max grade,
shade, curb barriers, benches per kilometer and the wheelchair verdict.
`compareNetworks` scores every package over the full unordered trip set:
cost at disclosed planning-model unit rates (`$9,500` per curb-ramp pair,
`$95` per rebuilt sidewalk meter, `$650` per shade tree at 15 m spacing and
`$85,000` per raised crossing with audible signal), accessible
trips unlocked in percentage points over the 46.97% compliant baseline,
detour reduction in meters over the baseline-compliant pool, barriers removed
per `$100k`, and a deterministic verdict label. Applying an upgrade is pure:
it returns a cloned graph plus the itemized intervention list, is idempotent,
and never worsens a compliant wheelchair trip (a suite invariant).

`ada-brief.js` signs a canonicalized audit object with the pure-JS SHA-256
from `sha256.js` and a FNV-1a fingerprint. `verifyAdaBrief` re-signs the
payload and compares both digests; `replayAdaBrief` recomputes every recorded
figure (trip status, verdict, fastest meters, trip counts, per-package costs,
unlocks, detour and barriers) and reports a per-check ledger. The digest is
integrity evidence, not an asymmetric signature, and the brief says so.

`routecodec.js` encodes `{ from, to, profile, upgrades }` as a base64url JSON
`#route=` hash. Decoding validates version, member nodes against the live
network, profile and upgrade ids against the registries, and rejects
malformed, oversized or hostile payloads without side effects.

`profile-strip.js` renders a zero-dependency SVG: one lane per path, grade
bars colored by the planning limit, a shade band with sun-exposed hatching,
and curb, stair, closure, crossing and school-corridor markers, plus axis
ticks, lane distances and a legend.

`selftest.js` runs nine checks in the browser (SHA-256 known answers, Dijkstra
optimality vs brute force, wheelchair barrier exclusion, upgrade
non-worsening, CSV escaping, brief integrity, codec round-trip, comparator
consistency and canonical JSON) and reports `{ id, name, pass, detail }` rows.

`buildRouteProof(scenario, dispatch)` packages a dispatch run into a
self-verifiable object: matching summary, metrics, every route leg, one
unified unfulfilled audit covering both unmatched requests
(`unmatched-no-eligible-volunteer` when no volunteer slot could serve them,
`unmatched-capacity-exhausted` when eligible slots went to competing
assignments) and route-rejected stops
(`load-exceeds-capacity`, `travel-exceeds-time-budget`,
`volunteer-missing-depot`), and a `checks` block (recomputed distance,
capacity re-audited on unrounded loads, late-stop recount at full precision)
plus a `fingerprint`.
`routeProofJson` and `routeSummaryCsv` are the downloadable forms, and both
emit the same complete unfulfilled audit.

## Encrypted shareable cards

```js
import { encryptCard, decryptCard, parseShareFragment } from './src/crypto-card.js';

const sealed = await encryptCard({ volunteerId: 'v1', stops: [] });
const url = `${location.origin}${location.pathname}${sealed.fragment}`;
const card = await decryptCard(...Object.values(parseShareFragment(sealed.fragment)));
```

A fresh 256-bit key and a random 96-bit IV are generated per card. The URL
fragment carries both ciphertext and key, so no server database and no
plaintext PII are needed. The honest limit: the link is the secret, so share it
through a trusted channel. Tamper detection is a first-class demo: the app's
tamper test flips one bit and shows the clean `Authentication failed` rejection.

## Verified benchmark snapshot

Deterministic metrics from `runDispatch`, compared against a naive FCFS
baseline. Gini `0.00` means perfectly even workload. One grid unit represents
50 meters; speeds are 1.6 (walk), 4.8 (bike) and 12 (car) units per minute.

| Scenario | Distance saved | Gini (optimized / FCFS) | Median response min (optimized / FCFS) |
| --- | ---: | ---: | ---: |
| Oakwood Mutual Aid Groceries | 49.35% | 0.393 / 0.650 | 1.451 / 2.757 |
| Student After-School Tutoring Pod | 21.342% | 0.313 / 0.563 | 1.847 / 5.634 |
| Winter Freeze Senior Check-In | 33.196% | 0.556 / 0.756 | 1.284 / 2.354 |
| Oakwood + weather surge (seed 4242, 5 requests) | 52.228% | 0.337 / 0.417 | 1.292 / 3.279 |
| Winter Freeze + weather surge (seed 4242, 5 requests) | 40.978% | 0.444 / 0.607 | 1.328 / 3.401 |

The headline savings are **49.35%**, **21.34%** and **40.98%** on the grocery,
tutoring and winter-surge presets. These are synthetic scenario results, not
real-world pilot claims. The Oakwood optimized plan leaves 1 of 8 requests
unfulfilled while FCFS leaves 0, so the savings figure compares routed distance
for the requests each plan serves, not "more requests served."

## Determinism

All randomness comes from a seeded Mulberry32 PRNG. There are no
`Math.random()` calls and no wall-clock reads anywhere in the engine. The full
dispatch pipeline produces byte-identical results across repeated runs, which
the test suite verifies.

## Privacy and offline model

The page ships no analytics, no external fonts, no map tiles and no CDN
scripts. The service worker caches only relative assets under the app's own
scope and never contacts another origin. Dispatch cards are encrypted in the
browser, and the decryption key stays in the URL fragment; the app never sends
a request when opening or decrypting a card.

## Demo video choreography

`video/narration.txt` is a 260-word script sized for about 95 to 115 seconds.
`video/steps.json` is a cue list compatible with `make-video.mjs`: it clicks
the baseline toggle, switches presets, steps both algorithm traces, toggles the
surge, adjusts capacity, seals a card and opens the decrypted volunteer view.
Every cue targets an element verified by the UI contract test.
