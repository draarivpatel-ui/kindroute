/**
 * KindRoute engine public API.
 * Pure ES modules, zero dependencies, deterministic.
 */

export * from './hungarian.js';
export * from './routing.js';
export * from './crypto-card.js';
export * from './scenarios.js';
export * from './dispatch.js';
export * from './qr-svg.js';
export * from './accessible-routing.js';
export * from './route-proof.js';
export * from './sha256.js';
export * from './ada-comparator.js';
export * from './profile-strip.js';
export * from './ada-brief.js';
export * from './routecodec.js';
export * from './selftest.js';

import * as hungarian from './hungarian.js';
import * as routing from './routing.js';
import * as cryptoCard from './crypto-card.js';
import * as scenarios from './scenarios.js';
import * as dispatch from './dispatch.js';
import * as qrSvg from './qr-svg.js';
import * as accessibleRouting from './accessible-routing.js';
import * as routeProof from './route-proof.js';
import * as sha256 from './sha256.js';
import * as adaComparator from './ada-comparator.js';
import * as profileStrip from './profile-strip.js';
import * as adaBrief from './ada-brief.js';
import * as routecodec from './routecodec.js';
import * as selftest from './selftest.js';

export {
  hungarian, routing, cryptoCard, scenarios, dispatch, qrSvg, accessibleRouting, routeProof,
  sha256, adaComparator, profileStrip, adaBrief, routecodec, selftest,
};
export default {
  hungarian, routing, cryptoCard, scenarios, dispatch, qrSvg, accessibleRouting, routeProof,
  sha256, adaComparator, profileStrip, adaBrief, routecodec, selftest,
};
