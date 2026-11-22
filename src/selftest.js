/**
 * In-page self-test runner. A compact suite that proves the workbench's
 * core invariants live in the browser: Dijkstra optimality against a
 * brute-force enumeration of every simple path, the wheelchair
 * barrier-exclusion hard invariant (zero stairs, missing curb ramps or
 * closed segments on a compliant route), the ADA upgrade non-worsening
 * invariant, CSV formula-injection escaping, signed-brief tamper
 * detection, the route bookmark codec, comparator consistency and the
 * FIPS 180-4 SHA-256 known-answer vectors. Zero dependencies; every check
 * runs the real shipped code paths.
 */
import {
  normalizeGraph, findAccessibleRoute, edgeCost, edgeBlockedReasons,
} from './accessible-routing.js';
import {
  compareProfiles, compareNetworks, applyUpgrade, adaDemoNetwork,
  ADA_MOBILITY_PROFILES, listAdaUpgrades, defaultTrips,
} from './ada-comparator.js';
import { sha256HexSync, sha256Bytes } from './sha256.js';
import {
  buildAdaBrief, signAdaBrief, verifyAdaBrief, replayAdaBrief, adaBriefJson,
} from './ada-brief.js';
import { encodeRoute, decodeRoute } from './routecodec.js';
import { csvCell, stableStringify, proofFingerprint } from './route-proof.js';
import { mulberry32 } from './scenarios.js';

const SHA256_KAT = [
  ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
];

function checkSha256() {
  const fails = SHA256_KAT.filter(([msg, hex]) => sha256HexSync(msg) !== hex);
  const millionA = sha256Bytes(new Uint8Array(1e6).fill(97))
    .map((b) => b.toString(16).padStart(2, '0')).join('') === 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0';
  const pass = fails.length === 0 && millionA;
  return { pass, detail: pass ? 'all FIPS 180-4 vectors match, including the 1,000,000 x "a" vector' : `${fails.length} vector(s) mismatched` };
}

/** Seeded attributed street graph, same recipe as the node test suite. */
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
        gradePct: Math.floor(rng() * 18),
        shadePct: Math.floor(rng() * 100),
        curbRamps: rng() > 0.2,
        surface: rng() < 0.08 ? 'stairs' : (rng() < 0.25 ? 'gravel' : 'paved'),
      });
    }
  }
  return { nodes, edges };
}

