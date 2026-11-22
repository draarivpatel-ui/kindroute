/**
 * Along-route grade and shade profile strip, rendered as an inline SVG.
 *
 * Two stacked lanes compare the fastest route with the accessible route for
 * the same trip: every segment draws a grade bar (steep segments past the
 * planning limit are flagged), a shade band (sun-exposed segments are
 * outlined) and markers for missing curb cuts, stairs, closed segments and
 * school-corridor pavement. A dashed guide line marks the strict planning
 * grade limit across both lanes. Output is a plain SVG string of numeric
 * geometry and escaped fixed colors, safe to parse and mount like the QR
 * renderer's output.
 */

const PALETTE = Object.freeze({
  ok: '#0f766e',
  okFill: '#d9efe9',
  over: '#b4462f',
  overFill: '#f4cfc4',
  sun: '#b45309',
  sunFill: '#f8e3bd',
  shadeFill: '#bfe0d6',
  ink: '#16221f',
  soft: '#4c5a55',
  line: '#d9d2c4',
  grid: '#eee7d8',
  closed: '#7d7568',
  school: '#3b6ea5',
});

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v) => String(Math.round(v * 100) / 100);

/**
 * Build the strip SVG.
 * @param {object} fastestRow route metrics for the fastest profile (may have no path)
 * @param {object} accessibleRow route metrics for the accessible profile
 * @param {object} [options]
 * @param {number} [options.width=720] viewBox width
 * @param {number} [options.metersPerUnit=50] grid-unit conversion
 * @param {number} [options.gradeLimit=5] planning limit drawn as the guide
 * @param {number} [options.sunLimit=30] shade below this counts as sun-exposed
 * @param {string} [options.fastestLabel='Shortest path'] lane label
 * @param {string} [options.accessLabel='Accessible path'] lane label
 * @param {string} [options.uid='ps'] id prefix so two strips never collide
 * @returns {string} SVG markup
 */
