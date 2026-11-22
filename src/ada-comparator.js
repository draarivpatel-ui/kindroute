/**
 * ADA accessibility profile comparator and municipal sidewalk-upgrade
 * optimizer.
 *
 * One routing engine, four mobility profiles, one synthetic neighborhood
 * network, and five deterministic capital upgrades. The comparator answers
 * two questions for a city workbench:
 *
 *   1. For one origin-destination pair, what does the trip look like under
 *      each mobility profile (distance, overhead vs fastest, worst grade,
 *      shade cover, curb-cut barriers), and is the pair barrier-blocked for
 *      a wheelchair user?
 *   2. For the whole network, what does each candidate ADA upgrade buy in
 *      accessible trips unlocked, detour penalty removed and barriers fixed
 *      per $100k of disclosed planning-model cost?
 *
 * Profiles are passed to findAccessibleRoute as custom profile objects, so
 * the strict 5% wheelchair planning limit lives here, not in the shared
 * 8% lab profile. All dollar figures are openly declared planning-model
 * unit rates in ADA_COST_MODEL.note; they are comparison inputs, never
 * real-city budget claims. Deterministic throughout: no randomness, no
 * wall clock.
 */
import { findAccessibleRoute } from './accessible-routing.js';

/** Grid-unit to meter conversion, matching the app's 50 m grid convention. */
export const METERS_PER_UNIT = 50;

/** Strict wheelchair planning limit used across the workbench (percent grade). */
export const ADA_GRADE_LIMIT_PCT = 5;

/** Shade coverage a planting program aims for on treated corridors. */
export const SHADE_TARGET_PCT = 85;

/** Shade coverage below this reads as sun-exposed on the profile strip. */
export const SUN_EXPOSED_PCT = 30;

/**
 * The four mobility profiles compared side by side. Each is a custom
 * profile object for findAccessibleRoute. The wheelchair entry uses the
 * stricter 5% planning threshold (tighter than the shared lab's 8%); the
 * walker adds low-slope limits plus rest-bench weighting; the heat profile
 * maximizes shade; fastest is the ordinary distance-only baseline.
 */
export const ADA_MOBILITY_PROFILES = Object.freeze({
  'ada-wheelchair': Object.freeze({
    id: 'ada-wheelchair',
    label: 'Wheelchair - zero step',
    blurb: `No stairs, curb ramps required, grade at or under ${ADA_GRADE_LIMIT_PCT}%`,
    hard: Object.freeze({ maxGradePct: ADA_GRADE_LIMIT_PCT, requireCurbRamps: true, allowStairs: false }),
    weights: Object.freeze({ distance: 1, grade: 2.5, shade: 0.2, surface: 1.5, curb: 4, bench: 0.2 }),
  }),
  'ada-walker': Object.freeze({
    id: 'ada-walker',
    label: 'Walker - low slope, rest benches',
    blurb: 'No stairs, curb ramps required, grade at or under 7%, prefers benches',
    hard: Object.freeze({ maxGradePct: 7, requireCurbRamps: true, allowStairs: false }),
    weights: Object.freeze({ distance: 1, grade: 1.8, shade: 0.6, surface: 1.1, curb: 2.5, bench: 1.4 }),
  }),
  'ada-heat': Object.freeze({
    id: 'ada-heat',
    label: 'Heat-sensitive - max shade',
    blurb: 'Any surface, routes hard toward shaded pavement',
    hard: Object.freeze({ maxGradePct: Infinity, requireCurbRamps: false, allowStairs: true }),
    weights: Object.freeze({ distance: 1, grade: 0.1, shade: 3.5, surface: 0.25, curb: 0.25, bench: 0.3 }),
  }),
  'ada-fastest': Object.freeze({
    id: 'ada-fastest',
    label: 'Standard fastest',
    blurb: 'Distance only, the overhead reference every profile compares against',
    hard: Object.freeze({ maxGradePct: Infinity, requireCurbRamps: false, allowStairs: true }),
    weights: Object.freeze({ distance: 1 }),
  }),
});

/** Profile ids in stable display order. */
export const ADA_PROFILE_ORDER = Object.freeze(['ada-wheelchair', 'ada-walker', 'ada-heat', 'ada-fastest']);

export function listAdaProfiles() {
  return [...ADA_PROFILE_ORDER];
}

