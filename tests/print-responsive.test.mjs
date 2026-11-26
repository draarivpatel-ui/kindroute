import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const HTML = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const APP = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

test('mobile overflow guards cover cards and horizontal matrix scrollers', () => {
  assert.match(CSS, /\.card \{\s*min-width: 0;/);
  assert.match(CSS, /\.matrix-scroll \{ overflow: auto; min-width: 0;/);
  assert.match(CSS, /\.access-controls \.mini-field \{ min-width: 140px; flex: 1 1 140px; max-width: 100%;/);
  assert.match(CSS, /\.access-controls select \{ width: 100%; max-width: 100%; min-width: 0;/);
  assert.match(CSS, /--amber: #9f4307;/);
});

test('default print summary is populated from live solve state', () => {
  assert.match(APP, /function renderDefaultPrintSheet\(\)/);
  assert.match(APP, /renderDefaultPrintSheet\(\);/);
  for (const id of ['metric-distance', 'metric-latency', 'metric-late', 'metric-unfulfilled', 'proof-hash']) {
    assert.ok(APP.includes(`$('${id}')`), id);
  }
  assert.match(HTML, /<div class="print-sheet" id="print-sheet-doc" hidden><\/div>/);
});
