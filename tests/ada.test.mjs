/**
 * ADA workbench coverage: the four mobility profiles, the synthetic
 * neighborhood network, the five municipal upgrade packages with their
 * disclosed planning-model cost rates, the network-wide comparator, the
 * outcome-based non-worsening invariant, per-route accessibility metrics
 * and the grade/shade profile strip. Run with: node --test tests/*.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  normalizeGraph, findAccessibleRoute, edgeCost, edgeBlockedReasons,
} from '../src/accessible-routing.js';
import {
  ADA_MOBILITY_PROFILES, ADA_PROFILE_ORDER, ADA_UPGRADES, ADA_COST_MODEL,
  ADA_GRADE_LIMIT_PCT, SHADE_TARGET_PCT, METERS_PER_UNIT,
  listAdaProfiles, listAdaUpgrades, getAdaUpgrade, applyUpgrade,
  adaDemoNetwork, defaultTrips, compareProfiles, compareNetworks,
  routeAccessMetrics, rawBlockedReasons,
} from '../src/ada-comparator.js';
import { profileStripSvg } from '../src/profile-strip.js';
import { mulberry32 } from '../src/scenarios.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const HTML = read('index.html');
const CSS = read('styles.css');
const APP = read('src/app.js');

const WC = ADA_MOBILITY_PROFILES['ada-wheelchair'];
const compliant = (r) => r.status === 'optimal' || r.status === 'trivial';
const hasPath = (r) => compliant(r) || r.status === 'relaxed';

/** Seeded attributed street graph with the full accessibility attribute set. */
function seededGraph(seed, nodeCount = 7, edgeProb = 0.5) {
  const rng = mulberry32(seed);
  const nodes = Array.from({ length: nodeCount }, (_, i) => ({
    id: `n${i}`, x: Math.round(rng() * 2000) / 100, y: Math.round(rng() * 2000) / 100,
  }));
  const edges = [];
  for (let i = 0; i < nodeCount; i += 1) {
    for (let j = i + 1; j < nodeCount; j += 1) {
      if (rng() >= edgeProb) continue;
      edges.push({
        a: `n${i}`,
        b: `n${j}`,
        gradePct: Math.floor(rng() * 16),
        shadePct: Math.floor(rng() * 100),
        curbRamps: rng() > 0.22,
        surface: rng() < 0.07 ? 'stairs' : (rng() < 0.22 ? 'gravel' : 'paved'),
        benches: rng() < 0.3 ? Math.floor(rng() * 4) : 0,
        closed: rng() < 0.08,
        crossing: rng() < 0.15,
        schoolCorridor: rng() < 0.2,
      });
    }
  }
  return { nodes, edges };
}

/** Tiny graph where a closed segment isolates the target for diagnostics tests. */
function closedCutGraph() {
  return {
    nodes: [
      { id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 },
      { id: 'C', x: 8, y: 0 }, { id: 'D', x: 12, y: 0 },
    ],
    edges: [
      { a: 'A', b: 'B', gradePct: 2, name: 'Open 1' },
      { a: 'B', b: 'C', gradePct: 2, name: 'Open 2' },
      { a: 'C', b: 'D', gradePct: 1, closed: true, name: 'Closed gap' },
    ],
  };
}

// ---------------------------------------------------------------------------
// Mobility profiles
// ---------------------------------------------------------------------------

test('ADA profile order is the documented four and the registry is frozen', () => {
  assert.deepEqual(listAdaProfiles(), ['ada-wheelchair', 'ada-walker', 'ada-heat', 'ada-fastest']);
  assert.deepEqual([...ADA_PROFILE_ORDER], listAdaProfiles());
  assert.ok(Object.isFrozen(ADA_MOBILITY_PROFILES));
});

test('every ADA profile is a frozen custom profile with hard limits, weights and copy', () => {
  for (const id of ADA_PROFILE_ORDER) {
    const p = ADA_MOBILITY_PROFILES[id];
    assert.ok(Object.isFrozen(p), `${id} not frozen`);
    assert.equal(p.id, id);
    assert.equal(typeof p.label, 'string');
    assert.ok(p.label.length > 3);
    assert.equal(typeof p.blurb, 'string');
    assert.ok(Object.isFrozen(p.hard));
    assert.ok(Object.isFrozen(p.weights));
    assert.ok(p.hard.maxGradePct > 0);
    assert.equal(typeof p.hard.requireCurbRamps, 'boolean');
    assert.equal(typeof p.hard.allowStairs, 'boolean');
    for (const [k, v] of Object.entries(p.weights)) {
      assert.ok(['distance', 'grade', 'shade', 'surface', 'curb', 'bench'].includes(k), `bad weight ${k}`);
      assert.ok(Number.isFinite(v) && v >= 0);
    }
  }
});

