/**
 * Signed ADA walkability audit brief.
 *
 * A deterministic payload: the origin-destination comparison across all
 * mobility profiles, the baseline-versus-upgrades network audit, the
 * disclosed planning-model cost rates and the network the numbers came
 * from. A pure-JS SHA-256 integrity signature plus a 64-bit FNV-1a
 * fingerprint cover the canonical JSON of every field except the signature
 * block. The signature is tamper evidence, not a digital signature: anyone
 * can recompute it, so any edit to the payload is detected. Replaying the
 * embedded network through the comparators reproduces every recorded
 * figure exactly.
 */
import { stableStringify, proofFingerprint, csvCell } from './route-proof.js';
import { sha256HexSync } from './sha256.js';
import {
  compareProfiles, compareNetworks, ADA_COST_MODEL,
  ADA_GRADE_LIMIT_PCT, SHADE_TARGET_PCT,
} from './ada-comparator.js';

export const ADA_BRIEF_VERSION = 1;
const METRIC_TOLERANCE = 1e-6;

const EDGE_FIELDS = ['name', 'length', 'gradePct', 'shadePct', 'curbRamps', 'surface', 'benches', 'closed', 'crossing', 'audibleSignal', 'schoolCorridor'];

/** Raw serializable copy of a graph (raw or normalized) for brief embedding. */
function rawNetwork(graphInput) {
  return {
    nodes: (graphInput.nodes ?? []).map((n) => ({ id: n.id, x: n.x, y: n.y })),
    edges: (graphInput.edges ?? []).map((e) => {
      const out = { a: e.a, b: e.b };
      for (const key of EDGE_FIELDS) if (e[key] !== undefined) out[key] = e[key];
      return out;
    }),
  };
}

const stripProfileRow = (row) => ({
  profileId: row.profileId,
  label: row.label,
  status: row.status,
  compliant: row.compliant,
  blocked: row.blocked,
  distanceM: row.distanceM,
  detourM: row.detourM,
  maxGradePct: row.maxGradePct,
  shadePct: row.shadePct,
  curbBarriers: row.curbBarriers,
  stairsCount: row.stairsCount,
  closedCount: row.closedCount,
  benchesPerKm: row.benchesPerKm,
  violatingEdges: row.violatingEdges,
  edgeCount: row.edgeCount,
  path: row.path.slice(),
  relaxedConstraints: row.relaxedConstraints.slice(),
});

const stripUpgradeRow = (row) => ({
  id: row.id,
  label: row.label,
  costUsd: row.costUsd,
  barriersRemoved: row.barriersRemoved,
  barriersPer100k: row.barriersPer100k,
  accessibleTripsUnlockedPct: row.accessibleTripsUnlockedPct,
  detourReductionM: row.detourReductionM,
  shadeGainPct: row.shadeGainPct,
  verdict: row.verdict,
  interventions: (row.interventions ?? []).map((item) => ({
    kind: item.kind, edge: item.edge, detail: item.detail,
    count: item.count, unitUsd: item.unitUsd, costUsd: item.costUsd,
  })),
  wheelchair: {
    compliantTrips: row.profiles['ada-wheelchair'].compliantTrips,
    compliantPct: row.profiles['ada-wheelchair'].compliantPct,
    meanDetourM: row.profiles['ada-wheelchair'].meanDetourM,
  },
  heat: { meanShadePct: row.profiles['ada-heat'].meanShadePct },
  walker: { meanBenchesPerKm: row.profiles['ada-walker'].meanBenchesPerKm },
});

/**
 * Build the unsigned brief payload for one origin-destination audit over a
 * street graph. Deterministic: no timestamps, no environment data, same
 * inputs means the same bytes out.
 */
