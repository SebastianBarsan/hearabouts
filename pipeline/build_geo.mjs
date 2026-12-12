// Builds the map and distance data the game needs:
//   public/data/world.json      TopoJSON countries keyed by ISO3 (Natural Earth 50m via world-atlas)
//   public/data/countries.json  { codes, names, centroids, dist } where dist is a flat n×n
//                               matrix of border-to-border distances in km (0 = touching)
// Run with: npm run data:geo
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { feature, mergeArcs, neighbors } from 'topojson-client';
import { geoArea, geoCentroid } from 'd3-geo';

const require = createRequire(import.meta.url);
const countries = require('i18n-iso-countries');
const world = JSON.parse(readFileSync(require.resolve('world-atlas/countries-50m.json'), 'utf8'));

// Natural Earth features without an ISO numeric code, or folded into a parent.
const BY_NAME = {
  Kosovo: 'XKX',
  Somaliland: 'SOM',
  'N. Cyprus': 'CYP',
  'Indian Ocean Ter.': 'AUS',
  'Ashmore and Cartier Is.': 'AUS',
};
const NON_INTERACTIVE = new Set(['Siachen Glacier']);

// Short, familiar display names where the ISO name is long or formal.
const NAME_OVERRIDES = {
  USA: 'United States', GBR: 'United Kingdom', RUS: 'Russia', KOR: 'South Korea',
  PRK: 'North Korea', IRN: 'Iran', SYR: 'Syria', LAO: 'Laos', VNM: 'Vietnam',
  BOL: 'Bolivia', VEN: 'Venezuela', TZA: 'Tanzania', MDA: 'Moldova', COD: 'DR Congo',
  COG: 'Republic of the Congo', CIV: "Côte d'Ivoire", CZE: 'Czechia', MKD: 'North Macedonia',
  FSM: 'Micronesia', BRN: 'Brunei', TWN: 'Taiwan', PSE: 'Palestine', XKX: 'Kosovo',
  VAT: 'Vatican City', SWZ: 'Eswatini', CPV: 'Cabo Verde', TLS: 'Timor-Leste',
  FLK: 'Falkland Islands', VIR: 'U.S. Virgin Islands', VGB: 'British Virgin Islands',
  MAF: 'Saint Martin', SXM: 'Sint Maarten', BES: 'Caribbean Netherlands',
  HMD: 'Heard & McDonald Islands', SGS: 'South Georgia', ATF: 'French Southern Lands',
  UMI: 'U.S. Outlying Islands', IOT: 'British Indian Ocean Territory', MMR: 'Myanmar',
  BHS: 'Bahamas', GMB: 'Gambia', NLD: 'Netherlands', PHL: 'Philippines', ARE: 'United Arab Emirates',
  CHN: 'China', DOM: 'Dominican Republic', CAF: 'Central African Republic', SHN: 'Saint Helena',
};

const iso3For = (g) => {
  const n = g.properties.name;
  if (BY_NAME[n]) return BY_NAME[n];
  if (NON_INTERACTIVE.has(n)) return null;
  const a3 = g.id && countries.numericToAlpha3(g.id);
  if (!a3) throw new Error(`No ISO3 for ${g.id} ${n}`);
  return a3;
};

// Group geometries by ISO3, dissolving internal borders where several merge.
const groups = new Map();
const extras = [];
for (const g of world.objects.countries.geometries) {
  const a3 = iso3For(g);
  if (!a3) { extras.push({ ...g, id: undefined, properties: { name: g.properties.name, inert: true } }); continue; }
  if (!groups.has(a3)) groups.set(a3, []);
  groups.get(a3).push(g);
}
const geometries = [];
for (const [a3, gs] of groups) {
  const base = gs.length === 1 ? { ...gs[0] } : mergeArcs(world, gs);
  const name = NAME_OVERRIDES[a3] ?? countries.getName(a3, 'en') ?? gs[0].properties.name;
  geometries.push({ type: base.type, arcs: base.arcs, id: a3, properties: { name } });
}
geometries.sort((a, b) => a.id.localeCompare(b.id));
const topo = {
  type: 'Topology',
  transform: world.transform,
  arcs: world.arcs,
  objects: {
    countries: { type: 'GeometryCollection', geometries },
    inert: { type: 'GeometryCollection', geometries: extras },
  },
};