test('wheelchair profile carries the strict 5 percent planning limit and hard exclusions', () => {
  assert.equal(WC.hard.maxGradePct, 5);
  assert.equal(ADA_GRADE_LIMIT_PCT, 5);
  assert.equal(WC.hard.requireCurbRamps, true);
  assert.equal(WC.hard.allowStairs, false);
  assert.match(WC.blurb, /5%/);
});

test('walker uses a 7 percent limit and weights rest benches', () => {
  const w = ADA_MOBILITY_PROFILES['ada-walker'];
  assert.equal(w.hard.maxGradePct, 7);
  assert.equal(w.hard.requireCurbRamps, true);
  assert.ok(w.weights.bench > 0, 'walker must care about benches');
});

test('heat and fastest profiles impose no accessibility hard limits', () => {
  for (const id of ['ada-heat', 'ada-fastest']) {
    const p = ADA_MOBILITY_PROFILES[id];
    assert.equal(p.hard.maxGradePct, Infinity);
    assert.equal(p.hard.requireCurbRamps, false);
    assert.equal(p.hard.allowStairs, true);
  }
  assert.ok(ADA_MOBILITY_PROFILES['ada-heat'].weights.shade >= 3);
  assert.deepEqual(ADA_MOBILITY_PROFILES['ada-fastest'].weights, { distance: 1 });
});

test('custom profile objects route through the engine unchanged', () => {
  const graph = adaDemoNetwork();
  const result = findAccessibleRoute(graph, 'Home', 'School', { profile: WC });
  assert.equal(result.profile, 'ada-wheelchair');
  assert.throws(() => findAccessibleRoute(graph, 'Home', 'School', { profile: { id: 'bad' } }), TypeError);
});

// ---------------------------------------------------------------------------
// Demo network
// ---------------------------------------------------------------------------

test('demo network has twelve named places and seventeen named segments', () => {
  const net = adaDemoNetwork();
  assert.equal(net.nodes.length, 12);
  assert.equal(net.edges.length, 17);
  for (const edge of net.edges) assert.equal(typeof edge.name, 'string');
  assert.deepEqual(net.nodes.map((n) => n.id), [
    'Home', 'Plaza', 'Clinic', 'Hilltop', 'Library', 'Market',
    'Garden', 'Summit', 'Shelter', 'Park', 'School', 'Transit',
  ]);
});

test('demo network is a fresh deterministic copy every call', () => {
  assert.deepEqual(adaDemoNetwork(), adaDemoNetwork());
  const a = adaDemoNetwork();
  a.edges[0].gradePct = 99;
  assert.notEqual(adaDemoNetwork().edges[0].gradePct, 99);
});

test('demo network carries the barrier mix the workbench advertises', () => {
  const edges = adaDemoNetwork().edges;
  assert.ok(edges.filter((e) => e.closed === true).length >= 1, 'needs a closed gap');
  assert.ok(edges.filter((e) => e.curbRamps === false).length >= 2, 'needs two missing curb cuts');
  assert.ok(edges.filter((e) => e.crossing === true).length >= 1, 'needs a marked crossing');
  assert.ok(edges.filter((e) => e.schoolCorridor === true).length >= 5, 'needs a school corridor');
  assert.ok(edges.filter((e) => (e.benches ?? 0) > 0).length >= 3, 'needs benches');
  assert.ok(edges.filter((e) => e.gradePct > 5).length >= 3, 'needs segments above the planning limit');
  for (const e of edges) {
    assert.ok(e.gradePct >= 0 && e.gradePct <= 20);
    assert.ok(e.shadePct >= 0 && e.shadePct <= 100);
  }
});

test('demo network normalizes cleanly and edge indexes round-trip', () => {
  const g = normalizeGraph(adaDemoNetwork());
  assert.equal(g.edges.length, 17);
  assert.equal(g.edges.filter((e) => e.closed).length, 1);
  assert.equal(g.edges.find((e) => e.name === 'Willow Gap').closed, true);
});

// ---------------------------------------------------------------------------
// Trip generation
// ---------------------------------------------------------------------------

test('defaultTrips covers every unordered pair of the twelve places', () => {
  const trips = defaultTrips(adaDemoNetwork());
  assert.equal(trips.length, 66);
  const keys = new Set(trips.map(([a, b]) => `${a}>${b}`));
  assert.equal(keys.size, 66);
  assert.ok(keys.has('Home>School'));
  assert.ok(keys.has('Summit>Transit'));
});

test('defaultTrips caps the audit at sixteen nodes', () => {
  const big = { nodes: Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, x: i, y: 0 })), edges: [] };
  const trips = defaultTrips(big);
  assert.equal(trips.length, 120);
});

// ---------------------------------------------------------------------------
// compareProfiles: one OD pair across the four profiles
// ---------------------------------------------------------------------------