/** Exact baseline: minimum weighted cost over all simple source-to-target paths. */
function bruteForceBestPath(graph, sourceIdx, targetIdx, usable, weights) {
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

function checkDijkstra() {
  let checked = 0;
  for (let seed = 11; seed <= 16; seed += 1) {
    const raw = seededGraph(seed);
    const graph = normalizeGraph(raw);
    const n = graph.nodes.length;
    for (const [s, t] of [[0, n - 1], [1, n - 2], [n - 1, 0]]) {
      for (const profileId of ['fastest', 'ada-wheelchair']) {
        const profile = profileId === 'fastest' ? 'fastest' : ADA_MOBILITY_PROFILES['ada-wheelchair'];
        const result = findAccessibleRoute(raw, `n${s}`, `n${t}`, { profile });
        const resolved = profileId === 'fastest' ? 'fastest' : ADA_MOBILITY_PROFILES['ada-wheelchair'];
        const weights = resolved === 'fastest' ? { distance: 1, grade: 0, shade: 0, surface: 0, curb: 0, bench: 0 } : resolved.weights;
        const hard = resolved === 'fastest'
          ? { maxGradePct: Infinity, requireCurbRamps: false, allowStairs: true }
          : resolved.hard;
        const best = bruteForceBestPath(graph, s, t, (e) => edgeBlockedReasons(e, hard).length === 0, weights);
        if (Number.isFinite(best)) {
          // Both sides sum the same edge costs in different orders, so the
          // comparison uses a float-ordering tolerance, not exact equality.
          if (Math.abs(result.cost - best) > 1e-4) return { pass: false, detail: `seed ${seed} n${s}->n${t} ${profileId}: solver ${result.cost} vs brute ${best}` };
          checked += 1;
        }
      }
    }
  }
  return { pass: checked > 0, detail: `${checked} solver results match brute-force minimum over every simple path` };
}

function checkBarrierExclusion() {
  const hard = ADA_MOBILITY_PROFILES['ada-wheelchair'].hard;
  let routes = 0;
  let violating = 0;
  for (let seed = 21; seed <= 30; seed += 1) {
    const raw = seededGraph(seed, 7, 0.55);
    const n = raw.nodes.length;
    for (const [s, t] of [[0, n - 1], [n - 1, 0], [1, n - 2]]) {
      const result = findAccessibleRoute(raw, `n${s}`, `n${t}`, { profile: ADA_MOBILITY_PROFILES['ada-wheelchair'] });
      if (result.status === 'optimal') {
        routes += 1;
        for (const edge of result.edges) {
          if (edgeBlockedReasons(edge, hard).length > 0) violating += 1;
        }
      }
      // Hard invariant: a compliant route never touches a violating edge,
      // a stair surface or a closed segment, no matter the seed.
      if (result.status === 'optimal') {
        for (const edge of result.edges) {
          if (edge.surface === 'stairs' || edge.closed === true || edge.curbRamps === false || edge.gradePct > hard.maxGradePct + 1e-9) {
            return { pass: false, detail: `seed ${seed}: compliant route touches a barrier edge (${edge.name})` };
          }
        }
      }
    }
  }
  return { pass: routes > 0 && violating === 0, detail: `${routes} compliant wheelchair routes carry zero barrier edges across 10 seeded graphs` };
}

function checkNonWorsening() {
  const net = adaDemoNetwork();
  const trips = defaultTrips(net).slice(0, 20);
  const wc = ADA_MOBILITY_PROFILES['ada-wheelchair'];
  const compliant = (r) => r.status === 'optimal' || r.status === 'trivial';
  const hasPath = (r) => compliant(r) || r.status === 'relaxed';
  const base = new Map();
  for (const [a, b] of trips) {
    base.set(`${a}>${b}`, findAccessibleRoute(net, a, b, { profile: wc }));
  }
  for (const id of listAdaUpgrades()) {
    const { graph } = applyUpgrade(net, id);
    for (const [a, b] of trips) {
      const key = `${a}>${b}`;
      const before = base.get(key);
      const after = findAccessibleRoute(graph, a, b, { profile: wc });
      // 1. A compliant trip never loses compliance.
      if (compliant(before) && !compliant(after)) {
        return { pass: false, detail: `${id} broke a compliant trip on ${key}` };
      }
      // 2. A trip compliant in both states never gets a costlier route.
      if (compliant(before) && compliant(after) && after.cost > before.cost + 1e-6) {
        return { pass: false, detail: `${id} raised compliant cost on ${key}: ${before.cost} -> ${after.cost}` };
      }
      // 3. Routability never shrinks.
      if (hasPath(before) && !hasPath(after)) {
        return { pass: false, detail: `${id} lost a route on ${key}` };
      }
      // 4. Still-non-compliant trips never need deeper relaxation.
      if (!compliant(after) && after.relaxedConstraints.length > before.relaxedConstraints.length) {
        return { pass: false, detail: `${id} deepened relaxation on ${key}` };
      }
    }
  }
  return { pass: true, detail: `${listAdaUpgrades().length} upgrades keep every compliant trip compliant, never raise compliant cost and never deepen relaxation over ${trips.length} trips` };
}

function checkCsv() {
  const cases = [['=1+1', "'=1+1"], ['+x', "'+x"], ['-10', "'-10"], ['@cmd', "'@cmd"], ['\t=2', "'\t=2"]];
  const escaped = cases.every(([input, want]) => csvCell(input) === want);
  const numeric = csvCell(-10) === '-10' && csvCell(2.5) === '2.5';
  const quoted = csvCell('a,b') === '"a,b"' && csvCell('say "hi"') === '"say ""hi"""';
  const pass = escaped && numeric && quoted;
  return { pass, detail: pass ? 'formula prefixes neutralized, quoting doubles quotes, numbers stay numeric' : 'CSV escaping failed' };
}

function checkTamper() {
  const brief = signAdaBrief(buildAdaBrief(adaDemoNetwork(), 'Home', 'School'));
  const intact = verifyAdaBrief(brief);
  const tampered = JSON.parse(adaBriefJson(brief));
  tampered.networkAudit.upgrades[0].costUsd += 1;
  const broken = verifyAdaBrief(tampered);
  const replay = replayAdaBrief(brief);
  const pass = intact.ok && !broken.ok && replay.ok;
  return {
    pass,
    detail: pass
      ? `intact brief verifies (sha256 ${brief.signature.sha256.slice(0, 12)}...), a $1 cost edit detected, ${replay.checks.length} figures replay`
      : 'tamper detection or replay failed',
  };
}

function checkRouteCodec() {
  const nodeIds = adaDemoNetwork().nodes.map((n) => n.id);
  const state = { from: 'Home', to: 'School', profile: 'ada-wheelchair', upgrades: ['curb-ramps', 'safe-routes'] };
  const round = decodeRoute(encodeRoute(state, { nodeIds }), { nodeIds });
  const hostile = ['#route=', '#route=!!!!', '#route=AAAA', '#route=' + 'A'.repeat(5000)];
  const rejected = hostile.every((h) => decodeRoute(h, { nodeIds }).ok === false);
  const ghost = decodeRoute(`#route=${b64('{"v":1,"f":"Ghost","t":"School"}')}`, { nodeIds });
  const badProfile = decodeRoute(`#route=${b64('{"v":1,"f":"Home","t":"School","p":"teleport"}')}`, { nodeIds });
  const pass = round.ok && round.state.from === 'Home' && round.state.profile === 'ada-wheelchair'
    && round.state.upgrades.length === 2 && rejected && ghost.ok === false && badProfile.ok === false;
  return {
    pass,
    detail: pass ? 'bookmark round-trips all fields; malformed bodies, unknown places and profiles rejected' : 'route codec failed round-trip or rejection',
  };
}

function b64(text) {
  const B64C = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const bytes = new TextEncoder().encode(text);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += B64C[(triple >> 18) & 63] + B64C[(triple >> 12) & 63]
      + (i + 1 < bytes.length ? B64C[(triple >> 6) & 63] : '')
      + (i + 2 < bytes.length ? B64C[triple & 63] : '');
  }
  return out;
}

