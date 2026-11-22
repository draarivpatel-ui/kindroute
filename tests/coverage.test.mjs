/**
 * Coverage sweep: engine result-shape guarantees, comparator internals,
 * brief serialization corners, codec determinism, and the workbench's
 * honesty disclosures. Run with: node --test tests/*.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  findAccessibleRoute, accessDemoGraph, edgeCost, SURFACE_FACTORS,
  CURB_PENALTY_UNITS,
} from '../src/accessible-routing.js';
import {
  adaDemoNetwork, compareProfiles, compareNetworks, applyUpgrade,
  ADA_MOBILITY_PROFILES, ADA_UPGRADES, METERS_PER_UNIT, routeAccessMetrics,
} from '../src/ada-comparator.js';
import { encodeRoute, decodeRoute } from '../src/routecodec.js';
import { sha256HexSync } from '../src/sha256.js';
import {
  buildAdaBrief, signAdaBrief, verifyAdaBrief, replayAdaBrief,
  adaBriefJson, adaBriefCsv,
} from '../src/ada-brief.js';
import { selfTestSuite } from '../src/selftest.js';
import { stableStringify, proofFingerprint } from '../src/route-proof.js';
import { mulberry32 } from '../src/scenarios.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const HTML = read('index.html');
const README = read('README.md');

const WC = ADA_MOBILITY_PROFILES['ada-wheelchair'];
const NODE_IDS = adaDemoNetwork().nodes.map((n) => n.id);
const signed = (from = 'Home', to = 'School') => signAdaBrief(buildAdaBrief(adaDemoNetwork(), from, to));

// ---------------------------------------------------------------------------
// Engine result shape
// ---------------------------------------------------------------------------

test('optimal results carry every documented field', () => {
  const r = findAccessibleRoute(accessDemoGraph(), 'A', 'G', { profile: 'pedestrian' });
  assert.equal(r.status, 'optimal');
  for (const key of ['profile', 'path', 'edges', 'cost', 'totalLength', 'breakdown', 'violations', 'relaxedConstraints', 'diagnostics']) {
    assert.ok(key in r, `result missing ${key}`);
  }
  assert.equal(r.path[0], 'A');
  assert.equal(r.path[r.path.length - 1], 'G');
  assert.equal(r.edges.length, r.path.length - 1);
});

test('breakdown columns sum to the route cost within float tolerance', () => {
  const r = findAccessibleRoute(accessDemoGraph(), 'A', 'G', { profile: 'pedestrian' });
  const b = r.breakdown;
  const sum = b.distance + b.gradePenalty + b.shadePenalty + b.surfacePenalty + b.curbPenalty + b.benchPenalty;
  assert.ok(Math.abs(sum - r.cost) < 0.01, `breakdown ${sum} vs cost ${r.cost}`);
});

test('trivial results carry zero cost and a one-node path', () => {
  const r = findAccessibleRoute(accessDemoGraph(), 'A', 'A', { profile: 'wheelchair' });
  assert.equal(r.status, 'trivial');
  assert.equal(r.cost, 0);
  assert.equal(r.totalLength, 0);
  assert.deepEqual(r.path, ['A']);
  assert.equal(r.edges.length, 0);
  assert.equal(r.diagnostics.nodesExpanded, 0);
});

test('relaxed results name every lifted constraint and mark violating edges', () => {
  const r = findAccessibleRoute(adaDemoNetwork(), 'Home', 'School', { profile: WC });
  assert.equal(r.status, 'relaxed');
  assert.ok(r.relaxedConstraints.length >= 1);
  const violating = r.edges.filter((e) => e.violations.length > 0);
  assert.ok(violating.length >= 1);
  assert.ok(violating.every((e) => e.violations.includes('grade-exceeds-limit')));
});

test('unreachable results carry the full diagnostics envelope', () => {
  const graph = {
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }, { id: 'Z', x: 99, y: 99 }],
    edges: [{ a: 'A', b: 'B', gradePct: 1 }],
  };
  const r = findAccessibleRoute(graph, 'A', 'Z', { profile: WC });
  assert.equal(r.status, 'unreachable');
  const d = r.diagnostics;
  assert.equal(d.totalNodes, 3);
  assert.ok(d.strictReachableNodes >= 1);
  assert.ok(d.relaxedReachableNodes >= d.strictReachableNodes);
  assert.equal(typeof d.hint, 'string');
  assert.ok(d.hint.length > 0);
});

test('edge cost is additive across the documented components', () => {
  const edge = { length: 10, gradePct: 10, shadePct: 50, curbRamps: false, surface: 'gravel', benches: 0 };
  const w = { distance: 1, grade: 1, shade: 1, surface: 1, curb: 1, bench: 1 };
  const expected = 10 * (1 + 1 * (10 / 10) + 1 * 0.5 + 1 * (SURFACE_FACTORS.gravel - 1) + 1) + 1 * CURB_PENALTY_UNITS;
  assert.ok(Math.abs(edgeCost(edge, w) - expected) < 1e-9);
});

test('surfaced surfaces map to the documented roughness factors', () => {
  for (const [surface, factor] of Object.entries(SURFACE_FACTORS)) {
    const edge = { length: 10, gradePct: 0, shadePct: 0, curbRamps: true, surface, benches: 0 };
    const cost = edgeCost(edge, { distance: 1, grade: 0, shade: 0, surface: 1, curb: 0, bench: 0 });
    assert.ok(Math.abs(cost - 10 * (1 + factor - 1)) < 1e-9, surface);
  }
});

// ---------------------------------------------------------------------------
// Comparator internals
// ---------------------------------------------------------------------------

test('routeAccessMetrics keeps the engine result under .result for the strip', () => {
  const r = findAccessibleRoute(adaDemoNetwork(), 'Home', 'School', { profile: WC });
  const m = routeAccessMetrics(r);
  assert.equal(m.result, r);
  assert.equal(m.status, r.status);
  assert.ok(Array.isArray(m.result.edges));
});

test('compareProfiles keeps row result objects so the strip can draw edges', () => {
  const c = compareProfiles(adaDemoNetwork(), 'Home', 'School');
  for (const row of c.rows) assert.ok(row.result && typeof row.result === 'object');
  assert.equal(c.wheelchair.profileId, 'ada-wheelchair');
});

test('compareNetworks byTrip maps every audited pair for each profile', () => {
  const net = compareNetworks(adaDemoNetwork(), { trips: [['Home', 'School'], ['Park', 'Transit']] });
  for (const row of net.rows) {
    for (const id of Object.keys(row.profiles)) {
      const stats = row.profiles[id];
      assert.ok(stats.byTrip.has('Home>School'));
      assert.ok(stats.byTrip.has('Park>Transit'));
      assert.equal(stats.byTrip.size, 2);
    }
  }
});

test('intervention kinds are the documented four across all packages', () => {
  const kinds = new Set();
  for (const id of ['curb-ramps', 'sidewalk-gap', 'shade-corridor', 'raised-crosswalk', 'safe-routes']) {
    for (const item of applyUpgrade(adaDemoNetwork(), id).interventions) kinds.add(item.kind);
  }
  assert.deepEqual([...kinds].sort(), ['curb-ramp', 'raised-crosswalk-aps', 'shade-trees', 'sidewalk-rebuild']);
});

test('every intervention itemizes kind, edge, detail, count, unit and cost', () => {
  for (const id of ['curb-ramps', 'sidewalk-gap', 'shade-corridor', 'raised-crosswalk', 'safe-routes']) {
    for (const item of applyUpgrade(adaDemoNetwork(), id).interventions) {
      assert.equal(typeof item.kind, 'string');
      assert.equal(typeof item.edge, 'string');
      assert.equal(typeof item.detail, 'string');
      assert.ok(item.count >= 1);
      assert.ok(item.unitUsd > 0);
      assert.ok(item.costUsd > 0);
      assert.ok(Math.abs(item.costUsd - item.count * item.unitUsd) < Math.max(item.count * item.unitUsd * 0.5, 1));
    }
  }
});

test('applyUpgrade returns the same shape for every package id', () => {
  for (const upgrade of ADA_UPGRADES) {
    const out = applyUpgrade(adaDemoNetwork(), upgrade.id);
    assert.ok(Array.isArray(out.graph.nodes));
    assert.ok(Array.isArray(out.graph.edges));
    assert.ok(Array.isArray(out.interventions));
    assert.equal(typeof out.costUsd, 'number');
    assert.ok(out.costUsd >= 0);
  }
});

// ---------------------------------------------------------------------------
// Brief corner cases
// ---------------------------------------------------------------------------

test('brief builds for every demo pair without throwing', () => {
  let built = 0;
  for (const [a, b] of [['Home', 'School'], ['Summit', 'Transit'], ['Library', 'Market'], ['Home', 'Home']]) {
    const brief = signAdaBrief(buildAdaBrief(adaDemoNetwork(), a, b));
    assert.equal(verifyAdaBrief(brief).ok, true, `${a}>${b}`);
    built += 1;
  }
  assert.equal(built, 4);
});

test('brief JSON re-verifies after a parse-and-restingify round trip', () => {
  const brief = signed();
  const roundTripped = JSON.parse(JSON.stringify(brief));
  assert.equal(verifyAdaBrief(roundTripped).ok, true);
});

test('verify detail strings distinguish intact from tampered payloads', () => {
  assert.match(verifyAdaBrief(signed()).detail, /intact/);
  const bad = JSON.parse(adaBriefJson(signed()));
  bad.route.to = 'Plaza';
  const r = verifyAdaBrief(bad);
  assert.match(r.detail, /mismatch|edited|corrupted/i);
});

test('replay flags a missing upgrade row the tampered payload dropped', () => {
  const brief = JSON.parse(adaBriefJson(signed()));
  brief.networkAudit.upgrades.pop();
  const result = replayAdaBrief(brief);
  assert.equal(result.ok, false);
});

test('brief CSV row count grows deterministically with the audit size', () => {
  const csv = adaBriefCsv(signed());
  const lines = csv.trim().split('\r\n');
  // Header + meta + route + 4 profiles x 8 + network + 5 upgrades x 9 + interventions + signature.
  assert.ok(lines.length > 80, `only ${lines.length} rows`);
  assert.equal(lines[0], 'section,item,measure,value,unit');
});

// ---------------------------------------------------------------------------
// Codec determinism and edge shapes
// ---------------------------------------------------------------------------

test('a bookmark with only required fields is the minimal valid payload', () => {
  const hash = encodeRoute({ from: 'Park', to: 'Garden' }, { nodeIds: NODE_IDS });
  const decoded = decodeRoute(hash, { nodeIds: NODE_IDS });
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.fields, ['v', 'f', 't']);
});

test('decodeRoute reports fields actually present in the bookmark', () => {
  const hash = encodeRoute({ from: 'Park', to: 'Garden', profile: 'ada-heat', upgrades: ['shade-corridor'] }, { nodeIds: NODE_IDS });
  const decoded = decodeRoute(hash, { nodeIds: NODE_IDS });
  assert.deepEqual(decoded.fields, ['v', 'f', 't', 'p', 'u']);
});

test('bookmarks survive a double encode-decode cycle', () => {
  const state = { from: 'Clinic', to: 'Summit', profile: 'ada-walker', upgrades: ['raised-crosswalk'] };
  const once = decodeRoute(encodeRoute(state, { nodeIds: NODE_IDS }), { nodeIds: NODE_IDS });
  const twice = decodeRoute(encodeRoute(once.state, { nodeIds: NODE_IDS }), { nodeIds: NODE_IDS });
  assert.deepEqual(twice.state, once.state);
});

test('decodeRoute works when nodeIds is omitted entirely', () => {
  const hash = encodeRoute({ from: 'Home', to: 'School' }, {});
  const decoded = decodeRoute(hash, {});
  assert.equal(decoded.ok, true);
  assert.equal(decoded.state.from, 'Home');
});

// ---------------------------------------------------------------------------
// SHA-256 coercion and stability
// ---------------------------------------------------------------------------

test('sha256HexSync coerces non-string input through String()', () => {
  assert.equal(sha256HexSync(42), sha256HexSync('42'));
  assert.equal(sha256HexSync(null), sha256HexSync('null'));
  assert.equal(sha256HexSync(true), sha256HexSync('true'));
});

test('canonical JSON and FNV-1a fingerprint power the signature pair', () => {
  const brief = signed();
  const body = { ...brief };
  delete body.signature;
  const canonical = stableStringify(body);
  assert.equal(proofFingerprint(canonical), brief.signature.fnv1a64);
  assert.equal(sha256HexSync(canonical), brief.signature.sha256);
});

// ---------------------------------------------------------------------------
// Self-test determinism
// ---------------------------------------------------------------------------

test('selfTestSuite is deterministic across runs', () => {
  const a = selfTestSuite();
  const b = selfTestSuite();
  assert.equal(a.passed, b.passed);
  assert.deepEqual(a.results.map((r) => r.id), b.results.map((r) => r.id));
});

// ---------------------------------------------------------------------------
// Seeded-graph sanity: bench-heavy routes under the walker profile
// ---------------------------------------------------------------------------

test('walker prefers benched pavement when costs are otherwise close', () => {
  const rng = mulberry32(99);
  void rng;
  const graph = {
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }, { id: 'C', x: 4, y: 4 }, { id: 'D', x: 8, y: 0 }],
    edges: [
      { a: 'A', b: 'C', length: Math.hypot(4, 4), gradePct: 2, shadePct: 50, benches: 3, name: 'benched' },
      { a: 'C', b: 'D', length: Math.hypot(4, 4), gradePct: 2, shadePct: 50, benches: 3, name: 'benched2' },
      { a: 'A', b: 'B', length: 4, gradePct: 2, shadePct: 50, benches: 0, name: 'bare1' },
      { a: 'B', b: 'D', length: 4, gradePct: 2, shadePct: 50, benches: 0, name: 'bare2' },
    ],
  };
  const walker = findAccessibleRoute(graph, 'A', 'D', { profile: ADA_MOBILITY_PROFILES['ada-walker'] });
  const benches = walker.edges.reduce((s, e) => s + (e.benches ?? 0), 0);
  assert.ok(benches >= 1, 'the walker avoided the benched corridor');
});

// ---------------------------------------------------------------------------
// Honesty and documentation surface
// ---------------------------------------------------------------------------

test('README and page copy keep the synthetic-model disclosure', () => {
  assert.match(README, /synthetic/i);
  assert.match(HTML, /Synthetic models only/);
  assert.match(HTML, /all synthetic\. No real addresses/);
});

test('upgrade blurbs never claim a real budget or jurisdiction', () => {
  for (const upgrade of ADA_UPGRADES) {
    assert.doesNotMatch(upgrade.blurb, /city of|municipalit|budget of|taxpayer/i, `${upgrade.id} overclaims`);
  }
});

test('meter conversion matches the documented 50 m grid convention', () => {
  assert.equal(METERS_PER_UNIT, 50);
  const result = findAccessibleRoute(adaDemoNetwork(), 'Home', 'Library', { profile: WC });
  const m = routeAccessMetrics(result);
  assert.equal(m.distanceM, Math.round(result.totalLength * 50 * 10) / 10);
});

// ---------------------------------------------------------------------------
// Canonical JSON primitives
// ---------------------------------------------------------------------------

test('stableStringify sorts object keys recursively', () => {
  assert.equal(stableStringify({ b: 1, a: { d: 4, c: 3 } }), '{"a":{"c":3,"d":4},"b":1}');
  assert.equal(stableStringify([{ y: 2, x: 1 }]), '[{"x":1,"y":2}]');
});

test('stableStringify drops undefined and functions like JSON.stringify', () => {
  assert.equal(stableStringify({ a: undefined, b: 2 }), '{"b":2}');
  assert.equal(stableStringify({ a: () => 1, b: 2 }), '{"b":2}');
});

test('stableStringify is identical for key-shuffled inputs', () => {
  assert.equal(stableStringify({ a: 1, b: 2 }), stableStringify({ b: 2, a: 1 }));
});

test('proofFingerprint is a stable 16-hex-digit value', () => {
  const fp = proofFingerprint('kindroute');
  assert.match(fp, /^[0-9a-f]{16}$/);
  assert.equal(fp, proofFingerprint('kindroute'));
  assert.notEqual(fp, proofFingerprint('kindroute2'));
});

// ---------------------------------------------------------------------------
// Engine determinism and path continuity
// ---------------------------------------------------------------------------

test('route paths are contiguous along the normalized graph edges', () => {
  const r = findAccessibleRoute(adaDemoNetwork(), 'Home', 'Transit', { profile: WC });
  for (let i = 0; i < r.edges.length; i += 1) {
    assert.equal(r.edges[i].a, r.path[i]);
    assert.equal(r.edges[i].b, r.path[i + 1]);
  }
});

test('the same query twice returns bit-identical serialized edges', () => {
  const a = findAccessibleRoute(adaDemoNetwork(), 'Home', 'School', { profile: WC });
  const b = findAccessibleRoute(adaDemoNetwork(), 'Home', 'School', { profile: WC });
  assert.equal(JSON.stringify(a.edges), JSON.stringify(b.edges));
  assert.equal(a.cost, b.cost);
});

test('compareNetworks baseline row is labeled and its rows reference it', () => {
  const net = compareNetworks(adaDemoNetwork());
  assert.equal(net.rows[0].id, 'baseline');
  assert.equal(net.rows[0].label, 'Baseline network');
  for (const row of net.rows.slice(1)) {
    assert.ok(row.accessibleTripsUnlockedPct >= 0);
    assert.ok(row.detourReductionM >= 0);
    assert.ok(row.barriersRemoved >= 0);
  }
});

test('profile and upgrade registries expose ids in declared order', () => {
  assert.deepEqual(Object.keys(ADA_MOBILITY_PROFILES), ['ada-wheelchair', 'ada-walker', 'ada-heat', 'ada-fastest']);
  assert.deepEqual(ADA_UPGRADES.map((u) => u.id), ['curb-ramps', 'sidewalk-gap', 'shade-corridor', 'raised-crosswalk', 'safe-routes']);
});

// ---------------------------------------------------------------------------
// Codec: remaining hostile shapes
// ---------------------------------------------------------------------------

test('decodeRoute rejects whitespace, fragment-less and empty payloads', () => {
  for (const raw of ['', '#', '#route=', 'route=abc', ' ## ', 'null']) {
    assert.equal(decodeRoute(raw).ok, false, `accepted ${JSON.stringify(raw)}`);
  }
});

test('decodeRoute rejects arrays, numbers and bare strings as payloads', () => {
  for (const payload of ['W10=', 'bnVsbA==', 'MTIz', 'InN0cmluZyI=']) {
    assert.equal(decodeRoute(`#route=${payload}`).ok, false, `accepted ${payload}`);
  }
});

test('decoded state always returns a plain object with defined endpoints', () => {
  const d = decodeRoute(encodeRoute({ from: 'Home', to: 'Park' }, { nodeIds: NODE_IDS }), { nodeIds: NODE_IDS });
  assert.equal(typeof d.state.from, 'string');
  assert.equal(typeof d.state.to, 'string');
  assert.ok(Array.isArray(d.state.upgrades));
});

// ---------------------------------------------------------------------------
// UI contract: every workbench control is present in the markup
// ---------------------------------------------------------------------------

test('ADA workbench markup carries every interactive control', () => {
  for (const id of [
    'ada-from', 'ada-to', 'ada-profile', 'ada-upgrade', 'ada-run',
    'ada-share', 'ada-share-link', 'ada-export-json', 'ada-export-csv',
    'ada-export-md', 'ada-verify-input', 'ada-verify-btn', 'ada-replay-btn',
    'ada-tamper-btn', 'ada-verify-result', 'ada-strip', 'ada-profiles',
    'ada-upgrades-table', 'selftest-run', 'selftest-list', 'selftest-count',
  ]) {
    assert.ok(HTML.includes(`id="${id}"`), `index.html missing #${id}`);
  }
});

test('app.js exposes the audit probes the headless check drives', () => {
  const APP = read('src/app.js');
  assert.match(APP, /__kr/);
  for (const probe of ['comparison', 'networks', 'brief', 'selftest']) {
    assert.match(APP, new RegExp(`${probe}:\\s*\\(\\)`), `missing __kr.ada.${probe}`);
  }
});

test('selftest suite returns an id list the panel can render', () => {
  const ids = selfTestSuite().results.map((r) => r.id);
  assert.equal(ids.length, 9);
  assert.ok(ids.includes('sha256-kat'));
  assert.ok(ids.includes('dijkstra-optimal'));
  assert.ok(ids.includes('barrier-exclusion'));
});

test('selftest results carry a human name and a detail string', () => {
  for (const r of selfTestSuite().results) {
    assert.equal(typeof r.name, 'string');
    assert.ok(r.name.length > 4);
    assert.equal(typeof r.detail, 'string');
    assert.equal(typeof r.pass, 'boolean');
  }
});

test('decodeRoute preserves upgrade order and ignores repeated entries', () => {
  const hash = encodeRoute(
    { from: 'Home', to: 'School', upgrades: ['curb-ramps', 'shade-corridor', 'curb-ramps'] },
    { nodeIds: NODE_IDS },
  );
  const d = decodeRoute(hash, { nodeIds: NODE_IDS });
  assert.equal(d.ok, true);
  assert.deepEqual(d.state.upgrades, ['curb-ramps', 'shade-corridor']);
});