test('compareProfiles returns all four rows in profile order with full metrics', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Home', 'School');
  assert.deepEqual(c.rows.map((r) => r.profileId), [...ADA_PROFILE_ORDER]);
  for (const row of c.rows) {
    assert.ok(['optimal', 'relaxed', 'unreachable', 'trivial'].includes(row.status));
    assert.ok(row.distanceM === null || row.distanceM >= 0);
    assert.ok(row.maxGradePct === null || row.maxGradePct >= 0);
    assert.ok(row.shadePct === null || (row.shadePct >= 0 && row.shadePct <= 100));
    assert.ok(row.curbBarriers >= 0 && row.stairsCount >= 0);
    assert.ok(Array.isArray(row.path) && Array.isArray(row.relaxedConstraints));
    assert.ok(typeof row.edgeCount === 'number');
  }
});

test('the fastest profile is its own zero-overhead reference', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Home', 'School');
  const fastest = c.rows.find((r) => r.profileId === 'ada-fastest');
  assert.equal(fastest.detourM, 0);
  for (const row of c.rows) {
    if (row.distanceM !== null) assert.ok(row.distanceM >= fastest.distanceM - 0.05);
    if (row.detourM !== null) assert.equal(Math.abs(row.detourM - (row.distanceM - fastest.distanceM)) < 0.15, true);
  }
});

test('the wheelchair row is barrier-flagged where the 5 percent limit fails', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Home', 'School');
  const wc = c.wheelchair;
  assert.equal(wc.status, 'relaxed');
  assert.equal(c.wheelchairBlocked, true);
  assert.ok(wc.maxGradePct > 5, 'the relaxed path climbs above the planning limit');
  assert.ok(wc.violatingEdges >= 1);
  assert.ok(c.blockedReasons.includes('grade-exceeds-limit'));
  assert.match(c.verdict, /best available path still violates/);
});

test('the walker clears the same trip the wheelchair cannot', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Home', 'School');
  const walker = c.rows.find((r) => r.profileId === 'ada-walker');
  assert.equal(walker.status, 'optimal');
  assert.equal(walker.compliant, true);
});

test('identical origin and destination reports the trivial verdict', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Home', 'Home');
  assert.equal(c.verdict, 'Same origin and destination.');
  assert.equal(c.wheelchairBlocked, false);
  assert.equal(c.fastestM, 0);
});

test('a fully compliant trip reports the compliant verdict', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Home', 'Library');
  assert.equal(c.wheelchair.status, 'optimal');
  assert.equal(c.wheelchairBlocked, false);
  assert.match(c.verdict, /fully compliant wheelchair route exists/);
});

test('a closed-cut network reports the barrier-blocked verdict', () => {
  const c = compareProfiles(closedCutGraph(), 'A', 'D');
  assert.equal(c.wheelchair.status, 'unreachable');
  assert.equal(c.wheelchairBlocked, true);
  assert.equal(c.wheelchairUnreachable, true);
  assert.ok(c.blockedReasons.includes('segment-closed'));
  assert.match(c.verdict, /Barrier-blocked/);
});

test('compareProfiles honors a profile subset and rejects unknown nodes', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Home', 'School', { profileIds: ['ada-heat', 'ada-fastest'] });
  assert.equal(c.rows.length, 2);
  assert.throws(() => compareProfiles(adaDemoNetwork(), 'Home', 'Mars'), TypeError);
  assert.throws(() => compareProfiles(adaDemoNetwork(), 'Mars', 'Home'), TypeError);
  assert.throws(() => compareProfiles(adaDemoNetwork(), 'Home', 'School', { profileIds: ['bogus'] }), TypeError);
});

// ---------------------------------------------------------------------------
// Upgrade packages and the cost model
// ---------------------------------------------------------------------------

test('cost model carries disclosed planning rates and the honesty note', () => {
  assert.equal(ADA_COST_MODEL.curbRampEdgeUsd, 9500);
  assert.equal(ADA_COST_MODEL.sidewalkRebuildPerMeterUsd, 95);
  assert.equal(ADA_COST_MODEL.shadeTreeUsd, 650);
  assert.equal(ADA_COST_MODEL.shadeTreeSpacingM, 15);
  assert.equal(ADA_COST_MODEL.raisedCrosswalkApsUsd, 85000);
  assert.match(ADA_COST_MODEL.note, /planning-model/i);
  assert.match(ADA_COST_MODEL.note, /not real-city budget/i);
});

test('five deterministic upgrade packages are listed in stable order', () => {
  assert.deepEqual(listAdaUpgrades(), ['curb-ramps', 'sidewalk-gap', 'shade-corridor', 'raised-crosswalk', 'safe-routes']);
  assert.equal(ADA_UPGRADES.length, 5);
  for (const u of ADA_UPGRADES) {
    assert.ok(Object.isFrozen(u));
    assert.equal(typeof u.apply, 'function');
    assert.ok(u.label.length > 3 && u.blurb.length > 10);
  }
});