export function profileStripSvg(fastestRow, accessibleRow, options = {}) {
  const width = options.width ?? 720;
  const metersPerUnit = options.metersPerUnit ?? 50;
  const gradeLimit = options.gradeLimit ?? 5;
  const sunLimit = options.sunLimit ?? 30;
  const fastestLabel = options.fastestLabel ?? 'Shortest path';
  const accessLabel = options.accessLabel ?? 'Accessible path';
  const uid = options.uid ?? 'ps';

  const lanes = [fastestRow, accessibleRow];
  const maxLen = Math.max(1e-9, ...lanes.map((r) => r?.distanceM ?? 0));
  const maxGrade = Math.max(gradeLimit + 1, ...lanes.flatMap((r) => (r?.result?.edges ?? []).map((e) => e.gradePct)));

  const labelW = 104;
  const padR = 12;
  const laneH = 74;
  const laneGap = 14;
  const top = 30;
  const legendY = top + laneH * 2 + laneGap + 22;
  const height = legendY + 18;
  const plotW = width - labelW - padR;
  const x = (meters) => labelW + (meters / maxLen) * plotW;
  const gradeScale = (grade) => Math.min(grade / maxGrade, 1);

  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${num(width)} ${num(height)}" role="img" aria-labelledby="${uid}-t ${uid}-d">`);
  parts.push(`<title id="${uid}-t">Route grade and shade profile</title>`);
  const desc = `Shortest path vs accessible path: grade limit ${gradeLimit} percent, sun-exposed means under ${sunLimit} percent shade.`;
  parts.push(`<desc id="${uid}-d">${esc(desc)}</desc>`);
  parts.push(`<rect x="0" y="0" width="${num(width)}" height="${num(height)}" fill="#fffdf8" rx="8"/>`);

  const totalM = Math.round(maxLen);
  const tickEvery = totalM > 1200 ? 400 : totalM > 500 ? 200 : 100;
  for (let m = 0; m <= totalM; m += tickEvery) {
    const tx = x(m);
    parts.push(`<line class="ps-tick" x1="${num(tx)}" y1="${top - 6}" x2="${num(tx)}" y2="${top + laneH * 2 + laneGap}" stroke="${PALETTE.grid}" stroke-width="1"/>`);
    parts.push(`<text x="${num(tx)}" y="${top - 10}" font-size="9" fill="${PALETTE.soft}" text-anchor="middle" font-family="ui-monospace, Menlo, monospace">${m} m</text>`);
  }

  const laneDefs = [
    { row: fastestRow, label: fastestLabel, y: top },
    { row: accessibleRow, label: accessLabel, y: top + laneH + laneGap },
  ];

  for (const { row, label, y } of laneDefs) {
    const laneClass = 'ps-lane';
    parts.push(`<g class="${laneClass}">`);
    parts.push(`<text x="8" y="${y + 18}" font-size="11" font-weight="700" fill="${PALETTE.ink}">${esc(label)}</text>`);
    const dist = row?.distanceM;
    parts.push(`<text x="8" y="${y + 32}" font-size="9" fill="${PALETTE.soft}" font-family="ui-monospace, Menlo, monospace">${dist === null || dist === undefined ? 'no route' : `${num(dist)} m`}</text>`);
    const edges = row?.result?.edges ?? [];
    const gradeBase = y + 42;
    const shadeTop = y + 46;
    const shadeH = 16;
    if (!edges.length) {
      const msg = row?.hasPath === false ? 'No route at any relaxation level' : 'No segments';
      parts.push(`<text class="ps-empty" x="${num(labelW + 8)}" y="${gradeBase - 12}" font-size="11" fill="${PALETTE.over}">${esc(msg)}</text>`);
    }
    let cursor = 0;
    for (const edge of edges) {
      const segM = edge.length * metersPerUnit;
      const x1 = x(cursor);
      const x2 = x(cursor + segM);
      const w = Math.max(1.5, x2 - x1);
      const g = edge.gradePct;
      const over = g > gradeLimit + 1e-9;
      const barH = Math.max(2, gradeScale(g) * 38);
      const fill = over ? PALETTE.over : PALETTE.ok;
      const softFill = over ? PALETTE.overFill : PALETTE.okFill;
      // Grade bar
      parts.push(`<rect class="ps-grade${over ? ' ps-over' : ''}" x="${num(x1)}" y="${num(gradeBase - barH)}" width="${num(w)}" height="${num(barH)}" fill="${fill}" fill-opacity="${over ? '0.85' : '0.55'}" stroke="${fill}" stroke-width="0.5">`);
      parts.push(`<title>${esc(`${edge.name}: grade ${num(g)}%${over ? ` - above the ${gradeLimit}% planning limit` : ''}`)}</title></rect>`);
      if (w > 46) {
        parts.push(`<text x="${num(x1 + w / 2)}" y="${num(gradeBase - barH - 3)}" font-size="8" fill="${over ? PALETTE.over : PALETTE.soft}" text-anchor="middle">${num(g)}%</text>`);
      }
      // Shade band: deeper green means more cover; sun-exposed gets amber.
      const sh = edge.shadePct;
      const sun = sh < sunLimit;
      const depth = Math.min(1, sh / 100);
      const shadeFill = sun ? PALETTE.sunFill : PALETTE.shadeFill;
      parts.push(`<rect class="ps-shade${sun ? ' ps-sun' : ''}" x="${num(x1)}" y="${num(shadeTop)}" width="${num(w)}" height="${num(shadeH)}" fill="${shadeFill}" fill-opacity="${0.35 + depth * 0.6}" stroke="${sun ? PALETTE.sun : PALETTE.ok}" stroke-width="${sun ? '1' : '0.5'}" stroke-dasharray="${sun ? '3 2' : 'none'}">`);
      parts.push(`<title>${esc(`${edge.name}: shade ${num(sh)}%${sun ? ' - sun-exposed' : ''}`)}</title></rect>`);
      // Markers: missing curb cut, stairs, closed, school corridor.
      let mx = x1 + 5;
      if (edge.curbRamps === false) {
        parts.push(`<g class="ps-curb"><line x1="${num(mx)}" y1="${num(shadeTop + shadeH + 4)}" x2="${num(mx + 6)}" y2="${num(shadeTop + shadeH + 10)}" stroke="${PALETTE.over}" stroke-width="1.6"/><line x1="${num(mx + 6)}" y1="${num(shadeTop + shadeH + 4)}" x2="${num(mx)}" y2="${num(shadeTop + shadeH + 10)}" stroke="${PALETTE.over}" stroke-width="1.6"/><title>${esc(`${edge.name}: missing curb cut`)}</title></g>`);
        mx += 10;
      }
      if (edge.surface === 'stairs') {
        parts.push(`<path class="ps-stairs" d="M ${num(mx)} ${num(shadeTop + shadeH + 10)} h7 M ${num(mx)} ${num(shadeTop + shadeH + 7)} h7 M ${num(mx)} ${num(shadeTop + shadeH + 4)} h7" stroke="${PALETTE.ink}" stroke-width="1.2" fill="none"><title>${esc(`${edge.name}: stairs`)}</title></path>`);
        mx += 10;
      }
      if (edge.closed === true) {
        parts.push(`<g class="ps-closed"><rect x="${num(mx - 1)}" y="${num(shadeTop + shadeH + 3)}" width="8" height="8" fill="none" stroke="${PALETTE.closed}" stroke-width="1.4" stroke-dasharray="2 1"/><title>${esc(`${edge.name}: sidewalk closed`)}</title></g>`);
        mx += 12;
      }
      if (edge.schoolCorridor === true) {
        parts.push(`<circle class="ps-school" cx="${num(mx + 2)}" cy="${num(shadeTop + shadeH + 7)}" r="3" fill="${PALETTE.school}"><title>${esc(`${edge.name}: school corridor`)}</title></circle>`);
      }
      // Curb-cut marker at the START of segments is enough; crossing flag too.
      if (edge.crossing === true) {
        parts.push(`<rect class="ps-crossing" x="${num(x1 + w - 6)}" y="${num(shadeTop + shadeH + 3)}" width="6" height="8" fill="${PALETTE.school}" fill-opacity="0.8"><title>${esc(`${edge.name}: marked crossing${edge.audibleSignal ? ' with audible signal' : ''}`)}</title></rect>`);
      }
      cursor += segM;
    }
    // ADA guide line at the planning limit, drawn over the grade area.
    const guideY = gradeBase - gradeScale(gradeLimit) * 38;
    parts.push(`<line class="ps-guide" x1="${num(labelW)}" y1="${num(guideY)}" x2="${num(labelW + plotW)}" y2="${num(guideY)}" stroke="${PALETTE.over}" stroke-width="1" stroke-dasharray="5 3"/>`);
    parts.push('</g>');
  }

  const legend = [
    { cls: 'ok', color: PALETTE.ok, text: `grade <= ${gradeLimit}%` },
    { cls: 'over', color: PALETTE.over, text: `grade > ${gradeLimit}%` },
    { cls: 'shade', color: PALETTE.shadeFill, text: 'shaded' },
    { cls: 'sun', color: PALETTE.sunFill, text: 'sun-exposed' },
    { cls: 'curb', color: PALETTE.over, text: 'x = missing curb cut' },
    { cls: 'school', color: PALETTE.school, text: 'school corridor' },
  ];
  let lx = labelW;
  for (const item of legend) {
    parts.push(`<rect class="ps-leg-${item.cls}" x="${num(lx)}" y="${num(legendY - 9)}" width="12" height="9" fill="${item.color}" stroke="${PALETTE.line}" stroke-width="0.5" rx="2"/>`);
    parts.push(`<text x="${num(lx + 16)}" y="${num(legendY)}" font-size="9" fill="${PALETTE.soft}">${esc(item.text)}</text>`);
    lx += 16 + item.text.length * 5.4 + 14;
  }
  parts.push('</svg>');
  return parts.join('');
}

export default { profileStripSvg };