/**
 * Disclosed planning-model unit rates. These are round, order-of-magnitude
 * figures used to compare the five upgrade packages against each other.
 * They are never represented as a real city's budget numbers.
 */
export const ADA_COST_MODEL = Object.freeze({
  curbRampEdgeUsd: 9500,
  sidewalkRebuildPerMeterUsd: 95,
  shadeTreeUsd: 650,
  shadeTreeSpacingM: 15,
  raisedCrosswalkApsUsd: 85000,
  note: 'Planning-model unit rates for scenario comparison only: $9,500 per curb-ramp pair, $95 per rebuilt sidewalk meter, $650 per shade tree at 15 m spacing, $85,000 per raised crossing with audible signal. They are not real-city budget figures.',
});

function cloneGraph(graph) {
  return {
    nodes: graph.nodes.map((node) => ({ ...node })),
    edges: graph.edges.map((edge) => ({ ...edge })),
  };
}

const edgeLabel = (edge) => edge.name ?? `${edge.a}-${edge.b}`;

/** Length of a raw edge in meters (Euclidean fallback like the engine). */
function rawEdgeMeters(edge, nodesById) {
  if (edge.length !== undefined) return edge.length * METERS_PER_UNIT;
  const a = nodesById.get(edge.a);
  const b = nodesById.get(edge.b);
  if (!a || !b) return 0;
  return Math.hypot(a.x - b.x, a.y - b.y) * METERS_PER_UNIT;
}

function treesFor(meters, model) {
  return Math.max(1, Math.ceil(meters / model.shadeTreeSpacingM));
}