test('getAdaUpgrade resolves by id and rejects unknown ids', () => {
  assert.equal(getAdaUpgrade('curb-ramps').id, 'curb-ramps');
  assert.throws(() => getAdaUpgrade('gold-plated'), TypeError);
  assert.throws(() => applyUpgrade(adaDemoNetwork(), 'gold-plated'), TypeError);
});

test('curb-ramps fixes exactly the two missing curb cuts for $19,000', () => {
  const { graph, interventions, costUsd } = applyUpgrade(adaDemoNetwork(), 'curb-ramps');
  assert.equal(costUsd, 19000);
  assert.equal(interventions.length, 2);
  assert.ok(interventions.every((i) => i.kind === 'curb-ramp' && i.unitUsd === 9500 && i.costUsd === 9500));
  assert.ok(graph.edges.every((e) => e.curbRamps !== false));
});

test('sidewalk-gap reopens the Willow Gap closure at $95 per rebuilt meter', () => {
  const { graph, interventions, costUsd } = applyUpgrade(adaDemoNetwork(), 'sidewalk-gap');
  const gap = graph.edges.find((e) => e.name === 'Willow Gap');
  assert.equal(gap.closed, false);
  assert.equal(interventions.length, 1);
  assert.equal(interventions[0].kind, 'sidewalk-rebuild');
  // Garden to School is 4 grid units, 200 m at the 50 m convention.
  assert.equal(costUsd, 200 * ADA_COST_MODEL.sidewalkRebuildPerMeterUsd);
});

test('shade-corridor lifts every open segment to the planting target', () => {
  const { graph, interventions, costUsd } = applyUpgrade(adaDemoNetwork(), 'shade-corridor');
  assert.ok(graph.edges.every((e) => e.closed === true || (e.shadePct ?? 0) >= SHADE_TARGET_PCT));
  assert.ok(interventions.every((i) => i.kind === 'shade-trees' && i.unitUsd === ADA_COST_MODEL.shadeTreeUsd));
  assert.ok(costUsd > 0);
  assert.equal(interventions.reduce((s, i) => s + i.costUsd, 0), costUsd);
  const gap = interventions.find((i) => i.edge === 'Willow Gap');
  assert.equal(gap, undefined, 'a closed gap is not planted');
});

test('raised-crosswalk rebuilds the school crossing with audible signal and curb cuts', () => {
  const { graph, interventions, costUsd } = applyUpgrade(adaDemoNetwork(), 'raised-crosswalk');
  assert.equal(costUsd, ADA_COST_MODEL.raisedCrosswalkApsUsd);
  assert.equal(interventions.length, 1);
  assert.equal(interventions[0].kind, 'raised-crosswalk-aps');
  const crossing = graph.edges.find((e) => e.name === 'School Crossing');
  assert.equal(crossing.curbRamps, true);
  assert.equal(crossing.audibleSignal, true);
});

test('safe-routes intervenes only inside flagged school-corridor segments', () => {
  const { graph, interventions } = applyUpgrade(adaDemoNetwork(), 'safe-routes');
  const corridorNames = new Set(graph.edges.filter((e) => e.schoolCorridor).map((e) => e.name));
  assert.ok(interventions.length >= 3);
  for (const item of interventions) assert.ok(corridorNames.has(item.edge), `${item.edge} is outside the school corridor`);
  const gap = graph.edges.find((e) => e.name === 'Willow Gap');
  assert.equal(gap.closed, false, 'the school-corridor gap is rebuilt');
  const cedar = graph.edges.find((e) => e.name === 'Cedar St');
  assert.equal(cedar.curbRamps, false, 'non-corridor barriers stay untouched');
});

test('applyUpgrade never mutates the input network', () => {
  const before = adaDemoNetwork();
  const snapshot = JSON.parse(JSON.stringify(before));
  for (const id of listAdaUpgrades()) applyUpgrade(before, id);
  assert.deepEqual(before, snapshot);
});

test('every upgrade is idempotent: applying twice adds zero new interventions', () => {
  for (const id of listAdaUpgrades()) {
    const once = applyUpgrade(adaDemoNetwork(), id);
    const twice = applyUpgrade(once.graph, id);
    assert.equal(twice.interventions.length, 0, `${id} is not idempotent`);
  }
});

test('a custom cost model reprices interventions deterministically', () => {
  const cheap = { ...ADA_COST_MODEL, curbRampEdgeUsd: 1 };
  const { costUsd } = applyUpgrade(adaDemoNetwork(), 'curb-ramps', cheap);
  assert.equal(costUsd, 2);
});

// ---------------------------------------------------------------------------
// routeAccessMetrics
// ---------------------------------------------------------------------------

test('routeAccessMetrics marks optimal and trivial results compliant', () => {
  const optimal = findAccessibleRoute(adaDemoNetwork(), 'Home', 'Library', { profile: WC });
  const m1 = routeAccessMetrics(optimal);
  assert.equal(m1.compliant, true);
  assert.equal(m1.blocked, false);
  const trivial = findAccessibleRoute(adaDemoNetwork(), 'Home', 'Home', { profile: WC });
  const m2 = routeAccessMetrics(trivial);
  assert.equal(m2.compliant, true);
  assert.equal(m2.distanceM, 0);
});