function checkComparator() {
  const networks = compareNetworks(adaDemoNetwork());
  const baseline = networks.rows[0];
  const upgrades = networks.rows.slice(1);
  const six = networks.rows.length === 6 && baseline.id === 'baseline';
  const sane = baseline.costUsd === 0 && upgrades.every((r) => r.barriersRemoved >= 0 && r.accessibleTripsUnlockedPct >= -0.005 && r.detourReductionM >= -0.05);
  const unlocks = upgrades.some((r) => r.accessibleTripsUnlockedPct > 0);
  const pass = six && sane && unlocks;
  return {
    pass,
    detail: pass
      ? `baseline ${baseline.profiles['ada-wheelchair'].compliantPct}% compliant; best package unlocks ${Math.max(...upgrades.map((r) => r.accessibleTripsUnlockedPct))} pp across ${networks.totalTrips} trips`
      : 'comparator rows failed consistency checks',
  };
}

function checkCanonical() {
  const a = stableStringify({ b: [3, { d: 1, a: 2 }], a: 'x' });
  const pass = a === '{"a":"x","b":[3,{"a":2,"d":1}]}' && proofFingerprint(a).length === 16;
  return { pass, detail: pass ? 'keys sort recursively, arrays keep order, FNV-1a-64 16 hex digits' : 'canonical JSON mismatch' };
}

/**
 * Run every check. Returns an array of { id, name, pass, detail } plus a
 * summary object; a throwing check is reported as a failure, never thrown.
 */
export function selfTestSuite() {
  const defs = [
    ['sha256-kat', 'SHA-256 FIPS 180-4 known answers', checkSha256],
    ['dijkstra-optimal', 'Dijkstra optimality vs brute force', checkDijkstra],
    ['barrier-exclusion', 'Wheelchair barrier-exclusion invariant', checkBarrierExclusion],
    ['upgrade-nonworsening', 'ADA upgrade non-worsening invariant', checkNonWorsening],
    ['csv-escape', 'CSV formula-injection escaping', checkCsv],
    ['brief-integrity', 'Signed brief tamper detection', checkTamper],
    ['route-codec', 'Route bookmark codec', checkRouteCodec],
    ['comparator', 'ADA comparator consistency', checkComparator],
    ['canonical-json', 'Canonical JSON determinism', checkCanonical],
  ];
  const results = defs.map(([id, name, fn]) => {
    try {
      const r = fn();
      return { id, name, pass: r.pass === true, detail: r.detail || '' };
    } catch (err) {
      return { id, name, pass: false, detail: `threw: ${err.message || err}` };
    }
  });
  return {
    results,
    total: results.length,
    passed: results.filter((r) => r.pass).length,
    ok: results.every((r) => r.pass),
  };
}

export default { selfTestSuite };