// ---------------------------------------------------------------------------
// The five deterministic municipal ADA upgrades. Each apply() returns a new
// graph plus the itemized intervention list that produced it. None of them
// ever remove an option, degrade an attribute or close a segment, which is
// what the non-worsening invariant in the test suite and self-tests checks.
// ---------------------------------------------------------------------------
export const ADA_UPGRADES = Object.freeze([
  Object.freeze({
    id: 'curb-ramps',
    label: 'Curb-ramp package',
    blurb: 'Installs a pair of directional curb ramps on every segment that lacks one.',
    apply(raw, model = ADA_COST_MODEL) {
      const graph = cloneGraph(raw);
      const interventions = [];
      for (const edge of graph.edges) {
        if ((edge.curbRamps ?? true) === false) {
          edge.curbRamps = true;
          interventions.push({
            kind: 'curb-ramp', edge: edgeLabel(edge),
            detail: 'pair of directional curb ramps', count: 1,
            unitUsd: model.curbRampEdgeUsd, costUsd: model.curbRampEdgeUsd,
          });
        }
      }
      return { graph, interventions };
    },
  }),
  Object.freeze({
    id: 'sidewalk-gap',
    label: 'Sidewalk gap repair',
    blurb: 'Rebuilds closed or missing sidewalk segments back into the network.',
    apply(raw, model = ADA_COST_MODEL) {
      const graph = cloneGraph(raw);
      const nodesById = new Map(graph.nodes.map((n) => [n.id, n]));
      const interventions = [];
      for (const edge of graph.edges) {
        if (edge.closed === true) {
          edge.closed = false;
          const meters = rawEdgeMeters(edge, nodesById);
          const costUsd = Math.round(meters * model.sidewalkRebuildPerMeterUsd);
          interventions.push({
            kind: 'sidewalk-rebuild', edge: edgeLabel(edge),
            detail: `rebuild ${Math.round(meters)} m of sidewalk`, count: Math.round(meters),
            unitUsd: model.sidewalkRebuildPerMeterUsd, costUsd,
          });
        }
      }
      return { graph, interventions };
    },
  }),
  Object.freeze({
    id: 'shade-corridor',
    label: 'Shade-tree corridor planting',
    blurb: `Plants corridor trees until every treated segment reaches about ${SHADE_TARGET_PCT}% shade cover.`,
    apply(raw, model = ADA_COST_MODEL) {
      const graph = cloneGraph(raw);
      const nodesById = new Map(graph.nodes.map((n) => [n.id, n]));
      const interventions = [];
      for (const edge of graph.edges) {
        if ((edge.shadePct ?? 0) < SHADE_TARGET_PCT && edge.closed !== true) {
          const meters = rawEdgeMeters(edge, nodesById);
          const trees = treesFor(meters, model);
          const before = edge.shadePct ?? 0;
          edge.shadePct = SHADE_TARGET_PCT;
          interventions.push({
            kind: 'shade-trees', edge: edgeLabel(edge),
            detail: `${trees} trees lift shade ${Math.round(before)}% to ${SHADE_TARGET_PCT}%`,
            count: trees, unitUsd: model.shadeTreeUsd, costUsd: trees * model.shadeTreeUsd,
          });
        }
      }
      return { graph, interventions };
    },
  }),
  Object.freeze({
    id: 'raised-crosswalk',
    label: 'Raised crosswalk + audible signal',
    blurb: 'Rebuilds marked crossings as raised tables with audible pedestrian signals and full curb cuts.',
    apply(raw, model = ADA_COST_MODEL) {
      const graph = cloneGraph(raw);
      const interventions = [];
      for (const edge of graph.edges) {
        if (edge.crossing === true && (edge.curbRamps === false || edge.audibleSignal !== true)) {
          edge.curbRamps = true;
          edge.audibleSignal = true;
          interventions.push({
            kind: 'raised-crosswalk-aps', edge: edgeLabel(edge),
            detail: 'raised table, curb cuts and audible signal', count: 1,
            unitUsd: model.raisedCrosswalkApsUsd, costUsd: model.raisedCrosswalkApsUsd,
          });
        }
      }
      return { graph, interventions };
    },
  }),
  Object.freeze({
    id: 'safe-routes',
    label: 'Safe-routes-to-school package',
    blurb: 'Applies every treatment, but only inside the flagged school corridor segments.',
    apply(raw, model = ADA_COST_MODEL) {
      const graph = cloneGraph(raw);
      const nodesById = new Map(graph.nodes.map((n) => [n.id, n]));
      const interventions = [];
      for (const edge of graph.edges) {
        if (edge.schoolCorridor !== true) continue;
        if (edge.crossing === true && (edge.curbRamps === false || edge.audibleSignal !== true)) {
          edge.curbRamps = true;
          edge.audibleSignal = true;
          interventions.push({
            kind: 'raised-crosswalk-aps', edge: edgeLabel(edge),
            detail: 'raised table, curb cuts and audible signal', count: 1,
            unitUsd: model.raisedCrosswalkApsUsd, costUsd: model.raisedCrosswalkApsUsd,
          });
        } else if ((edge.curbRamps ?? true) === false) {
          edge.curbRamps = true;
          interventions.push({
            kind: 'curb-ramp', edge: edgeLabel(edge),
            detail: 'pair of directional curb ramps', count: 1,
            unitUsd: model.curbRampEdgeUsd, costUsd: model.curbRampEdgeUsd,
          });
        }
        if (edge.closed === true) {
          edge.closed = false;
          const meters = rawEdgeMeters(edge, nodesById);
          const costUsd = Math.round(meters * model.sidewalkRebuildPerMeterUsd);
          interventions.push({
            kind: 'sidewalk-rebuild', edge: edgeLabel(edge),
            detail: `rebuild ${Math.round(meters)} m of sidewalk`, count: Math.round(meters),
            unitUsd: model.sidewalkRebuildPerMeterUsd, costUsd,
          });
        }
        if ((edge.shadePct ?? 0) < SHADE_TARGET_PCT) {
          const meters = rawEdgeMeters(edge, nodesById);
          const trees = treesFor(meters, model);
          const before = edge.shadePct ?? 0;
          edge.shadePct = SHADE_TARGET_PCT;
          interventions.push({
            kind: 'shade-trees', edge: edgeLabel(edge),
            detail: `${trees} trees lift shade ${Math.round(before)}% to ${SHADE_TARGET_PCT}%`,
            count: trees, unitUsd: model.shadeTreeUsd, costUsd: trees * model.shadeTreeUsd,
          });
        }
      }
      return { graph, interventions };
    },
  }),
]);

export function listAdaUpgrades() {
  return ADA_UPGRADES.map((u) => u.id);
}

export function getAdaUpgrade(id) {
  const upgrade = ADA_UPGRADES.find((u) => u.id === id);
  if (!upgrade) throw new TypeError(`unknown ADA upgrade "${String(id)}"`);
  return upgrade;
}