test('routeAccessMetrics flags relaxed and unreachable results honestly', () => {
  const relaxed = findAccessibleRoute(adaDemoNetwork(), 'Home', 'School', { profile: WC });
  const m1 = routeAccessMetrics(relaxed);
  assert.equal(m1.hasPath, true);
  assert.equal(m1.compliant, false);
  assert.equal(m1.blocked, false);
  const unreachable = findAccessibleRoute(closedCutGraph(), 'A', 'D', { profile: WC });
  const m2 = routeAccessMetrics(unreachable);
  assert.equal(m2.hasPath, false);
  assert.equal(m2.blocked, true);
  assert.equal(m2.distanceM, null);
  assert.equal(m2.maxGradePct, null);
});

test('routeAccessMetrics converts grid units to meters and weight-averages shade', () => {
  const result = findAccessibleRoute(adaDemoNetwork(), 'Home', 'Library', { profile: WC });
  const m = routeAccessMetrics(result);
  assert.equal(m.distanceM, Math.round(result.totalLength * METERS_PER_UNIT * 10) / 10);
  const expectedShade = result.edges.reduce((s, e) => s + e.shadePct * e.length, 0) / result.totalLength;
  assert.ok(Math.abs(m.shadePct - expectedShade) < 0.15);
});

test('routeAccessMetrics counts barriers, benches and violating edges', () => {
  const result = findAccessibleRoute(adaDemoNetwork(), 'Home', 'School', { profile: WC });
  const m = routeAccessMetrics(result);
  assert.equal(m.curbBarriers, result.edges.filter((e) => e.curbRamps === false).length);
  assert.equal(m.closedCount, result.edges.filter((e) => e.closed === true).length);
  assert.equal(m.violatingEdges, result.edges.filter((e) => e.violations.length > 0).length);
  const benches = result.edges.reduce((s, e) => s + (e.benches ?? 0), 0);
  const km = result.totalLength * METERS_PER_UNIT / 1000;
  assert.equal(m.benchesPerKm, Math.round((benches / km) * 100) / 100);
});

// ---------------------------------------------------------------------------
// rawBlockedReasons
// ---------------------------------------------------------------------------

test('rawBlockedReasons names each hard-limit kind on a raw edge', () => {
  const hard = { maxGradePct: 5, requireCurbRamps: true, allowStairs: false };
  assert.deepEqual(rawBlockedReasons({ gradePct: 6 }, hard), ['grade-exceeds-limit']);
  assert.deepEqual(rawBlockedReasons({ curbRamps: false }, hard), ['missing-curb-ramp']);
  assert.deepEqual(rawBlockedReasons({ surface: 'stairs' }, hard), ['stairs-not-allowed']);
  assert.deepEqual(rawBlockedReasons({ closed: true }, hard), ['segment-closed']);
  const bad = { gradePct: 9, curbRamps: false, surface: 'stairs', closed: true };
  assert.equal(rawBlockedReasons(bad, hard).length, 4);
});

test('rawBlockedReasons respects lifted limits and edge defaults', () => {
  const loose = { maxGradePct: Infinity, requireCurbRamps: false, allowStairs: true };
  assert.deepEqual(rawBlockedReasons({ gradePct: 99, curbRamps: false, surface: 'stairs' }, loose), []);
  assert.deepEqual(rawBlockedReasons({}, loose), []);
});

// ---------------------------------------------------------------------------
// compareNetworks: baseline plus every upgrade over all 66 trips
// ---------------------------------------------------------------------------

test('compareNetworks returns a baseline row plus one row per package', () => {
  const net = compareNetworks(adaDemoNetwork());
  assert.equal(net.totalTrips, 66);
  assert.equal(net.rows.length, 6);
  assert.equal(net.rows[0].id, 'baseline');
  assert.deepEqual(net.rows.slice(1).map((r) => r.id), listAdaUpgrades());
});

test('the baseline row costs nothing and reports the honest 47 percent', () => {
  const base = compareNetworks(adaDemoNetwork()).rows[0];
  assert.equal(base.costUsd, 0);
  assert.deepEqual(base.interventions, []);
  assert.equal(base.barriersRemoved, 0);
  assert.equal(base.barriersPer100k, null);
  assert.equal(base.profiles['ada-wheelchair'].compliantPct, 46.97);
  assert.equal(base.verdict, 'Baseline network');
});