const codes = geometries.map((g) => g.id);
const n = codes.length;
const features = geometries.map((g) => feature(topo, g));

// Centroid of each country's largest polygon (so overseas territories don't drag it into the sea).
const centroids = features.map((f) => {
  const g = f.geometry;
  if (g.type === 'Polygon') return round2(geoCentroid(f));
  let best = null, bestA = -1;
  for (const coords of g.coordinates) {
    const p = { type: 'Polygon', coordinates: coords };
    const a = geoArea(p);
    if (a > bestA) { bestA = a; best = p; }
  }
  return round2(geoCentroid(best));
});
function round2([x, y]) { return [Math.round(x * 100) / 100, Math.round(y * 100) / 100]; }

// ---- Border-to-border distances ------------------------------------------------
// Every country's vertices as 3D unit vectors, split into chunks with bounding caps.
// A pair's minimum is found by visiting chunk pairs in order of their lower bound
// and stopping once no remaining chunk pair can beat the best distance found.
const R = 6371.0088;
const toVec = ([lon, lat]) => {
  const l = (lon * Math.PI) / 180, p = (lat * Math.PI) / 180, c = Math.cos(p);
  return [c * Math.cos(l), c * Math.sin(l), Math.sin(p)];
};
const ang = (a, b) => {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return Math.acos(Math.max(-1, Math.min(1, d)));
};
const CHUNK = 48;
const chunked = features.map((f) => {
  const rings = f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates.flat();
  const chunks = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += CHUNK) {
      const pts = ring.slice(i, i + CHUNK + 1).map(toVec);
      let cx = 0, cy = 0, cz = 0;
      for (const p of pts) { cx += p[0]; cy += p[1]; cz += p[2]; }
      const m = Math.hypot(cx, cy, cz) || 1;
      const c = [cx / m, cy / m, cz / m];
      let r = 0;
      for (const p of pts) r = Math.max(r, ang(c, p));
      chunks.push({ c, r, pts });
    }
  }
  return chunks;
});

const touching = neighbors(geometries);
const dist = new Array(n * n).fill(0);
const t0 = Date.now();
for (let i = 0; i < n; i++) {
  const touch = new Set(touching[i]);
  for (let j = i + 1; j < n; j++) {
    let d = 0;
    if (!touch.has(j)) {
      const pairs = [];
      for (const A of chunked[i]) for (const B of chunked[j]) {
        pairs.push([ang(A.c, B.c) - A.r - B.r, A, B]);
      }
      pairs.sort((a, b) => a[0] - b[0]);
      let best = Infinity;
      for (const [lb, A, B] of pairs) {
        if (lb >= best) break;
        for (const p of A.pts) for (const q of B.pts) {
          const a = ang(p, q);
          if (a < best) best = a;
        }
      }
      d = Math.round(best * R);
    }
    dist[i * n + j] = dist[j * n + i] = d;
  }
}
console.log(`distances: ${n}×${n} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

const aliases = geometries.map((g) => {
  const all = countries.getName(g.id, 'en', { select: 'all' }) ?? [];
  return [...new Set(all)].filter((a) => a !== g.properties.name);
});

mkdirSync('public/data', { recursive: true });
writeFileSync('public/data/world.json', JSON.stringify(topo));
writeFileSync(
  'public/data/countries.json',
  JSON.stringify({ codes, names: geometries.map((g) => g.properties.name), aliases, centroids, dist }),
);
console.log(`wrote ${n} countries`);

// Alpha-2 → alpha-3 lookup for the Python pipeline (CLDR uses alpha-2 territory codes).
mkdirSync('pipeline/.cache', { recursive: true });
writeFileSync(
  'pipeline/.cache/iso2to3.json',
  JSON.stringify({ ...Object.fromEntries(codes.map((a3) => [countries.alpha3ToAlpha2(a3) ?? a3, a3])), XK: 'XKX' }),
);