/** Apply one upgrade by id. Returns { graph, interventions, costUsd }. */
export function applyUpgrade(rawGraph, upgradeId, model = ADA_COST_MODEL) {
  const upgrade = getAdaUpgrade(upgradeId);
  const { graph, interventions } = upgrade.apply(rawGraph, model);
  return {
    graph,
    interventions,
    costUsd: interventions.reduce((sum, item) => sum + item.costUsd, 0),
  };
}

// ---------------------------------------------------------------------------
// Demo network: a deterministic synthetic neighborhood. Twelve named places,
// seventeen attributed street segments. One edge is a closed sidewalk gap,
// two lack curb ramps (one of them the school crossing), several sit above
// the strict 5% wheelchair planning grade and one whole hill stays
// barrier-blocked even after every package, which is the honest finding the
// workbench reports.
// ---------------------------------------------------------------------------
export function adaDemoNetwork() {
  return {
    nodes: [
      { id: 'Home', x: 0, y: 0 },
      { id: 'Plaza', x: 4, y: 0 },
      { id: 'Clinic', x: 8, y: 0 },
      { id: 'Hilltop', x: 12, y: 0 },
      { id: 'Library', x: 0, y: 4 },
      { id: 'Market', x: 4, y: 4 },
      { id: 'Garden', x: 8, y: 4 },
      { id: 'Summit', x: 12, y: 4 },
      { id: 'Shelter', x: 0, y: 8 },
      { id: 'Park', x: 4, y: 8 },
      { id: 'School', x: 8, y: 8 },
      { id: 'Transit', x: 12, y: 8 },
    ],
    edges: [
      { a: 'Home', b: 'Plaza', gradePct: 3, shadePct: 20, name: 'Maple Ave W' },
      { a: 'Plaza', b: 'Clinic', gradePct: 4, shadePct: 15, name: 'Maple Ave E' },
      { a: 'Clinic', b: 'Hilltop', gradePct: 9, shadePct: 10, name: 'Hill Crest' },
      { a: 'Hilltop', b: 'Summit', gradePct: 6.5, shadePct: 5, name: 'Summit Rd N' },
      { a: 'Home', b: 'Library', gradePct: 1, shadePct: 60, benches: 2, name: 'Ash Lane' },
      { a: 'Library', b: 'Shelter', gradePct: 2, shadePct: 70, benches: 2, schoolCorridor: true, name: 'Ash Lane S' },
      { a: 'Plaza', b: 'Market', gradePct: 2, shadePct: 30, curbRamps: false, name: 'Cedar St' },
      { a: 'Market', b: 'Park', gradePct: 3, shadePct: 25, schoolCorridor: true, name: 'Cedar St S' },
      { a: 'Clinic', b: 'Garden', gradePct: 5.5, shadePct: 40, name: 'Vine St' },
      { a: 'Garden', b: 'School', gradePct: 2, shadePct: 45, closed: true, schoolCorridor: true, name: 'Willow Gap' },
      { a: 'Garden', b: 'Summit', gradePct: 7, shadePct: 35, name: 'Cypress Bend' },
      { a: 'Library', b: 'Market', gradePct: 2, shadePct: 50, name: 'Palm Row W' },
      { a: 'Market', b: 'Garden', gradePct: 2.5, shadePct: 55, name: 'Palm Row E' },
      { a: 'Shelter', b: 'Park', gradePct: 1, shadePct: 80, benches: 3, schoolCorridor: true, name: 'Juniper Way' },
      { a: 'Park', b: 'School', gradePct: 2, shadePct: 40, curbRamps: false, crossing: true, schoolCorridor: true, name: 'School Crossing' },
      { a: 'School', b: 'Transit', gradePct: 3, shadePct: 60, schoolCorridor: true, name: 'Foxglove Ct' },
      { a: 'Summit', b: 'Transit', gradePct: 4, shadePct: 10, name: 'Summit Rd S' },
    ],
  };
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------
const round1 = (v) => Math.round(v * 10) / 10;
const round2 = (v) => Math.round(v * 100) / 100;

/** Hard-limit violations on a raw (unnormalized) edge under the given limits. */
export function rawBlockedReasons(edge, hard) {
  const reasons = [];
  const grade = edge.gradePct ?? 0;
  const curb = edge.curbRamps ?? true;
  const surface = edge.surface ?? 'paved';
  if (!(grade <= hard.maxGradePct + 1e-9)) reasons.push('grade-exceeds-limit');
  if (hard.requireCurbRamps && !curb) reasons.push('missing-curb-ramp');
  if (!hard.allowStairs && surface === 'stairs') reasons.push('stairs-not-allowed');
  if (edge.closed === true) reasons.push('segment-closed');
  return reasons;
}

/** Edges that stop being hard-blocked for a profile between two raw graphs. */
function barriersRemoved(beforeEdges, afterEdges, hard) {
  let removed = 0;
  afterEdges.forEach((after, i) => {
    const before = beforeEdges[i];
    if (!before) return;
    if (rawBlockedReasons(before, hard).length > 0 && rawBlockedReasons(after, hard).length === 0) {
      removed += 1;
    }
  });
  return removed;
}

/** Per-route accessibility metrics extracted from a findAccessibleRoute result. */
export function routeAccessMetrics(result) {
  const edges = result.edges ?? [];
  const hasPath = result.status === 'optimal' || result.status === 'relaxed' || result.status === 'trivial';
  const lengthUnits = result.totalLength ?? 0;
  const distanceM = hasPath ? round1(lengthUnits * METERS_PER_UNIT) : null;
  const maxGradePct = edges.length ? round1(Math.max(...edges.map((e) => e.gradePct))) : (hasPath ? 0 : null);
  const shadePct = edges.length
    ? round1(edges.reduce((sum, e) => sum + e.shadePct * e.length, 0) / Math.max(lengthUnits, 1e-9))
    : null;
  const curbBarriers = edges.filter((e) => e.curbRamps === false).length;
  const stairsCount = edges.filter((e) => e.surface === 'stairs').length;
  const closedCount = edges.filter((e) => e.closed === true).length;
  const benches = edges.reduce((sum, e) => sum + (e.benches ?? 0), 0);
  const benchesPerKm = hasPath && lengthUnits > 0 ? round2(benches / (lengthUnits * METERS_PER_UNIT / 1000)) : null;
  const violatingEdges = edges.filter((e) => (e.violations?.length ?? 0) > 0).length;
  return {
    status: result.status,
    hasPath,
    compliant: result.status === 'optimal' || result.status === 'trivial',
    blocked: result.status === 'unreachable',
    relaxedConstraints: (result.relaxedConstraints ?? []).slice(),
    distanceM,
    maxGradePct,
    shadePct,
    curbBarriers,
    stairsCount,
    closedCount,
    benchesPerKm,
    violatingEdges,
    edgeCount: edges.length,
    path: (result.path ?? []).slice(),
    cost: result.cost,
    result,
  };
}

function runProfile(graph, profileId, from, to) {
  const profile = ADA_MOBILITY_PROFILES[profileId];
  if (!profile) throw new TypeError(`unknown ADA profile "${String(profileId)}"`);
  const result = findAccessibleRoute(graph, from, to, { profile });
  return routeAccessMetrics(result);
}

/**
 * Compare one origin-destination trip across every mobility profile.
 * Returns rows in ADA_PROFILE_ORDER with distance, overhead vs the fastest
 * route, worst grade, shade cover, curb barriers, bench density and the
 * wheelchair barrier-blocked verdict for the pair.
 */
export function compareProfiles(graphInput, fromId, toId, options = {}) {
  const profileIds = options.profileIds ?? ADA_PROFILE_ORDER;
  const rows = profileIds.map((profileId) => {
    const profile = ADA_MOBILITY_PROFILES[profileId];
    if (!profile) throw new TypeError(`unknown ADA profile "${String(profileId)}"`);
    const metrics = runProfile(graphInput, profileId, fromId, toId);
    return { profileId, label: profile.label, blurb: profile.blurb, ...metrics };
  });
  const fastest = rows.find((r) => r.profileId === 'ada-fastest') ?? rows[rows.length - 1];
  for (const row of rows) {
    row.detourM = row.distanceM !== null && fastest.distanceM !== null
      ? round1(row.distanceM - fastest.distanceM)
      : null;
  }
  const wheelchair = rows.find((r) => r.profileId === 'ada-wheelchair') ?? rows[0];
  const blockedKinds = new Set();
  if (!wheelchair.compliant) {
    for (const edge of wheelchair.result.edges ?? []) {
      for (const reason of edge.violations ?? []) blockedKinds.add(reason);
    }
    // On an unreachable result there is no path to inspect, so fall back to
    // the solver's frontier diagnostic counts of each hard-limit kind.
    const counts = wheelchair.result.diagnostics?.blockedEdges;
    if (counts) {
      if (counts.grade > 0) blockedKinds.add('grade-exceeds-limit');
      if (counts.curb > 0) blockedKinds.add('missing-curb-ramp');
      if (counts.stairs > 0) blockedKinds.add('stairs-not-allowed');
      if (counts.closed > 0) blockedKinds.add('segment-closed');
    }
  }
  return {
    from: fromId,
    to: toId,
    rows,
    wheelchair,
    wheelchairBlocked: !wheelchair.compliant,
    wheelchairUnreachable: wheelchair.status === 'unreachable',
    blockedReasons: [...blockedKinds].sort(),
    fastestM: fastest.distanceM,
    verdict: wheelchair.status === 'trivial'
      ? 'Same origin and destination.'
      : wheelchair.compliant
        ? 'A fully compliant wheelchair route exists.'
        : wheelchair.status === 'relaxed'
          ? 'No compliant wheelchair route: the best available path still violates hard limits.'
          : 'Barrier-blocked for wheelchair users: no route exists at any relaxation level.',
  };
}

// ---------------------------------------------------------------------------
// Network-wide comparison: baseline plus every upgrade over a set of trips.
// ---------------------------------------------------------------------------

/** Default trip set: every unordered pair of node ids, input order, capped at 16 nodes. */
export function defaultTrips(graphInput) {
  const ids = graphInput.nodes.slice(0, 16).map((n) => n.id);
  const trips = [];
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) trips.push([ids[i], ids[j]]);
  }
  return trips;
}