test('every package reports nonnegative unlock and near-nonnegative detour gain', () => {
  const net = compareNetworks(adaDemoNetwork());
  for (const row of net.rows.slice(1)) {
    assert.ok(row.costUsd > 0, `${row.id} must cost something`);
    assert.ok(row.barriersRemoved >= 0);
    assert.ok(row.accessibleTripsUnlockedPct >= -0.005, `${row.id} lost trips`);
    assert.ok(row.detourReductionM >= -0.05, `${row.id} lengthened compliant routes`);
  }
});

test('curb-ramps, gap repair and crosswalk packages unlock the same 36 point block', () => {
  const net = compareNetworks(adaDemoNetwork());
  for (const id of ['curb-ramps', 'sidewalk-gap', 'raised-crosswalk', 'safe-routes']) {
    const row = net.rows.find((r) => r.id === id);
    assert.ok(row.accessibleTripsUnlockedPct > 30, `${id} should unlock a large block of trips`);
  }
  const shade = net.rows.find((r) => r.id === 'shade-corridor');
  assert.equal(shade.accessibleTripsUnlockedPct, 0, 'shade trees unlock no wheelchair trips');
  assert.ok(shade.shadeGainPct > 0);
  assert.equal(shade.barriersRemoved, 0);
});

test('barriers per $100k divides by the package cost honestly', () => {
  const net = compareNetworks(adaDemoNetwork());
  for (const row of net.rows.slice(1)) {
    if (row.barriersPer100k !== null) {
      const expected = Math.round((row.barriersRemoved / (row.costUsd / 100000)) * 100) / 100;
      assert.equal(row.barriersPer100k, expected);
    }
  }
});

test('verdict labels flag the strongest unlock and the best value package', () => {
  const net = compareNetworks(adaDemoNetwork());
  const winners = net.rows.slice(1).filter((r) => r.verdict.includes('most trips unlocked'));
  assert.ok(winners.length >= 1);
  const maxUnlock = Math.max(...net.rows.slice(1).map((r) => r.accessibleTripsUnlockedPct));
  for (const w of winners) assert.equal(w.accessibleTripsUnlockedPct, maxUnlock);
  const value = net.rows.slice(1).find((r) => r.verdict.includes('best value per $100k'));
  assert.ok(value);
  const maxPer100k = Math.max(...net.rows.slice(1).filter((r) => r.barriersPer100k !== null).map((r) => r.barriersPer100k));
  assert.equal(value.barriersPer100k, maxPer100k);
});

test('the detour pool is exactly the baseline-compliant trips', () => {
  const net = compareNetworks(adaDemoNetwork());
  let compliantCount = 0;
  for (const [a, b] of defaultTrips(adaDemoNetwork())) {
    if (compliant(findAccessibleRoute(adaDemoNetwork(), a, b, { profile: WC }))) compliantCount += 1;
  }
  assert.equal(net.baselineDetourPool, compliantCount);
  assert.equal(net.rows[0].profiles['ada-wheelchair'].detourPool, compliantCount);
});

test('profile network stats stay inside honest ranges', () => {
  const net = compareNetworks(adaDemoNetwork());
  for (const row of net.rows) {
    for (const id of ADA_PROFILE_ORDER) {
      const p = row.profiles[id];
      assert.equal(p.totalTrips, 66);
      assert.ok(p.compliantTrips >= 0 && p.compliantTrips <= 66);
      assert.ok(p.compliantPct >= 0 && p.compliantPct <= 100);
      assert.ok(p.routableTrips >= p.compliantTrips);
      assert.ok(p.meanDetourM >= -0.05);
      if (p.meanShadePct !== null) assert.ok(p.meanShadePct >= 0 && p.meanShadePct <= 100);
      if (p.meanBenchesPerKm !== null) assert.ok(p.meanBenchesPerKm >= 0);
    }
  }
});

test('the wheelchair hill stays non-compliant under every single package', () => {
  for (const id of listAdaUpgrades()) {
    const { graph } = applyUpgrade(adaDemoNetwork(), id);
    const summit = findAccessibleRoute(graph, 'Hilltop', 'Summit', { profile: WC });
    assert.equal(compliant(summit), false, `${id} should not make the steep hill compliant`);
  }
});

test('compareNetworks respects a custom trip subset and cost model', () => {
  const net = compareNetworks(adaDemoNetwork(), {
    trips: [['Home', 'School'], ['Home', 'Library']],
    costModel: { ...ADA_COST_MODEL, curbRampEdgeUsd: 500 },
  });
  assert.equal(net.totalTrips, 2);
  const row = net.rows.find((r) => r.id === 'curb-ramps');
  assert.equal(row.costUsd, 1000);
});

// ---------------------------------------------------------------------------
// Non-worsening invariant: an ADA upgrade never makes access worse
// ---------------------------------------------------------------------------

