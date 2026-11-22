/**
 * Route bookmark codec: `#route=<base64url(JSON)>` URL-hash sharing for the
 * ADA workbench. Carries the selected origin, destination, preview profile
 * and any pinned upgrade ids so a workbench state can be bookmarked and
 * shared. Decoding is strict: size and character limits, JSON shape,
 * allowlisted keys, per-field type and membership checks, and a version
 * gate. It never throws and never returns non-allowlisted keys.
 */
import { listAdaProfiles, listAdaUpgrades } from './ada-comparator.js';

const ROUTE_VERSION = 1;
const MAX_HASH_LEN = 600;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function b64urlEncode(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += B64[(triple >> 18) & 63];
    out += B64[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(triple >> 6) & 63] : '';
    out += i + 2 < bytes.length ? B64[triple & 63] : '';
  }
  return out;
}

function b64urlDecode(text) {
  if (!/^[A-Za-z0-9\-_]+$/.test(text) || text.length % 4 === 1) return null;
  const bytes = [];
  let acc = 0;
  let bits = 0;
  for (const ch of text) {
    const v = B64.indexOf(ch);
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

function utf8Encode(str) {
  return typeof TextEncoder === 'function'
    ? new TextEncoder().encode(str)
    : Uint8Array.from(unescape(encodeURIComponent(str)), (c) => c.charCodeAt(0));
}

function utf8Decode(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Encode a workbench state into a `#route=` bookmark.
 * @param {object} state `{ from, to, profile, upgrades }`
 * @param {object} options `{ nodeIds }` valid node ids for the active network
 */
export function encodeRoute(state = {}, options = {}) {
  const nodeIds = options.nodeIds ?? [];
  const profileIds = new Set(listAdaProfiles());
  const upgradeIds = new Set(listAdaUpgrades());
  const payload = { v: ROUTE_VERSION };
  // Membership is only enforced when the caller supplies a nonempty
  // allowlist, mirroring the decoder's own size guard.
  const from = nodeIds.length ? (nodeIds.includes(state.from) ? state.from : nodeIds[0]) : state.from;
  const to = nodeIds.length ? (nodeIds.includes(state.to) ? state.to : nodeIds[1] ?? nodeIds[0]) : state.to;
  payload.f = from;
  payload.t = to;
  if (profileIds.has(state.profile)) payload.p = state.profile;
  if (Array.isArray(state.upgrades)) {
    const clean = [...new Set(state.upgrades.filter((id) => upgradeIds.has(id)))];
    if (clean.length) payload.u = clean;
  }
  return `#route=${b64urlEncode(utf8Encode(JSON.stringify(payload)))}`;
}

/**
 * Strictly decode a `#route=` bookmark against the active network.
 * @param {string} hash the URL hash (with or without the leading #)
 * @param {object} options `{ nodeIds }` valid node ids; profile and upgrade
 *   ids are checked against the module's own lists.
 * @returns {object} { ok:true, state:{from,to,profile,upgrades}, fields } or
 *   { ok:false, error }
 */
export function decodeRoute(hash, options = {}) {
  try {
    const nodeIds = new Set(options.nodeIds ?? []);
    const profileIds = new Set(options.profileIds ?? listAdaProfiles());
    const upgradeIds = new Set(options.upgradeIds ?? listAdaUpgrades());
    if (typeof hash !== 'string') return { ok: false, error: 'Invalid hash type' };
    let raw = hash.trim();
    if (raw.startsWith('#')) raw = raw.slice(1);
    if (!raw.startsWith('route=')) return { ok: false, error: 'Not a route bookmark' };
    const body = raw.slice(6);
    if (!body || raw.length > MAX_HASH_LEN) return { ok: false, error: 'Bookmark length out of range' };
    const bytes = b64urlDecode(body);
    if (!bytes || bytes.length > 400) return { ok: false, error: 'Malformed bookmark body' };
    const text = utf8Decode(bytes);
    if (text === null) return { ok: false, error: 'Bookmark is not valid UTF-8' };
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      return { ok: false, error: 'Bookmark JSON parse failed' };
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, error: 'Bookmark is not an object' };
    }
    const allowed = new Set(['v', 'f', 't', 'p', 'u']);
    for (const key of Object.keys(payload)) {
      if (!allowed.has(key)) return { ok: false, error: `Unknown field ${key}` };
    }
    if (payload.v !== ROUTE_VERSION) return { ok: false, error: 'Unsupported version' };
    if (typeof payload.f !== 'string' || typeof payload.t !== 'string') {
      return { ok: false, error: 'Bookmark needs string from/to fields' };
    }
    if (nodeIds.size && (!nodeIds.has(payload.f) || !nodeIds.has(payload.t))) {
      return { ok: false, error: 'Bookmark names a place outside this network' };
    }
    const state = { from: payload.f, to: payload.t, profile: null, upgrades: [] };
    const fields = ['v', 'f', 't'];
    if (payload.p !== undefined) {
      if (typeof payload.p !== 'string' || !profileIds.has(payload.p)) {
        return { ok: false, error: 'Unknown profile' };
      }
      state.profile = payload.p;
      fields.push('p');
    }
    if (payload.u !== undefined) {
      if (!Array.isArray(payload.u) || payload.u.length > 8) return { ok: false, error: 'Bad upgrade list' };
      for (const id of payload.u) {
        if (typeof id !== 'string' || !upgradeIds.has(id)) return { ok: false, error: `Unknown upgrade ${id}` };
      }
      state.upgrades = payload.u.slice();
      fields.push('u');
    }
    return { ok: true, state, fields };
  } catch {
    return { ok: false, error: 'Decode failed' };
  }
}

export default { encodeRoute, decodeRoute };