function profileNetworkStats(graph, profileId, trips, detourPoolIds) {
  const profile = ADA_MOBILITY_PROFILES[profileId];
  let compliant = 0;
  let routable = 0;
  let detourSum = 0;
  let detourCount = 0;
  let shadeSum = 0;
  let shadeCount = 0;
  let benchSum = 0;
  let benchCount = 0;
  const byTrip = new Map();
  for (const [from, to] of trips) {
    const fastest = runProfile(graph, 'ada-fastest', from, to);
    const metrics = runProfile(graph, profileId, from, to);
    byTrip.set(`${from}>${to}`, metrics);
    if (metrics.compliant) compliant += 1;
    if (metrics.hasPath) {
      routable += 1;
      if (metrics.shadePct !== null) { shadeSum += metrics.shadePct; shadeCount += 1; }
      if (metrics.benchesPerKm !== null) { benchSum += metrics.benchesPerKm; benchCount += 1; }
    }
    if (detourPoolIds.has(`${from}>${to}`) && metrics.hasPath && fastest.distanceM !== null && metrics.distanceM !== null) {
      detourSum += metrics.distanceM - fastest.distanceM;
      detourCount += 1;
    }
  }
  return {
    profileId,
    label: profile.label,
    totalTrips: trips.length,
    compliantTrips: compliant,
    compliantPct: trips.length ? round2((compliant / trips.length) * 100) : 0,
    routableTrips: routable,
    meanDetourM: detourCount ? round1(detourSum / detourCount) : 0,
    detourPool: detourCount,
    meanShadePct: shadeCount ? round1(shadeSum / shadeCount) : null,
    meanBenchesPerKm: benchCount ? round2(benchSum / benchCount) : null,
    byTrip,
  };
}

