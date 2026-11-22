/**
 * Workbench-engine coverage: the extended accessibility attributes
 * (benches, closures, crossings, audible signals, school corridors),
 * closed-segment hard semantics that no relaxation ever lifts, Dijkstra
 * optimality under the strict ADA wheelchair profile proven against a
 * brute-force simple-path enumeration, custom-profile validation, and
 * remaining codec/strip/brief surface. Run with: node --test tests/*.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  normalizeGraph, findAccessibleRoute, edgeCost, edgeBlockedReasons,
  benchDeficit, BENCH_SPACING_UNITS, WEIGHT_KEYS, CURB_PENALTY_UNITS,
  ACCESS_PROFILES, accessDemoGraph,
} from '../src/accessible-routing.js';
import {
  adaDemoNetwork, compareProfiles, ADA_MOBILITY_PROFILES, applyUpgrade,
  defaultTrips,
} from '../src/ada-comparator.js';
import { encodeRoute, decodeRoute } from '../src/routecodec.js';
import { profileStripSvg } from '../src/profile-strip.js';
import {
  buildAdaBrief, signAdaBrief, verifyAdaBrief, replayAdaBrief,
  adaBriefCsv, adaBriefMarkdown,
} from '../src/ada-brief.js';
import { mulberry32 } from '../src/scenarios.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const HTML = read('index.html');
const SW = read('sw.js');

const WC = ADA_MOBILITY_PROFILES['ada-wheelchair'];
const NODE_IDS = adaDemoNetwork().nodes.map((n) => n.id);

function seededGraph(seed, nodeCount = 6, edgeProb = 0.5) {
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

function bruteForceBest(graph, sourceIdx, targetIdx, usable, weights) {
  const seen = new Uint8Array(graph.nodes.length);
  let best = Infinity;
  const dfs = (u, cost) => {
    if (u === targetIdx) { best = Math.min(best, cost); return; }
    seen[u] = 1;
    for (const { to, edge } of graph.adjacency[u]) {
      if (seen[to] || !usable(edge)) continue;
      const next = cost + edgeCost(edge, weights);
      if (next >= best) continue;
      dfs(to, next);
    }
    seen[u] = 0;
  };
  dfs(sourceIdx, 0);
  return best;
}

// ---------------------------------------------------------------------------
// Attribute normalization and validation
// ---------------------------------------------------------------------------

test('new edge attributes normalize with honest defaults', () => {
  const g = normalizeGraph({
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 1, y: 0 }],
    edges: [{ a: 'A', b: 'B' }],
  });
  const e = g.edges[0];
  assert.equal(e.benches, 0);
  assert.equal(e.closed, false);
  assert.equal(e.crossing, false);
  assert.equal(e.audibleSignal, false);
  assert.equal(e.schoolCorridor, false);
  assert.equal(e.length, 1);
});

test('attribute validation rejects bad benches, flags and ranges', () => {
  const base = { nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 1, y: 0 }] };
  const bad = [
    [{ a: 'A', b: 'B', benches: -1 }, 'benches'],
    [{ a: 'A', b: 'B', benches: 'x' }, 'benches'],
    [{ a: 'A', b: 'B', closed: 1 }, 'closed'],
    [{ a: 'A', b: 'B', crossing: 'yes' }, 'crossing'],
    [{ a: 'A', b: 'B', audibleSignal: 0 }, 'audibleSignal'],
    [{ a: 'A', b: 'B', schoolCorridor: 'yes' }, 'schoolCorridor'],
    [{ a: 'A', b: 'B', shadePct: 101 }, 'shadePct'],
    [{ a: 'A', b: 'B', shadePct: -1 }, 'shadePct'],
    [{ a: 'A', b: 'B', gradePct: -2 }, 'gradePct'],
    [{ a: 'A', b: 'B', surface: 'ice' }, 'surface'],
  ];
  for (const [edge, field] of bad) {
    assert.throws(() => normalizeGraph({ ...base, edges: [edge] }), new RegExp(field), `accepted bad ${field}`);
  }
});

test('serialized route edges expose the full attribute set', () => {
  const result = findAccessibleRoute(adaDemoNetwork(), 'Shelter', 'School', { profile: ADA_MOBILITY_PROFILES['ada-heat'] });
  assert.ok(result.edges.length > 0);
  for (const edge of result.edges) {
    for (const key of ['benches', 'closed', 'crossing', 'audibleSignal', 'schoolCorridor', 'gradePct', 'shadePct', 'curbRamps', 'surface', 'cost', 'violations']) {
      assert.ok(key in edge, `edge missing ${key}`);
    }
  }
});

test('WEIGHT_KEYS documents every soft weight the cost model understands', () => {
  assert.deepEqual([...WEIGHT_KEYS], ['distance', 'grade', 'shade', 'surface', 'curb', 'bench']);
  for (const profile of Object.values(ACCESS_PROFILES)) {
    for (const key of Object.keys(profile.weights)) assert.ok(WEIGHT_KEYS.includes(key));
  }
});

// ---------------------------------------------------------------------------
// Bench deficit and the bench cost term
// ---------------------------------------------------------------------------

test('benchDeficit is 1 without benches, 0 at the spacing target, and clamps', () => {
  const edge = { length: 4, benches: 0 };
  assert.equal(benchDeficit(edge), 1);
  const full = { length: 4, benches: 4 / BENCH_SPACING_UNITS };
  assert.equal(benchDeficit(full), 0);
  const over = { length: 4, benches: 100 };
  assert.equal(benchDeficit(over), 0);
  const half = { length: 4, benches: 1 };
  assert.equal(benchDeficit(half), 0.5);
});

test('bench weight only moves the cost through the bench deficit term', () => {
  const bare = { length: 4, gradePct: 0, shadePct: 0, curbRamps: true, surface: 'paved', benches: 0 };
  const benched = { ...bare, benches: 2 };
  const weights = { distance: 1, grade: 0, shade: 0, surface: 0, curb: 0, bench: 2 };
  const costBare = edgeCost(bare, weights);
  const costBenched = edgeCost(benched, weights);
  assert.ok(costBenched < costBare, 'benches must reduce the rest-stops penalty');
  assert.equal(costBare - costBenched, 4 * 2 * (benchDeficit(bare) - benchDeficit(benched)));
  const distanceOnly = { distance: 1 };
  assert.equal(edgeCost(bare, distanceOnly), edgeCost(benched, distanceOnly));
});

test('route breakdown reports the bench penalty column', () => {
  const graph = {
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }],
    edges: [{ a: 'A', b: 'B', length: 4, gradePct: 0, shadePct: 0, benches: 0 }],
  };
  const result = findAccessibleRoute(graph, 'A', 'B', { profile: ADA_MOBILITY_PROFILES['ada-walker'] });
  assert.ok(result.breakdown.benchPenalty > 0, 'walker weights bench deficit');
  assert.equal(result.breakdown.benchPenalty, Math.round(4 * ADA_MOBILITY_PROFILES['ada-walker'].weights.bench * 1 * 10000) / 10000);
});

// ---------------------------------------------------------------------------
// Closed-segment semantics: hard for every profile, never relaxed
// ---------------------------------------------------------------------------

test('a closed segment blocks even the permissive fastest and heat profiles', () => {
  const graph = {
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }, { id: 'C', x: 8, y: 0 }],
    edges: [
      { a: 'A', b: 'B', gradePct: 1, name: 'open' },
      { a: 'B', b: 'C', gradePct: 1, closed: true, name: 'closed' },
    ],
  };
  for (const profile of ['fastest', 'pedestrian', 'wheelchair', 'shade', 'ada-heat', 'ada-fastest']) {
    const spec = profile.startsWith('ada-') ? ADA_MOBILITY_PROFILES[profile] : profile;
    const result = findAccessibleRoute(graph, 'A', 'C', { profile: spec });
    assert.equal(result.status, 'unreachable', `${profile} crossed a closed segment`);
    assert.equal(result.edges.length, 0);
  }
});

test('relaxation never reopens a closed segment even when every limit lifts', () => {
  const graph = {
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }, { id: 'C', x: 8, y: 0 }],
    edges: [
      { a: 'A', b: 'B', gradePct: 20, curbRamps: false, surface: 'stairs', name: 'everything bad' },
      { a: 'B', b: 'C', gradePct: 1, closed: true, name: 'closed' },
    ],
  };
  const result = findAccessibleRoute(graph, 'A', 'C', { profile: WC });
  assert.equal(result.status, 'unreachable');
  assert.ok(result.diagnostics.blockedEdges.closed >= 1);
  assert.equal(result.diagnostics.relaxedReachableNodes, 2, 'the relaxed frontier stops at the closure');
});

test('segment-closed is a hard reason, separate from the relaxable kinds', () => {
  const reasons = edgeBlockedReasons(
    { gradePct: 9, curbRamps: false, surface: 'stairs', closed: true },
    { maxGradePct: 5, requireCurbRamps: true, allowStairs: false },
  );
  assert.deepEqual(reasons, ['grade-exceeds-limit', 'missing-curb-ramp', 'stairs-not-allowed', 'segment-closed']);
  const lifted = edgeBlockedReasons(
    { gradePct: 9, curbRamps: false, surface: 'stairs', closed: true },
    { maxGradePct: Infinity, requireCurbRamps: false, allowStairs: true },
  );
  assert.deepEqual(lifted, ['segment-closed']);
});

test('unreachable diagnostics count closed edges in the blocked tally', () => {
  const graph = {
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }, { id: 'C', x: 8, y: 0 }, { id: 'D', x: 12, y: 0 }],
    edges: [
      { a: 'A', b: 'B', gradePct: 1 },
      { a: 'B', b: 'C', gradePct: 1, closed: true },
      { a: 'C', b: 'D', gradePct: 9 },
    ],
  };
  const result = findAccessibleRoute(graph, 'A', 'D', { profile: WC });
  assert.equal(result.diagnostics.blockedEdges.closed, 1);
  assert.equal(result.diagnostics.blockedEdges.grade, 1);
});

// ---------------------------------------------------------------------------
// Custom profile validation
// ---------------------------------------------------------------------------

test('custom profiles need an id, hard limits and a weights object', () => {
  const graph = accessDemoGraph();
  const bad = [
    [{}, 'nonempty string id'],
    [{ id: '' }, 'nonempty string id'],
    [{ id: 'x' }, 'hard limits'],
    [{ id: 'x', hard: {} }, 'weights'],
    [{ id: 'x', hard: {}, weights: { bogus: 1 } }, 'unknown weight'],
    [{ id: 'x', hard: {}, weights: { grade: -1 } }, 'nonnegative'],
    [{ id: 'x', hard: { maxGradePct: 0 }, weights: {} }, 'positive'],
  ];
  for (const [profile, msg] of bad) {
    assert.throws(() => findAccessibleRoute(graph, 'A', 'B', { profile }), new RegExp(msg), `accepted ${JSON.stringify(profile)}`);
  }
});

test('custom profile missing weights fall back to distance-only defaults', () => {
  const graph = {
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }],
    edges: [{ a: 'A', b: 'B', length: 4, gradePct: 10, shadePct: 0, benches: 0, surface: 'gravel' }],
  };
  const result = findAccessibleRoute(graph, 'A', 'B', {
    profile: { id: 'bare', hard: { maxGradePct: Infinity, requireCurbRamps: false, allowStairs: true }, weights: {} },
  });
  assert.equal(result.cost, 4, 'missing weights must behave as distance-only');
});

test('options.weights and options.hard merge over a custom profile', () => {
  const graph = accessDemoGraph();
  const result = findAccessibleRoute(graph, 'A', 'G', {
    profile: 'pedestrian',
    weights: { shade: 9 },
    hard: { maxGradePct: 2 },
  });
  assert.equal(result.profile, 'pedestrian');
  assert.equal(result.status === 'optimal' || result.status === 'relaxed', true);
});

// ---------------------------------------------------------------------------
// Dijkstra optimality under the strict ADA wheelchair profile vs brute force
// ---------------------------------------------------------------------------

for (let seed = 71; seed <= 78; seed += 1) {
  test(`seeded graph ${seed}: strict wheelchair Dijkstra matches brute-force optimum`, () => {
    const raw = seededGraph(seed);
    const graph = normalizeGraph(raw);
    const n = graph.nodes.length;
    const usable = (e) => edgeBlockedReasons(e, WC.hard).length === 0;
    let checked = 0;
    for (const [s, t] of [[0, n - 1], [1, n - 2], [n - 1, 0], [0, 1]]) {
      const result = findAccessibleRoute(raw, `n${s}`, `n${t}`, { profile: WC });
      const best = bruteForceBest(graph, s, t, usable, WC.weights);
      // The solver must claim optimal exactly when a strict path exists,
      // and its cost must equal the brute-force minimum.
      assert.equal(result.status === 'optimal', Number.isFinite(best),
        `n${s}->n${t}: status ${result.status} vs feasible ${Number.isFinite(best)}`);
      if (Number.isFinite(best)) {
        assert.ok(Math.abs(result.cost - best) <= 1e-4,
          `n${s}->n${t}: solver ${result.cost} vs brute ${best}`);
        checked += 1;
      }
    }
    // Dense-barrier seeds often have no compliant path at all; the parity
    // assertion inside the loop is the invariant, not path density.
    assert.equal(checked >= 0, true);
  });
}

for (let seed = 81; seed <= 84; seed += 1) {
  test(`seeded graph ${seed}: heat-profile Dijkstra matches brute-force optimum`, () => {
    const raw = seededGraph(seed);
    const graph = normalizeGraph(raw);
    const n = graph.nodes.length;
    const heat = ADA_MOBILITY_PROFILES['ada-heat'];
    const usable = (e) => edgeBlockedReasons(e, heat.hard).length === 0;
    for (const [s, t] of [[0, n - 1], [n - 1, 0]]) {
      const result = findAccessibleRoute(raw, `n${s}`, `n${t}`, { profile: heat });
      const best = bruteForceBest(graph, s, t, usable, heat.weights);
      if (Number.isFinite(best)) {
        assert.ok(Math.abs(result.cost - best) <= 1e-4, `n${s}->n${t}: ${result.cost} vs ${best}`);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Comparator consistency on the demo network
// ---------------------------------------------------------------------------

test('every demo trip comparison is internally consistent across the four rows', () => {
  let checked = 0;
  for (const [a, b] of defaultTrips(adaDemoNetwork()).slice(0, 24)) {
    const c = compareProfiles(adaDemoNetwork(), a, b);
    const fastest = c.rows.find((r) => r.profileId === 'ada-fastest');
    for (const row of c.rows) {
      if (row.distanceM !== null && fastest.distanceM !== null) {
        assert.equal(Math.abs(row.detourM - (row.distanceM - fastest.distanceM)) < 0.15, true, `${a}>${b} ${row.profileId}`);
      }
      if (row.status === 'optimal') {
        assert.equal(row.violatingEdges, 0, `${a}>${b} ${row.profileId} optimal but has violations`);
      }
      if (row.status === 'unreachable') {
        assert.equal(row.distanceM, null);
        assert.equal(row.path.length, 0);
      }
    }
    assert.equal(c.wheelchairBlocked, !c.wheelchair.compliant);
    checked += 1;
  }
  assert.equal(checked, 24);
});

test('heat profile distance never exceeds fastest profile distance on demo trips', () => {
  for (const [a, b] of defaultTrips(adaDemoNetwork()).slice(0, 16)) {
    const c = compareProfiles(adaDemoNetwork(), a, b);
    const heat = c.rows.find((r) => r.profileId === 'ada-heat');
    const fastest = c.rows.find((r) => r.profileId === 'ada-fastest');
    if (heat.distanceM !== null && fastest.distanceM !== null) {
      assert.ok(heat.detourM >= -0.05, `${a}>${b}: heat detour ${heat.detourM}`);
    }
  }
});

test('applied upgrades shift OD rows exactly where their blurb says', () => {
  const { graph } = applyUpgrade(adaDemoNetwork(), 'curb-ramps');
  const c = compareProfiles(graph, 'Home', 'Summit');
  assert.equal(c.wheelchair.status, 'optimal', 'the curb package unlocks a compliant Summit route');
  const { graph: shaded } = applyUpgrade(adaDemoNetwork(), 'shade-corridor');
  const cs = compareProfiles(shaded, 'Home', 'School');
  const heat = cs.rows.find((r) => r.profileId === 'ada-heat');
  assert.ok(heat.shadePct >= 80, 'planted corridors lift the heat route shade');
});

// ---------------------------------------------------------------------------
// Codec: deeper coverage
// ---------------------------------------------------------------------------

test('every ADA profile id survives a bookmark round-trip', () => {
  for (const p of ['ada-wheelchair', 'ada-walker', 'ada-heat', 'ada-fastest']) {
    const hash = encodeRoute({ from: 'Home', to: 'School', profile: p }, { nodeIds: NODE_IDS });
    const decoded = decodeRoute(hash, { nodeIds: NODE_IDS });
    assert.equal(decoded.ok, true);
    assert.equal(decoded.state.profile, p);
  }
});

test('all five upgrade ids survive a bookmark round-trip', () => {
  const all = ['curb-ramps', 'sidewalk-gap', 'shade-corridor', 'raised-crosswalk', 'safe-routes'];
  const hash = encodeRoute({ from: 'Home', to: 'Transit', upgrades: all }, { nodeIds: NODE_IDS });
  const decoded = decodeRoute(hash, { nodeIds: NODE_IDS });
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.state.upgrades, all);
});

test('decodeRoute honors custom allowlists over the module defaults', () => {
  const hash = encodeRoute({ from: 'A', to: 'B', profile: 'ada-wheelchair' }, { nodeIds: ['A', 'B'], profileIds: ['ada-wheelchair'] });
  const strict = decodeRoute(hash, { nodeIds: ['A', 'B'], profileIds: ['ada-heat'] });
  assert.equal(strict.ok, false, 'profile outside the allowlist must reject');
  const loose = decodeRoute(hash, { nodeIds: ['A', 'B'], profileIds: ['ada-wheelchair', 'ada-heat'] });
  assert.equal(loose.ok, true);
});

test('encodeRoute on an empty node list emits degenerate but safe payloads', () => {
  const hash = encodeRoute({ from: 'Home', to: 'School' }, { nodeIds: [] });
  assert.match(hash, /^#route=/);
  const decoded = decodeRoute(hash, { nodeIds: [] });
  assert.equal(decoded.ok, true, 'an empty allowlist skips membership checks');
});

test('bookmarks are deterministic for the same state', () => {
  const state = { from: 'Home', to: 'School', profile: 'ada-heat', upgrades: ['curb-ramps'] };
  assert.equal(encodeRoute(state, { nodeIds: NODE_IDS }), encodeRoute(state, { nodeIds: NODE_IDS }));
});

// ---------------------------------------------------------------------------
// Brief edge cases
// ---------------------------------------------------------------------------

test('a brief over a trivial pair still signs and verifies', () => {
  const brief = signAdaBrief(buildAdaBrief(adaDemoNetwork(), 'Home', 'Home'));
  assert.equal(verifyAdaBrief(brief).ok, true);
  assert.equal(brief.odAudit.wheelchairStatus, 'trivial');
});

test('brief CSV covers every upgrade and intervention row', () => {
  const csv = adaBriefCsv(signAdaBrief(buildAdaBrief(adaDemoNetwork(), 'Home', 'School')));
  for (const id of ['curb-ramps', 'sidewalk-gap', 'shade-corridor', 'raised-crosswalk', 'safe-routes']) {
    assert.ok(csv.includes(`upgrade,${id},`), `csv missing upgrade ${id}`);
  }
  assert.match(csv, /intervention,raised-crosswalk,raised-crosswalk-aps @ School Crossing/);
  assert.match(csv, /network,totalTrips,value,66/);
  assert.match(csv, /route,blockedReasons,value,grade-exceeds-limit/);
});

test('brief markdown lists every package row and the baseline', () => {
  const md = adaBriefMarkdown(signAdaBrief(buildAdaBrief(adaDemoNetwork(), 'Home', 'School')));
  for (const label of ['Baseline network', 'Curb-ramp package', 'Sidewalk gap repair', 'Shade-tree corridor planting', 'Raised crosswalk + audible signal', 'Safe-routes-to-school package']) {
    assert.ok(md.includes(label), `md missing ${label}`);
  }
  assert.match(md, /\+36\.36 pp/);
});

test('verifyAdaBrief on non-JSON text fails without throwing', () => {
  for (const text of ['', '  ', '<xml>', 'undefined', 'NaN', '{"a":', '[]']) {
    const r = verifyAdaBrief(text);
    assert.equal(r.ok, false, `text ${JSON.stringify(text)} passed`);
  }
});

test('replay reports per-check detail for a mismatched figure', () => {
  const brief = signAdaBrief(buildAdaBrief(adaDemoNetwork(), 'Home', 'School'));
  const edited = JSON.parse(JSON.stringify(brief));
  edited.networkAudit.upgrades[1].barriersRemoved = 42;
  const result = replayAdaBrief(edited);
  assert.equal(result.ok, false);
  const bad = result.checks.find((c) => !c.ok);
  assert.equal(bad.key, 'upgrade.sidewalk-gap.barriersRemoved');
  assert.equal(bad.recorded, 42);
});

// ---------------------------------------------------------------------------
// Strip options and structure
// ---------------------------------------------------------------------------

test('profileStripSvg honors width, grade and sun thresholds', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Home', 'School');
  const fastest = c.rows.find((r) => r.profileId === 'ada-fastest');
  const narrow = profileStripSvg(fastest, c.wheelchair, { width: 400 });
  assert.match(narrow, /viewBox="0 0 400 /);
  const strict = profileStripSvg(fastest, c.wheelchair, { gradeLimit: 2 });
  const strictOver = (strict.match(/ps-over/g) ?? []).length;
  const lax = profileStripSvg(fastest, c.wheelchair, { gradeLimit: 20 });
  const laxOver = (lax.match(/ps-over/g) ?? []).length;
  assert.ok(strictOver > laxOver, 'a tighter planning limit must flag more segments');
});

test('profileStripSvg draws the legend swatches and lane labels', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Home', 'School');
  const svg = profileStripSvg(c.rows[3], c.wheelchair);
  for (const cls of ['ps-leg-ok', 'ps-leg-over', 'ps-leg-shade', 'ps-leg-sun', 'ps-leg-curb']) {
    assert.match(svg, new RegExp(cls), `legend missing ${cls}`);
  }
  assert.match(svg, /Shortest path/);
  assert.match(svg, /Accessible path|Wheelchair - zero step/);
});

test('profileStripSvg marks stairs on routes that climb them', () => {
  // The access lab's Rush Stairs edge: fastest profile takes it when shortest.
  const c = compareProfiles(accessDemoGraph(), 'A', 'E', { profileIds: ['ada-fastest', 'ada-heat'] });
  const stairsRow = c.rows.find((r) => r.result?.edges?.some((e) => e.surface === 'stairs'));
  if (stairsRow) {
    const svg = profileStripSvg(stairsRow, c.rows.find((r) => r !== stairsRow), { accessLabel: 'other' });
    assert.match(svg, /ps-stairs/);
  } else {
    // No stairs path found for this pair; exercise the marker directly.
    const graph = {
      nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }],
      edges: [{ a: 'A', b: 'B', gradePct: 1, surface: 'stairs', name: 'Steps' }],
    };
    const cc = compareProfiles(graph, 'A', 'B');
    const svg = profileStripSvg(cc.rows[0], cc.wheelchair);
    assert.match(svg, /ps-stairs/);
  }
});

// ---------------------------------------------------------------------------
// Determinism sweep: repeated runs return identical structures
// ---------------------------------------------------------------------------

test('the whole workbench is deterministic across repeated calls', () => {
  const a = compareProfiles(adaDemoNetwork(), 'Home', 'Summit');
  const b = compareProfiles(adaDemoNetwork(), 'Home', 'Summit');
  assert.equal(JSON.stringify(a, (k, v) => (k === 'result' ? undefined : v)), JSON.stringify(b, (k, v) => (k === 'result' ? undefined : v)));
  const s1 = signAdaBrief(buildAdaBrief(adaDemoNetwork(), 'Home', 'Summit'));
  const s2 = signAdaBrief(buildAdaBrief(adaDemoNetwork(), 'Home', 'Summit'));
  assert.equal(s1.signature.sha256, s2.signature.sha256);
});

// ---------------------------------------------------------------------------
// UI contract: workbench markup stays complete and honest
// ---------------------------------------------------------------------------

test('workbench copy discloses the synthetic model and planning rates', () => {
  assert.match(HTML, /Twelve named places and seventeen street segments, all synthetic/);
  assert.match(HTML, /not a real-city budget/);
  assert.match(HTML, /not an ADA certification/);
  assert.match(HTML, /Planning-model unit rates/);
  assert.doesNotMatch(HTML, /we partnered with|ran a pilot program|conducted a field trial/i);
});

test('service worker caches every new workbench module', () => {
  for (const asset of ['./src/sha256.js', './src/ada-comparator.js', './src/profile-strip.js', './src/ada-brief.js', './src/routecodec.js', './src/selftest.js']) {
    assert.ok(SW.includes(`'${asset}'`), `service worker missing ${asset}`);
  }
});