export function buildAdaBrief(graphInput, fromId, toId, options = {}) {
  const comparison = compareProfiles(graphInput, fromId, toId, options);
  const networks = compareNetworks(graphInput, options);
  const wc = comparison.wheelchair;
  return {
    briefVersion: ADA_BRIEF_VERSION,
    tool: 'kindroute',
    brief: 'ada-walkability-audit',
    synthetic: true,
    scope: 'Synthetic neighborhood model with disclosed planning-model unit rates. Figures compare scenarios; they are not measurements, real-city budgets or an engineering certification.',
    route: { from: fromId, to: toId },
    standards: {
      wheelchairGradeLimitPct: ADA_GRADE_LIMIT_PCT,
      shadeTargetPct: SHADE_TARGET_PCT,
      meterPerGridUnit: 50,
      note: 'The wheelchair profile applies a strict 5% planning limit, tighter than the lab default of 8% used elsewhere in this app.',
    },
    odAudit: {
      verdict: comparison.verdict,
      wheelchairBlocked: comparison.wheelchairBlocked,
      wheelchairStatus: wc.status,
      blockedReasons: comparison.blockedReasons,
      fastestM: comparison.fastestM,
      profiles: comparison.rows.map(stripProfileRow),
    },
    networkAudit: {
      totalTrips: networks.totalTrips,
      baselineDetourPool: networks.baselineDetourPool,
      baseline: {
        wheelchairCompliantTrips: networks.rows[0].profiles['ada-wheelchair'].compliantTrips,
        wheelchairCompliantPct: networks.rows[0].profiles['ada-wheelchair'].compliantPct,
        wheelchairMeanDetourM: networks.rows[0].profiles['ada-wheelchair'].meanDetourM,
        heatMeanShadePct: networks.rows[0].profiles['ada-heat'].meanShadePct,
        walkerMeanBenchesPerKm: networks.rows[0].profiles['ada-walker'].meanBenchesPerKm,
      },
      upgrades: networks.rows.slice(1).map(stripUpgradeRow),
    },
    network: rawNetwork(graphInput),
    costModel: {
      curbRampEdgeUsd: ADA_COST_MODEL.curbRampEdgeUsd,
      sidewalkRebuildPerMeterUsd: ADA_COST_MODEL.sidewalkRebuildPerMeterUsd,
      shadeTreeUsd: ADA_COST_MODEL.shadeTreeUsd,
      shadeTreeSpacingM: ADA_COST_MODEL.shadeTreeSpacingM,
      raisedCrosswalkApsUsd: ADA_COST_MODEL.raisedCrosswalkApsUsd,
      note: ADA_COST_MODEL.note,
    },
    checks: {
      nodeCount: (graphInput.nodes ?? []).length,
      edgeCount: (graphInput.edges ?? []).length,
      tripsAudited: networks.totalTrips,
      upgradesEvaluated: networks.rows.length - 1,
      solver: 'multi-objective dijkstra over binary heap, deterministic tie-break',
      determinism: 'fixed synthetic network, seeded-free, no wall clock, no randomness',
    },
  };
}

/**
 * Attach the integrity signature: 64-bit FNV-1a plus pure-JS SHA-256 over
 * the canonical JSON of every field except the signature block itself.
 */
export function signAdaBrief(payload) {
  const body = { ...payload };
  delete body.signature;
  const canonical = stableStringify(body);
  return {
    ...body,
    signature: {
      algorithm: 'SHA-256',
      role: 'Tamper-evidence integrity digest, not a digital signature',
      signedFields: 'Canonical JSON of every field except this signature block',
      fnv1a64: proofFingerprint(canonical),
      sha256: sha256HexSync(canonical),
    },
  };
}

function asObject(input) {
  if (typeof input === 'string') {
    try { return JSON.parse(input); } catch { return null; }
  }
  return input;
}

/** Verify a signed brief's integrity digests. Accepts an object or JSON text. Never throws. */
export function verifyAdaBrief(input) {
  try {
    const brief = asObject(input);
    if (!brief || typeof brief !== 'object') return { ok: false, detail: 'Not a brief object' };
    if (brief.briefVersion !== ADA_BRIEF_VERSION) return { ok: false, detail: 'Unsupported brief version' };
    if (!brief.signature || typeof brief.signature !== 'object') return { ok: false, detail: 'Missing signature block' };
    const body = { ...brief };
    delete body.signature;
    const canonical = stableStringify(body);
    const expectedSha = sha256HexSync(canonical);
    const expectedFnv = proofFingerprint(canonical);
    const shaOk = brief.signature.sha256 === expectedSha;
    const fnvOk = brief.signature.fnv1a64 === expectedFnv;
    return {
      ok: shaOk && fnvOk,
      shaOk,
      fnvOk,
      expectedSha256: expectedSha,
      actualSha256: brief.signature.sha256,
      detail: shaOk && fnvOk
        ? 'Signature verified: payload is intact'
        : 'Signature mismatch: the payload was edited or corrupted',
    };
  } catch (err) {
    return { ok: false, detail: `Verification failed: ${err.message || err}` };
  }
}

/**
 * Replay a brief: rebuild the audit from the embedded network and compare
 * every recorded figure within tolerance. Never throws.
 */