function evaluateNetwork(graph, trips, detourPoolIds) {
  const profiles = {};
  for (const profileId of ADA_PROFILE_ORDER) {
    profiles[profileId] = profileNetworkStats(graph, profileId, trips, detourPoolIds);
  }
  return profiles;
}

/**
 * Compare the baseline network against every ADA upgrade package.
 *
 * Each row reports the package cost (disclosed planning-model rates), the
 * barriers it removes under the strict wheelchair limits, accessible trips
 * unlocked in percentage points, mean wheelchair detour reduction in meters
 * over the trips that were routable in the baseline, the heat-profile shade
 * gain, barriers removed per $100k and a deterministic verdict label.
 */
export function compareNetworks(graphInput, options = {}) {
  const trips = options.trips ?? defaultTrips(graphInput);
  const model = options.costModel ?? ADA_COST_MODEL;
  const wcHard = ADA_MOBILITY_PROFILES['ada-wheelchair'].hard;

  // The detour pool is the set of trips with a *compliant* wheelchair path
  // in the baseline. A relaxed baseline path can shortcut through a barrier
  // a compliant route cannot, so comparing against it would make an upgrade
  // that restores compliance look like it lengthened the trip. Compliant
  // trips stay compliant under every upgrade, so the baseline pool is the
  // honest common denominator for the mean-detour comparison.
  const baselinePool = new Set();
  for (const [from, to] of trips) {
    const metrics = runProfile(graphInput, 'ada-wheelchair', from, to);
    if (metrics.compliant) baselinePool.add(`${from}>${to}`);
  }

  const rows = [];
  const baseline = {
    id: 'baseline',
    label: 'Baseline network',
    costUsd: 0,
    interventions: [],
    barriersRemoved: 0,
    barriersPer100k: null,
    accessibleTripsUnlockedPct: 0,
    detourReductionM: 0,
    shadeGainPct: 0,
    profiles: evaluateNetwork(graphInput, trips, baselinePool),
    verdict: 'Baseline network',
  };
  rows.push(baseline);

  for (const upgrade of ADA_UPGRADES) {
    const { graph, interventions } = upgrade.apply(graphInput, model);
    const costUsd = interventions.reduce((sum, item) => sum + item.costUsd, 0);
    const removed = barriersRemoved(graphInput.edges, graph.edges, wcHard);
    const profiles = evaluateNetwork(graph, trips, baselinePool);
    const unlockedPct = round2(profiles['ada-wheelchair'].compliantPct - baseline.profiles['ada-wheelchair'].compliantPct);
    const detourReduction = round1(baseline.profiles['ada-wheelchair'].meanDetourM - profiles['ada-wheelchair'].meanDetourM);
    const shadeGain = profiles['ada-heat'].meanShadePct !== null && baseline.profiles['ada-heat'].meanShadePct !== null
      ? round1(profiles['ada-heat'].meanShadePct - baseline.profiles['ada-heat'].meanShadePct)
      : null;
    rows.push({
      id: upgrade.id,
      label: upgrade.label,
      blurb: upgrade.blurb,
      costUsd,
      interventions,
      barriersRemoved: removed,
      barriersPer100k: costUsd > 0 ? round2(removed / (costUsd / 100000)) : null,
      accessibleTripsUnlockedPct: unlockedPct,
      detourReductionM: detourReduction,
      shadeGainPct: shadeGain,
      profiles,
      verdict: '',
    });
  }

  // Deterministic verdict labels: the strongest unlock and the best value
  // per $100k are flagged; a package that only moves shade is marked as
  // shade equity, and a zero-effect row says so honestly.
  const upgrades = rows.slice(1);
  const maxUnlocked = Math.max(...upgrades.map((r) => r.accessibleTripsUnlockedPct));
  const per100kValues = upgrades.filter((r) => r.barriersPer100k !== null).map((r) => r.barriersPer100k);
  const maxPer100k = per100kValues.length ? Math.max(...per100kValues) : null;
  for (const row of upgrades) {
    const flags = [];
    if (row.accessibleTripsUnlockedPct > 0 && row.accessibleTripsUnlockedPct === maxUnlocked) flags.push('most trips unlocked');
    if (maxPer100k !== null && row.barriersPer100k === maxPer100k && row.barriersRemoved > 0) flags.push('best value per $100k');
    if (!flags.length && row.accessibleTripsUnlockedPct === 0 && row.barriersRemoved === 0 && (row.shadeGainPct ?? 0) > 0) {
      flags.push('shade equity only');
    }
    if (!flags.length && row.accessibleTripsUnlockedPct === 0 && row.barriersRemoved === 0) flags.push('no measured change');
    row.verdict = flags.join(' + ');
  }

  return {
    trips: trips.map(([a, b]) => [a, b]),
    totalTrips: trips.length,
    baselineDetourPool: baselinePool.size,
    rows,
    costModel: model,
  };
}

export default {
  METERS_PER_UNIT, ADA_GRADE_LIMIT_PCT, SHADE_TARGET_PCT, SUN_EXPOSED_PCT,
  ADA_MOBILITY_PROFILES, ADA_PROFILE_ORDER, listAdaProfiles,
  ADA_COST_MODEL, ADA_UPGRADES, listAdaUpgrades, getAdaUpgrade, applyUpgrade,
  adaDemoNetwork, rawBlockedReasons, routeAccessMetrics,
  compareProfiles, compareNetworks, defaultTrips,
};