for (const id of listAdaUpgrades()) {
  test(`upgrade ${id} keeps every demo trip's compliance, cost and relaxation depth`, () => {
    const net = adaDemoNetwork();
    const { graph } = applyUpgrade(net, id);
    for (const [a, b] of defaultTrips(net)) {
      const before = findAccessibleRoute(net, a, b, { profile: WC });
      const after = findAccessibleRoute(graph, a, b, { profile: WC });
      if (compliant(before)) {
        assert.equal(compliant(after), true, `${id} broke compliance on ${a}>${b}`);
        assert.ok(after.cost <= before.cost + 1e-6, `${id} raised cost on ${a}>${b}`);
      }
      if (hasPath(before)) assert.equal(hasPath(after), true, `${id} lost a route on ${a}>${b}`);
      if (!compliant(after)) {
        assert.ok(after.relaxedConstraints.length <= before.relaxedConstraints.length,
          `${id} deepened relaxation on ${a}>${b}`);
      }
    }
  });
}

for (let seed = 41; seed <= 45; seed += 1) {
  test(`non-worsening invariant holds on seeded graph ${seed} for every package`, () => {
    const net = seededGraph(seed);
    const nodeIds = net.nodes.map((n) => n.id);
    const trips = [];
    for (let i = 0; i < nodeIds.length; i += 1) {
      for (let j = i + 1; j < nodeIds.length; j += 1) trips.push([nodeIds[i], nodeIds[j]]);
    }
    for (const id of listAdaUpgrades()) {
      const { graph } = applyUpgrade(net, id);
      for (const [a, b] of trips) {
        const before = findAccessibleRoute(net, a, b, { profile: WC });
        const after = findAccessibleRoute(graph, a, b, { profile: WC });
        if (compliant(before)) {
          assert.equal(compliant(after), true, `${id} broke compliance on ${a}>${b}`);
          assert.ok(after.cost <= before.cost + 1e-6);
        }
        if (hasPath(before)) assert.equal(hasPath(after), true);
        if (!compliant(after)) {
          assert.ok(after.relaxedConstraints.length <= before.relaxedConstraints.length);
        }
      }
    }
  });
}

test('no upgrade ever degrades an edge attribute on the demo network', () => {
  const net = adaDemoNetwork();
  for (const id of listAdaUpgrades()) {
    const { graph } = applyUpgrade(net, id);
    graph.edges.forEach((after, i) => {
      const before = net.edges[i];
      assert.ok(after.gradePct <= (before.gradePct ?? 0) + 1e-9, `${id} steepened ${after.name}`);
      assert.ok((after.shadePct ?? 0) >= (before.shadePct ?? 0) - 1e-9, `${id} removed shade on ${after.name}`);
      assert.ok((after.benches ?? 0) >= (before.benches ?? 0), `${id} removed benches on ${after.name}`);
      if (before.curbRamps !== false) assert.notEqual(after.curbRamps, false, `${id} removed a curb cut`);
      if (before.closed !== true) assert.notEqual(after.closed, true, `${id} closed a segment`);
    });
  }
});

// ---------------------------------------------------------------------------
// Wheelchair barrier exclusion under the 5 percent profile
// ---------------------------------------------------------------------------

test('compliant wheelchair routes never traverse a violating edge on the demo network', () => {
  const net = adaDemoNetwork();
  for (const [a, b] of defaultTrips(net)) {
    const result = findAccessibleRoute(net, a, b, { profile: WC });
    if (result.status !== 'optimal') continue;
    for (const edge of result.edges) {
      assert.deepEqual(edgeBlockedReasons(edge, WC.hard), [], `${a}>${b} crosses ${edge.name}`);
      assert.ok(edge.gradePct <= 5 + 1e-9);
      assert.notEqual(edge.curbRamps, false);
      assert.notEqual(edge.surface, 'stairs');
      assert.notEqual(edge.closed, true);
    }
  }
});

for (let seed = 51; seed <= 55; seed += 1) {
  test(`seeded graph ${seed}: compliant wheelchair routes carry zero barrier edges`, () => {
    const net = seededGraph(seed);
    const ids = net.nodes.map((n) => n.id);
    let routes = 0;
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        const result = findAccessibleRoute(net, ids[i], ids[j], { profile: WC });
        if (result.status !== 'optimal') continue;
        routes += 1;
        for (const edge of result.edges) {
          assert.deepEqual(edgeBlockedReasons(edge, WC.hard), [], `route crosses ${edge.name}`);
        }
      }
    }
    assert.ok(routes > 0, 'expected at least one compliant route in this graph');
  });
}

// ---------------------------------------------------------------------------
// Profile strip SVG
// ---------------------------------------------------------------------------

test('profileStripSvg emits a labelled two-lane SVG with guide lines and ticks', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Home', 'School');
  const svg = profileStripSvg(c.rows.find((r) => r.profileId === 'ada-fastest'), c.wheelchair);
  assert.match(svg, /^<svg /);
  assert.match(svg, /<\/svg>$/);
  assert.match(svg, /role="img"/);
  assert.equal((svg.match(/class="ps-lane"/g) ?? []).length, 2);
  assert.equal((svg.match(/class="ps-guide"/g) ?? []).length, 2);
  assert.ok((svg.match(/class="ps-tick"/g) ?? []).length >= 3);
  assert.match(svg, /<title id="ps-t">/);
  assert.match(svg, /<desc id="ps-d">/);
});