export function replayAdaBrief(input) {
  try {
    const brief = asObject(input);
    if (!brief || typeof brief !== 'object' || !brief.network || !brief.route) {
      return { ok: false, detail: 'Brief lacks a network or route', checks: [] };
    }
    const { from, to } = brief.route;
    const networks = compareNetworks(brief.network);
    const comparison = compareProfiles(brief.network, from, to);
    const checks = [];
    const record = (key, actual, recorded, tol = METRIC_TOLERANCE) => {
      const ok = recorded === actual || (Number.isFinite(recorded) && Number.isFinite(actual) && Math.abs(actual - recorded) <= Math.max(tol, Math.abs(recorded) * tol));
      checks.push({ key, recorded, actual, ok });
    };
    record('od.wheelchairStatus', comparison.wheelchair.status, brief.odAudit.wheelchairStatus, 0);
    record('od.verdict', comparison.verdict, brief.odAudit.verdict, 0);
    record('od.fastestM', comparison.fastestM, brief.odAudit.fastestM);
    record('network.totalTrips', networks.totalTrips, brief.networkAudit.totalTrips, 0);
    record('network.baselineWheelchairCompliantPct', networks.rows[0].profiles['ada-wheelchair'].compliantPct, brief.networkAudit.baseline.wheelchairCompliantPct, 0.005);
    const recomputed = new Map(networks.rows.slice(1).map((r) => [r.id, r]));
    // A dropped upgrade row evades the per-row loop, so audit the count too.
    record('network.upgradeRows', networks.rows.length - 1, brief.networkAudit.upgrades.length, 0);
    for (const row of brief.networkAudit.upgrades) {
      const r = recomputed.get(row.id);
      if (!r) { checks.push({ key: `upgrade.${row.id}`, recorded: 'present', actual: 'missing', ok: false }); continue; }
      record(`upgrade.${row.id}.costUsd`, r.costUsd, row.costUsd, 0);
      record(`upgrade.${row.id}.barriersRemoved`, r.barriersRemoved, row.barriersRemoved, 0);
      record(`upgrade.${row.id}.accessibleTripsUnlockedPct`, r.accessibleTripsUnlockedPct, row.accessibleTripsUnlockedPct, 0.005);
      record(`upgrade.${row.id}.detourReductionM`, r.detourReductionM, row.detourReductionM, 0.05);
    }
    return {
      ok: checks.length > 0 && checks.every((c) => c.ok),
      checks,
      detail: checks.every((c) => c.ok)
        ? `${checks.length} recorded figures replay exactly`
        : `${checks.filter((c) => !c.ok).length} of ${checks.length} figures differ on replay`,
    };
  } catch (err) {
    return { ok: false, detail: `Replay failed: ${err.message || err}`, checks: [] };
  }
}

/** Canonical pretty JSON of a signed brief. Deterministic, trailing newline. */
export function adaBriefJson(brief) {
  return `${JSON.stringify(JSON.parse(stableStringify(brief)), null, 2)}\n`;
}

/** Formula-safe CSV of a signed brief: meta, route, profiles, upgrades, signature. */
export function adaBriefCsv(brief) {
  const lines = ['section,item,measure,value,unit'];
  const row = (section, item, measure, value, unit = '') => {
    lines.push([section, item, measure, value, unit].map(csvCell).join(','));
  };
  row('meta', 'briefVersion', 'value', brief.briefVersion);
  row('meta', 'tool', 'value', brief.tool);
  row('meta', 'brief', 'value', brief.brief);
  row('meta', 'scope', 'value', brief.scope);
  row('route', 'from', 'value', brief.route.from);
  row('route', 'to', 'value', brief.route.to);
  row('route', 'verdict', 'value', brief.odAudit.verdict);
  row('route', 'wheelchairBlocked', 'value', brief.odAudit.wheelchairBlocked);
  row('route', 'blockedReasons', 'value', brief.odAudit.blockedReasons.join('|'));
  for (const p of brief.odAudit.profiles) {
    row('profile', p.profileId, 'status', p.status);
    row('profile', p.profileId, 'distanceM', p.distanceM ?? '', 'm');
    row('profile', p.profileId, 'detourM', p.detourM ?? '', 'm');
    row('profile', p.profileId, 'maxGradePct', p.maxGradePct ?? '', '%');
    row('profile', p.profileId, 'shadePct', p.shadePct ?? '', '%');
    row('profile', p.profileId, 'curbBarriers', p.curbBarriers, 'edges');
    row('profile', p.profileId, 'benchesPerKm', p.benchesPerKm ?? '', 'per km');
    row('profile', p.profileId, 'path', p.path.join(' > '));
  }
  row('network', 'totalTrips', 'value', brief.networkAudit.totalTrips);
  row('network', 'baselineWheelchairCompliantPct', 'value', brief.networkAudit.baseline.wheelchairCompliantPct, '%');
  for (const u of brief.networkAudit.upgrades) {
    row('upgrade', u.id, 'label', u.label);
    row('upgrade', u.id, 'costUsd', u.costUsd, 'USD');
    row('upgrade', u.id, 'barriersRemoved', u.barriersRemoved, 'edges');
    row('upgrade', u.id, 'barriersPer100k', u.barriersPer100k ?? '', 'per $100k');
    row('upgrade', u.id, 'accessibleTripsUnlockedPct', u.accessibleTripsUnlockedPct, 'pp');
    row('upgrade', u.id, 'detourReductionM', u.detourReductionM, 'm');
    row('upgrade', u.id, 'shadeGainPct', u.shadeGainPct ?? '', '%');
    row('upgrade', u.id, 'verdict', u.verdict);
    for (const i of u.interventions) {
      row('intervention', u.id, `${i.kind} @ ${i.edge}`, `${i.detail} (${i.count} x $${i.unitUsd})`, `$${i.costUsd}`);
    }
  }
  row('signature', 'algorithm', 'value', brief.signature.algorithm);
  row('signature', 'role', 'value', brief.signature.role);
  row('signature', 'fnv1a64', 'value', brief.signature.fnv1a64);
  row('signature', 'sha256', 'value', brief.signature.sha256);
  return `${lines.join('\r\n')}\r\n`;
}

