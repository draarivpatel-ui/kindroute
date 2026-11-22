/**
 * Integrity coverage: the pure-JS SHA-256 implementation against the FIPS
 * 180-4 known answers, the signed ADA walkability brief (build, sign,
 * verify, tamper detection, replay, JSON/CSV/Markdown serializations and
 * their CSV formula-injection safety), the #route= bookmark codec under
 * hostile input, and the in-page self-test suite contract.
 * Run with: node --test tests/*.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { sha256HexSync, sha256Bytes } from '../src/sha256.js';
import {
  buildAdaBrief, signAdaBrief, verifyAdaBrief, replayAdaBrief,
  adaBriefJson, adaBriefCsv, adaBriefMarkdown, ADA_BRIEF_VERSION,
} from '../src/ada-brief.js';
import { encodeRoute, decodeRoute } from '../src/routecodec.js';
import { selfTestSuite } from '../src/selftest.js';
import { adaDemoNetwork, compareProfiles } from '../src/ada-comparator.js';
import { csvCell, stableStringify, proofFingerprint } from '../src/route-proof.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const HTML = read('index.html');
const APP = read('src/app.js');

const NODE_IDS = adaDemoNetwork().nodes.map((n) => n.id);
const hex = (bytes) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
const signed = () => signAdaBrief(buildAdaBrief(adaDemoNetwork(), 'Home', 'School'));

// ---------------------------------------------------------------------------
// SHA-256: FIPS 180-4 known-answer vectors and implementation properties
// ---------------------------------------------------------------------------

test('SHA-256 of the empty string matches FIPS 180-4', () => {
  assert.equal(sha256HexSync(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('SHA-256 of "abc" matches FIPS 180-4', () => {
  assert.equal(sha256HexSync('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('SHA-256 of the 56-byte vector matches FIPS 180-4', () => {
  assert.equal(
    sha256HexSync('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
  );
});

test('SHA-256 of the 112-byte vector matches FIPS 180-4', () => {
  assert.equal(
    sha256HexSync('abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu'),
    'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1',
  );
});

test('SHA-256 of one million "a" matches FIPS 180-4', () => {
  assert.equal(
    hex(sha256Bytes(new Uint8Array(1e6).fill(97))),
    'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
  );
});

test('sha256HexSync returns 64 lowercase hex chars and sha256Bytes 32 bytes', () => {
  assert.match(sha256HexSync('kindroute'), /^[0-9a-f]{64}$/);
  assert.equal(sha256Bytes(new Uint8Array([1, 2, 3])).length, 32);
});

test('sha256HexSync agrees with sha256Bytes on the same UTF-8 bytes', () => {
  for (const text of ['hello', 'cafe\u0301', 's\u00f8l', 'x'.repeat(500), '\u{1f600}emoji']) {
    assert.equal(sha256HexSync(text), hex(sha256Bytes(new TextEncoder().encode(text))), `mismatch on ${text.slice(0, 12)}`);
  }
});

test('SHA-256 is deterministic and avalanche-sensitive', () => {
  assert.equal(sha256HexSync('same input'), sha256HexSync('same input'));
  assert.notEqual(sha256HexSync('same input'), sha256HexSync('same inpuf'));
  assert.notEqual(sha256HexSync('a'), sha256HexSync('b'));
});

test('SHA-256 handles inputs across block boundaries', () => {
  for (const len of [55, 56, 63, 64, 65, 119, 128, 1000]) {
    const digest = sha256HexSync('q'.repeat(len));
    assert.match(digest, /^[0-9a-f]{64}$/, `length ${len} failed`);
  }
});

// ---------------------------------------------------------------------------
// Brief build
// ---------------------------------------------------------------------------

test('brief carries version, honesty scope, standards, audits, network and checks', () => {
  const brief = buildAdaBrief(adaDemoNetwork(), 'Home', 'School');
  assert.equal(brief.briefVersion, ADA_BRIEF_VERSION);
  assert.equal(brief.tool, 'kindroute');
  assert.equal(brief.brief, 'ada-walkability-audit');
  assert.equal(brief.synthetic, true);
  assert.match(brief.scope, /[Ss]ynthetic/);
  assert.match(brief.scope, /planning-model/i);
  assert.equal(brief.standards.wheelchairGradeLimitPct, 5);
  assert.deepEqual(brief.route, { from: 'Home', to: 'School' });
  assert.equal(brief.odAudit.profiles.length, 4);
  assert.equal(brief.networkAudit.upgrades.length, 5);
  assert.equal(brief.network.nodes.length, 12);
  assert.equal(brief.network.edges.length, 17);
  assert.equal(brief.checks.nodeCount, 12);
  assert.equal(brief.checks.tripsAudited, 66);
});

test('brief rows are stripped to serializable metrics, no engine objects', () => {
  const brief = buildAdaBrief(adaDemoNetwork(), 'Home', 'School');
  for (const row of brief.odAudit.profiles) {
    assert.ok(!('result' in row), 'profile row leaks the engine result');
    for (const value of Object.values(row)) {
      assert.notEqual(typeof value, 'function');
      assert.notEqual(typeof value, 'undefined');
    }
  }
  for (const row of brief.networkAudit.upgrades) {
    assert.ok(!('profiles' in row), 'upgrade row leaks live profile stats');
    assert.ok(!('byTrip' in row));
    assert.ok(Array.isArray(row.interventions));
    assert.ok(row.wheelchair && typeof row.wheelchair.compliantTrips === 'number');
  }
  // The whole payload must survive a canonical JSON round trip.
  assert.deepEqual(JSON.parse(stableStringify(brief)), JSON.parse(JSON.stringify(brief)));
});

test('brief embeds the raw network with only the declared edge fields', () => {
  const brief = buildAdaBrief(adaDemoNetwork(), 'Home', 'School');
  const allowed = new Set(['a', 'b', 'name', 'length', 'gradePct', 'shadePct', 'curbRamps', 'surface', 'benches', 'closed', 'crossing', 'audibleSignal', 'schoolCorridor']);
  for (const edge of brief.network.edges) {
    for (const key of Object.keys(edge)) assert.ok(allowed.has(key), `edge leaks ${key}`);
  }
  const gap = brief.network.edges.find((e) => e.name === 'Willow Gap');
  assert.equal(gap.closed, true);
});

test('buildAdaBrief is deterministic and carries the wheelchair verdict', () => {
  assert.deepEqual(
    buildAdaBrief(adaDemoNetwork(), 'Home', 'School'),
    buildAdaBrief(adaDemoNetwork(), 'Home', 'School'),
  );
  const brief = buildAdaBrief(adaDemoNetwork(), 'Home', 'School');
  assert.equal(brief.odAudit.wheelchairBlocked, true);
  assert.equal(brief.odAudit.wheelchairStatus, 'relaxed');
  assert.ok(brief.odAudit.blockedReasons.includes('grade-exceeds-limit'));
});

test('brief cost model echoes the disclosed planning rates', () => {
  const brief = buildAdaBrief(adaDemoNetwork(), 'Home', 'School');
  assert.equal(brief.costModel.curbRampEdgeUsd, 9500);
  assert.match(brief.costModel.note, /planning-model/i);
});

// ---------------------------------------------------------------------------
// Sign + verify
// ---------------------------------------------------------------------------

test('signAdaBrief attaches a SHA-256 plus FNV-1a integrity signature', () => {
  const brief = signed();
  const sig = brief.signature;
  assert.equal(sig.algorithm, 'SHA-256');
  assert.match(sig.role, /tamper-evidence/i);
  assert.match(sig.fnv1a64, /^[0-9a-f]{16}$/);
  assert.match(sig.sha256, /^[0-9a-f]{64}$/);
  assert.match(sig.signedFields, /every field except this signature block/i);
});

test('signing is deterministic and does not mutate the payload', () => {
  const payload = buildAdaBrief(adaDemoNetwork(), 'Home', 'School');
  const before = JSON.stringify(payload);
  const a = signAdaBrief(payload);
  const b = signAdaBrief(buildAdaBrief(adaDemoNetwork(), 'Home', 'School'));
  assert.equal(JSON.stringify(payload), before, 'sign mutated the payload');
  assert.equal(a.signature.sha256, b.signature.sha256);
  assert.equal(a.signature.fnv1a64, b.signature.fnv1a64);
  // Re-signing an already signed brief yields the identical signature.
  assert.equal(signAdaBrief(a).signature.sha256, a.signature.sha256);
});

test('verifyAdaBrief accepts an intact brief as object and as JSON text', () => {
  const brief = signed();
  const asObject = verifyAdaBrief(brief);
  assert.equal(asObject.ok, true);
  assert.equal(asObject.shaOk, true);
  assert.equal(asObject.fnvOk, true);
  const asText = verifyAdaBrief(adaBriefJson(brief));
  assert.equal(asText.ok, true);
  assert.equal(asText.expectedSha256, brief.signature.sha256);
});

test('verifyAdaBrief rejects a cost figure edited by one dollar', () => {
  const brief = JSON.parse(adaBriefJson(signed()));
  brief.networkAudit.upgrades[0].costUsd += 1;
  const result = verifyAdaBrief(brief);
  assert.equal(result.ok, false);
  assert.equal(result.shaOk, false);
  assert.match(result.detail, /mismatch|edited|corrupted/i);
});

test('verifyAdaBrief rejects edits deep inside a profile row', () => {
  const brief = JSON.parse(adaBriefJson(signed()));
  brief.odAudit.profiles[0].distanceM += 25;
  assert.equal(verifyAdaBrief(brief).ok, false);
});

test('verifyAdaBrief rejects a swapped route path', () => {
  const brief = JSON.parse(adaBriefJson(signed()));
  brief.odAudit.profiles[0].path = ['Home', 'Transit'];
  assert.equal(verifyAdaBrief(brief).ok, false);
});

test('verifyAdaBrief rejects a corrupted or missing signature block', () => {
  const brief = JSON.parse(adaBriefJson(signed()));
  brief.signature.sha256 = `0${brief.signature.sha256.slice(1)}`;
  assert.equal(verifyAdaBrief(brief).ok, false);
  delete brief.signature;
  const result = verifyAdaBrief(brief);
  assert.equal(result.ok, false);
  assert.match(result.detail, /signature/i);
});

test('verifyAdaBrief rejects added fields, wrong versions and non-briefs', () => {
  const brief = JSON.parse(adaBriefJson(signed()));
  brief.extraField = 'injected';
  assert.equal(verifyAdaBrief(brief).ok, false);
  const wrongVersion = JSON.parse(adaBriefJson(signed()));
  wrongVersion.briefVersion = 99;
  assert.equal(verifyAdaBrief(wrongVersion).ok, false);
  for (const junk of [null, 42, 'not json', '{bad', [], [1, 2], {}]) {
    const result = verifyAdaBrief(junk);
    assert.equal(result.ok, false, `junk input ${String(junk).slice(0, 16)} passed`);
  }
});

test('verifyAdaBrief reports which digest failed', () => {
  const brief = JSON.parse(adaBriefJson(signed()));
  brief.checks.nodeCount = 999;
  const result = verifyAdaBrief(brief);
  assert.equal(result.shaOk, false);
  assert.equal(result.fnvOk, false);
  assert.equal(result.actualSha256, brief.signature.sha256);
  assert.notEqual(result.expectedSha256, brief.signature.sha256);
});

// ---------------------------------------------------------------------------
// Replay
// ---------------------------------------------------------------------------

test('replayAdaBrief re-derives every recorded figure from the embedded network', () => {
  const brief = signed();
  const result = replayAdaBrief(brief);
  assert.equal(result.ok, true, result.detail);
  assert.ok(result.checks.length >= 20);
  assert.ok(result.checks.every((c) => c.ok));
  assert.match(result.detail, /replay exactly/);
});

test('replayAdaBrief detects a doctored figure the signature check also catches', () => {
  const brief = JSON.parse(adaBriefJson(signed()));
  brief.networkAudit.upgrades[0].accessibleTripsUnlockedPct = 99;
  const result = replayAdaBrief(brief);
  assert.equal(result.ok, false);
  assert.ok(result.checks.some((c) => !c.ok));
});

test('replayAdaBrief fails gracefully without a network or route', () => {
  const brief = JSON.parse(adaBriefJson(signed()));
  delete brief.network;
  const result = replayAdaBrief(brief);
  assert.equal(result.ok, false);
  assert.match(result.detail, /lacks a network or route/);
  assert.equal(replayAdaBrief('junk').ok, false);
});

// ---------------------------------------------------------------------------
// Serializations
// ---------------------------------------------------------------------------

test('adaBriefJson is canonical, pretty-printed and re-verifiable', () => {
  const brief = signed();
  const json = adaBriefJson(brief);
  assert.ok(json.endsWith('\n'));
  assert.match(json, /^\{\n {2}"/);
  assert.deepEqual(JSON.parse(json), JSON.parse(stableStringify(brief)));
  assert.equal(verifyAdaBrief(json).ok, true);
  assert.equal(adaBriefJson(brief), adaBriefJson(signed()), 'two identical trips must produce identical bytes');
});

test('adaBriefCsv is formula-safe, CRLF-delimited and carries the signature', () => {
  const brief = signed();
  const csv = adaBriefCsv(brief);
  assert.ok(csv.startsWith('section,item,measure,value,unit\r\n'));
  assert.ok(csv.endsWith('\r\n'));
  assert.ok(!csv.includes('\n') || csv.split('\r\n').every((line) => !line.includes('\n')));
  assert.match(csv, /signature,sha256,value,[0-9a-f]{64}/);
  assert.match(csv, /signature,fnv1a64,value,[0-9a-f]{16}/);
  for (const line of csv.split('\r\n')) {
    assert.doesNotMatch(line, /^[=+\-@]/, `line ${line.slice(0, 30)} can execute as a formula`);
    assert.doesNotMatch(line, /,[=+\-@\t]/, `cell in ${line.slice(0, 30)} can execute as a formula`);
  }
  assert.match(csv, /profile,ada-wheelchair,status,relaxed/);
  assert.match(csv, /upgrade,curb-ramps,costUsd,19000/);
  assert.match(csv, /intervention,curb-ramps/);
});

test('adaBriefCsv neutralizes a hostile label through csvCell', () => {
  const brief = signed();
  brief.odAudit.verdict = '=cmd()';
  brief.signature = signAdaBrief(brief).signature;
  const csv = adaBriefCsv(brief);
  assert.match(csv, /route,verdict,value,'=cmd\(\)/);
  assert.equal(verifyAdaBrief(brief).ok, true, 'signed content must still verify');
});

test('adaBriefMarkdown renders tables, the signature and the disclosure', () => {
  const md = adaBriefMarkdown(signed());
  assert.match(md, /^# KindRoute ADA Walkability Audit Brief/);
  assert.match(md, /\| Profile \| Status \| Distance \|/);
  assert.match(md, /\| Package \| Est\. cost \|/);
  assert.match(md, /[0-9a-f]{64}/);
  assert.match(md, /[Ss]ynthetic/);
  assert.match(md, /planning-model|Planning-model/);
  assert.match(md, /\$19,000/);
});

test('json, csv and markdown serializations are all deterministic', () => {
  const a = signed();
  const b = signed();
  assert.equal(adaBriefCsv(a), adaBriefCsv(b));
  assert.equal(adaBriefMarkdown(a), adaBriefMarkdown(b));
  assert.equal(adaBriefJson(a), adaBriefJson(b));
});

test('different trips produce different signatures', () => {
  const a = signAdaBrief(buildAdaBrief(adaDemoNetwork(), 'Home', 'School'));
  const b = signAdaBrief(buildAdaBrief(adaDemoNetwork(), 'Library', 'Transit'));
  assert.notEqual(a.signature.sha256, b.signature.sha256);
});

// ---------------------------------------------------------------------------
// Route bookmark codec
// ---------------------------------------------------------------------------

test('encodeRoute emits a #route= base64url bookmark that decodes cleanly', () => {
  const state = { from: 'Home', to: 'School', profile: 'ada-wheelchair', upgrades: ['curb-ramps'] };
  const hash = encodeRoute(state, { nodeIds: NODE_IDS });
  assert.match(hash, /^#route=[A-Za-z0-9\-_]+$/);
  const decoded = decodeRoute(hash, { nodeIds: NODE_IDS });
  assert.equal(decoded.ok, true);
  assert.equal(decoded.state.from, 'Home');
  assert.equal(decoded.state.to, 'School');
  assert.equal(decoded.state.profile, 'ada-wheelchair');
  assert.deepEqual(decoded.state.upgrades, ['curb-ramps']);
});

test('encodeRoute omits empty optionals and round-trips a bare trip', () => {
  const hash = encodeRoute({ from: 'Library', to: 'Market' }, { nodeIds: NODE_IDS });
  const decoded = decodeRoute(hash, { nodeIds: NODE_IDS });
  assert.equal(decoded.ok, true);
  assert.equal(decoded.state.profile, null);
  assert.deepEqual(decoded.state.upgrades, []);
  assert.deepEqual(decoded.fields, ['v', 'f', 't']);
});

test('encodeRoute drops unknown profiles, upgrades and node ids', () => {
  const hash = encodeRoute(
    { from: 'Nowhere', to: 'School', profile: 'teleport', upgrades: ['curb-ramps', 'bogus'] },
    { nodeIds: NODE_IDS },
  );
  const decoded = decodeRoute(hash, { nodeIds: NODE_IDS });
  assert.equal(decoded.ok, true);
  assert.equal(decoded.state.from, 'Home', 'unknown from falls back to the first node');
  assert.equal(decoded.state.profile, null);
  assert.deepEqual(decoded.state.upgrades, ['curb-ramps']);
});

test('decodeRoute accepts a hash with or without the leading #', () => {
  const hash = encodeRoute({ from: 'Home', to: 'Plaza' }, { nodeIds: NODE_IDS });
  assert.equal(decodeRoute(hash.slice(1), { nodeIds: NODE_IDS }).ok, true);
  assert.equal(decodeRoute(hash, { nodeIds: NODE_IDS }).ok, true);
});

const b64 = (text) => {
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
};

test('decodeRoute rejects non-bookmarks, malformed bodies and bad JSON', () => {
  const cases = [
    ['#card=abc', 'not a route bookmark'],
    ['#route=', 'empty body'],
    ['#route=!!!!', 'invalid base64url'],
    ['#route=A', 'bad b64 length'],
    ['#route=' + b64('{not json'), 'bad JSON'],
    ['#route=' + b64('[1,2]'), 'array payload'],
    ['#route=' + b64('"str"'), 'scalar payload'],
    ['#route=' + b64('{}'), 'missing from/to'],
    ['#route=' + 'A'.repeat(4000), 'oversize body'],
  ];
  for (const [hash, label] of cases) {
    const r = decodeRoute(hash, { nodeIds: NODE_IDS });
    assert.equal(r.ok, false, `${label} decoded`);
    assert.equal(typeof r.error, 'string');
  }
});

test('decodeRoute rejects wrong versions and unknown envelope keys', () => {
  for (const payload of [
    { v: 2, f: 'Home', t: 'School' },
    { v: 1, f: 'Home', t: 'School', z: 1 },
    { v: '1', f: 'Home', t: 'School' },
    { v: 1, f: 4, t: 'School' },
    { v: 1, f: 'Home', t: ['School'] },
  ]) {
    const r = decodeRoute(`#route=${b64(JSON.stringify(payload))}`, { nodeIds: NODE_IDS });
    assert.equal(r.ok, false, `payload ${JSON.stringify(payload)} decoded`);
  }
});

test('decodeRoute rejects unknown nodes, profiles and upgrade ids', () => {
  for (const payload of [
    { v: 1, f: 'Ghost', t: 'School' },
    { v: 1, f: 'Home', t: 'Ghost' },
    { v: 1, f: 'Home', t: 'School', p: 'teleport' },
    { v: 1, f: 'Home', t: 'School', u: ['solid-gold'] },
    { v: 1, f: 'Home', t: 'School', u: ['curb-ramps', 7] },
    { v: 1, f: 'Home', t: 'School', u: 'curb-ramps' },
    { v: 1, f: 'Home', t: 'School', u: Array(9).fill('curb-ramps') },
  ]) {
    const r = decodeRoute(`#route=${b64(JSON.stringify(payload))}`, { nodeIds: NODE_IDS });
    assert.equal(r.ok, false, `payload ${JSON.stringify(payload)} decoded`);
  }
});

test('decodeRoute never throws on hostile fuzz input', () => {
  const junk = [
    '', '#', '#route', '#route==', 'route=', '#route=%%%', '#route=AAAA',
    '#route=' + b64('\u0000\u0001'), '#route=' + b64('{"v":1,"f":null,"t":null}'),
    '#route=' + b64('{"v":1,"f":"Home","t":"School","u":[]}'),
    '##route=' + b64('{"v":1,"f":"Home","t":"School"}'),
    '#ROUTE=' + b64('{"v":1,"f":"Home","t":"School"}'),
  ];
  for (const hash of junk) {
    let result;
    assert.doesNotThrow(() => { result = decodeRoute(hash, { nodeIds: NODE_IDS }); });
    if (hash === '#route=' + b64('{"v":1,"f":"Home","t":"School","u":[]}')) {
      assert.equal(result.ok, true, 'an empty upgrade list is valid');
    }
  }
});

test('round-trip is stable: encode(decode(hash).state) reproduces the hash', () => {
  const state = { from: 'Home', to: 'Summit', profile: 'ada-heat', upgrades: ['shade-corridor', 'safe-routes'] };
  const hash = encodeRoute(state, { nodeIds: NODE_IDS });
  const decoded = decodeRoute(hash, { nodeIds: NODE_IDS });
  assert.equal(decoded.ok, true);
  const rehash = encodeRoute(decoded.state, { nodeIds: NODE_IDS });
  assert.equal(rehash, hash);
});

test('upgrade lists preserve order across the round-trip', () => {
  const state = { from: 'Home', to: 'Transit', upgrades: ['safe-routes', 'curb-ramps', 'sidewalk-gap'] };
  const decoded = decodeRoute(encodeRoute(state, { nodeIds: NODE_IDS }), { nodeIds: NODE_IDS });
  assert.deepEqual(decoded.state.upgrades, ['safe-routes', 'curb-ramps', 'sidewalk-gap']);
});

// ---------------------------------------------------------------------------
// In-page self-test suite contract
// ---------------------------------------------------------------------------

test('selfTestSuite returns nine checks that all pass in node too', () => {
  const suite = selfTestSuite();
  assert.equal(suite.total, 9);
  assert.equal(suite.passed, 9);
  assert.equal(suite.ok, true);
  assert.equal(suite.results.length, 9);
});

test('every self-test carries an id, name, verdict and detail', () => {
  const suite = selfTestSuite();
  const ids = suite.results.map((r) => r.id);
  assert.deepEqual(ids, [
    'sha256-kat', 'dijkstra-optimal', 'barrier-exclusion', 'upgrade-nonworsening',
    'csv-escape', 'brief-integrity', 'route-codec', 'comparator', 'canonical-json',
  ]);
  for (const r of suite.results) {
    assert.equal(typeof r.name, 'string');
    assert.equal(r.pass, true, `${r.id} failed: ${r.detail}`);
    assert.equal(typeof r.detail, 'string');
    assert.ok(r.detail.length > 0);
  }
});

test('self-test wiring exists in markup and controller', () => {
  assert.match(HTML, /id="selftest-run"/);
  assert.match(HTML, /id="selftest-count"/);
  assert.match(HTML, /id="selftest-list"/);
  assert.match(HTML, /Run self-tests/);
  assert.ok(APP.includes('selfTestSuite()'));
  assert.ok(APP.includes('runAdaSelfTests'));
  assert.ok(APP.includes("$('selftest-run').addEventListener('click', runAdaSelfTests)"));
});

// ---------------------------------------------------------------------------
// Signed-brief end to end through the comparator the page uses
// ---------------------------------------------------------------------------

test('a brief built from live comparison rows replays the wheelchair verdict', () => {
  const brief = signed();
  const live = compareProfiles(adaDemoNetwork(), 'Home', 'School');
  assert.equal(brief.odAudit.wheelchairStatus, live.wheelchair.status);
  assert.equal(brief.odAudit.fastestM, live.fastestM);
  const replay = replayAdaBrief(brief);
  assert.equal(replay.ok, true);
});

test('tamper detection chain: sign, export, edit, verify, replay all agree', () => {
  const brief = signed();
  const text = adaBriefJson(brief);
  const intact = verifyAdaBrief(text);
  assert.equal(intact.ok, true);
  const edited = JSON.parse(text);
  edited.odAudit.verdict = 'Fully compliant everywhere';
  const caught = verifyAdaBrief(edited);
  assert.equal(caught.ok, false);
  const replay = replayAdaBrief(edited);
  assert.equal(replay.ok, false, 'a doctored verdict fails replay even though the network is intact');
});

test('csvCell keeps every brief row formula-safe including hostile names', () => {
  for (const input of ['=SUM(1)', '+2+2', '-1e5', '@import', '\t=1']) {
    const cell = csvCell(input);
    assert.ok(cell.startsWith("'"), `${input} not neutralized`);
  }
  // Control characters get RFC 4180 quote-wrapping, which is equally safe.
  for (const input of ['\r=2', '\n=3']) {
    const cell = csvCell(input);
    assert.ok(cell.startsWith('"') && cell.endsWith('"'), `${JSON.stringify(input)} not wrapped`);
  }
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell(19000), '19000');
  assert.equal(csvCell(-5), '-5', 'real numbers stay numeric');
});

test('proofFingerprint and sha256 sign over the same canonical body', () => {
  const brief = signed();
  const body = { ...brief };
  delete body.signature;
  const canonical = stableStringify(body);
  assert.equal(proofFingerprint(canonical), brief.signature.fnv1a64);
  assert.equal(sha256HexSync(canonical), brief.signature.sha256);
});