test('profileStripSvg flags above-limit grades, sun-exposed segments and missing curb cuts', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Home', 'School');
  const svg = profileStripSvg(c.rows.find((r) => r.profileId === 'ada-fastest'), c.wheelchair);
  assert.match(svg, /ps-over/, 'the 7 percent segment must flag the planning limit');
  assert.match(svg, /ps-sun/, 'low-shade segments must flag sun exposure');
  assert.match(svg, /ps-curb/, 'the missing-curb segment on the fastest path must flag');
});

test('profileStripSvg renders the empty lane for an unreachable pair', () => {
  const c = compareProfiles(closedCutGraph(), 'A', 'D');
  const svg = profileStripSvg(c.rows.find((r) => r.profileId === 'ada-fastest'), c.wheelchair);
  assert.match(svg, /ps-empty/);
  assert.match(svg, /No route at any relaxation level/);
});

test('profileStripSvg escapes segment names and honors the uid prefix', () => {
  const graph = {
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }],
    edges: [{ a: 'A', b: 'B', gradePct: 3, name: '<script> Ave' }],
  };
  const c = compareProfiles(graph, 'A', 'B');
  const svg = profileStripSvg(c.rows[0], c.wheelchair, { uid: 'zz' });
  assert.ok(!svg.includes('<script>'));
  assert.match(svg, /&lt;script&gt;/);
  assert.match(svg, /id="zz-t"/);
  assert.match(svg, /id="zz-d"/);
});

test('profileStripSvg is deterministic and marks school corridors and crossings', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Park', 'Transit');
  const fastest = c.rows.find((r) => r.profileId === 'ada-fastest');
  const a = profileStripSvg(fastest, c.wheelchair);
  const b = profileStripSvg(fastest, c.wheelchair);
  assert.equal(a, b);
  const schoolTrip = compareProfiles(adaDemoNetwork(), 'Shelter', 'School');
  const svg = profileStripSvg(schoolTrip.rows.find((r) => r.profileId === 'ada-fastest'), schoolTrip.wheelchair);
  assert.match(svg, /ps-school/);
  assert.match(svg, /ps-crossing/);
});

// ---------------------------------------------------------------------------
// Workbench DOM and controller contract
// ---------------------------------------------------------------------------

test('ADA workbench tab, panel and every control exist in the markup', () => {
  assert.match(HTML, /id="tab-ada"[^>]*aria-controls="panel-ada"/);
  assert.match(HTML, /id="panel-ada"[^>]*aria-labelledby="tab-ada"/);
  for (const id of [
    'ada-from', 'ada-to', 'ada-profile', 'ada-run', 'ada-verdict', 'ada-profiles',
    'ada-path-note', 'ada-strip', 'ada-upgrade', 'ada-net-stat', 'ada-upgrades-table',
    'ada-upgrade-note', 'ada-sig', 'ada-export-json', 'ada-export-csv', 'ada-export-md',
    'ada-share', 'ada-share-link', 'ada-verify-input', 'ada-verify-btn', 'ada-replay-btn',
    'ada-tamper-btn', 'ada-verify-result', 'selftest-run', 'selftest-count', 'selftest-list',
  ]) {
    assert.match(HTML, new RegExp(`id="${id}"`), `missing #${id}`);
  }
});

test('ADA workbench controller is wired in app.js', () => {
  for (const needle of [
    'initAdaLab()', 'runAdaTrip', 'renderAdaUpgrades', 'renderAdaStrip',
    'compareProfiles(ADA_NET', 'compareNetworks(ADA_NET', 'profileStripSvg(',
    'buildAdaBrief', 'signAdaBrief', 'verifyAdaBrief', 'replayAdaBrief',
    'adaBriefJson', 'adaBriefCsv', 'adaBriefMarkdown',
    'encodeRoute(adaState()', 'decodeRoute(hash', 'selfTestSuite()',
    "showTab('ada')", "ada: 'panel-ada'", 'initAdaLab();',
  ]) {
    assert.ok(APP.includes(needle), `app.js missing ${needle}`);
  }
  assert.doesNotMatch(APP, /innerHTML\s*=/);
});

test('ADA workbench styles cover the layout, tables, pills, strip and self-tests', () => {
  for (const cls of ['.ada-layout', '.ada-table', '.status-pill', '.strip-wrap', '.selftest-list', '.verify-result', '.ada-verdict']) {
    assert.ok(CSS.includes(cls), `styles.css missing ${cls}`);
  }
  for (const status of ['is-optimal', 'is-relaxed', 'is-unreachable']) {
    assert.ok(CSS.includes(status), `styles.css missing ${status}`);
  }
});