/** Markdown rendering of a signed brief for reports and submissions. */
export function adaBriefMarkdown(brief) {
  const f = (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : 'n/a');
  const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
  const lines = [
    '# KindRoute ADA Walkability Audit Brief',
    '',
    brief.scope,
    '',
    `## Trip audit: ${brief.route.from} to ${brief.route.to}`,
    '',
    `- Verdict: ${brief.odAudit.verdict}`,
    `- Wheelchair status: ${brief.odAudit.wheelchairStatus} (${brief.odAudit.wheelchairBlocked ? 'barrier-blocked' : 'compliant'})`,
    ...(brief.odAudit.blockedReasons.length ? [`- Barrier kinds: ${brief.odAudit.blockedReasons.join(', ')}`] : []),
    '',
    '| Profile | Status | Distance | Overhead | Max grade | Shade | Curb barriers | Benches/km |',
    '|---|---|---|---|---|---|---|---|',
    ...brief.odAudit.profiles.map((p) => `| ${p.label} | ${p.status} | ${f(p.distanceM, 0)} m | ${f(p.detourM, 0)} m | ${f(p.maxGradePct)}% | ${f(p.shadePct)}% | ${p.curbBarriers} | ${f(p.benchesPerKm, 2)} |`),
    '',
    '## Municipal upgrade audit',
    '',
    `Synthetic trips audited: ${brief.networkAudit.totalTrips}. Baseline wheelchair-compliant: ${f(brief.networkAudit.baseline.wheelchairCompliantPct, 2)}%.`,
    '',
    '| Package | Est. cost | Trips unlocked | Detour reduction | Barriers removed | Barriers per $100k | Verdict |',
    '|---|---|---|---|---|---|---|',
    `| Baseline network | - | - | - | - | - | ${f(brief.networkAudit.baseline.wheelchairCompliantPct, 2)}% compliant |`,
    ...brief.networkAudit.upgrades.map((u) => `| ${u.label} | ${usd(u.costUsd)} | +${f(u.accessibleTripsUnlockedPct, 2)} pp | ${f(u.detourReductionM)} m | ${u.barriersRemoved} | ${u.barriersPer100k === null ? 'n/a' : f(u.barriersPer100k, 2)} | ${u.verdict || '-'} |`),
    '',
    '## Cost model disclosure',
    '',
    brief.costModel.note,
    '',
    '## Integrity signature',
    '',
    `- Algorithm: ${brief.signature.algorithm} (${brief.signature.role})`,
    `- Signed fields: ${brief.signature.signedFields}`,
    `- FNV-1a-64: \`${brief.signature.fnv1a64}\``,
    `- SHA-256: \`${brief.signature.sha256}\``,
    '',
    'Generated offline by KindRoute. Synthetic neighborhood model only.',
  ];
  return `${lines.join('\n')}\n`;
}

export default {
  ADA_BRIEF_VERSION, buildAdaBrief, signAdaBrief, verifyAdaBrief, replayAdaBrief,
  adaBriefJson, adaBriefCsv, adaBriefMarkdown,
};
