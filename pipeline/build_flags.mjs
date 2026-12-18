// Builds Flag mode's pool from the flag-icons package (MIT):
//   public/flags/<id>.svg       one flag per playable country, named by an opaque id
//   public/data/flag_pool.json  [{ id, code, twins? }] where twins are countries whose
//                               flag is almost the same, so they count as correct too
// Run with: npm run data:flags  (after data:geo, which writes countries.json)
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const iso = require('i18n-iso-countries');
const FLAGS = new URL('../node_modules/flag-icons/flags/4x3/', import.meta.url);
const OUT = new URL('../public/flags/', import.meta.url);
const { codes, names } = JSON.parse(readFileSync(new URL('../public/data/countries.json', import.meta.url), 'utf8'));

// Places on the map with no flag of their own: they fly their parent's flag, or have no
// official one (Antarctica). Saint Helena's flag-icons file is the Union Jack.
const SKIP = new Set(['ATA', 'HMD', 'BLM', 'MAF', 'SPM', 'WLF', 'SHN']);
// Flags that are practically the same: guessing either counts.
const TWINS = [['TCD', 'ROU'], ['MCO', 'IDN']];
// ISO 3166 has no Kosovo; flag-icons uses the user-assigned XK.
const ALPHA2 = { XKX: 'xk' };

/** Stable 6-digit id per country, so practice progress survives a rebuild. */
function idFor(code) {
  let h = 2166136261;
  for (const ch of `hearabouts-flag:${code}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return 100000 + ((h >>> 0) % 900000);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const pool = [];
const ids = new Set();
for (const code of codes) {
  if (SKIP.has(code)) continue;
  const a2 = ALPHA2[code] ?? iso.alpha3ToAlpha2(code)?.toLowerCase();
  const src = a2 && new URL(`${a2}.svg`, FLAGS);
  if (!src || !existsSync(src)) throw new Error(`No flag for ${code}`);
  const id = idFor(code);
  if (ids.has(id)) throw new Error(`Id clash for ${code}`);
  ids.add(id);
  // The root id names the country (id="flag-icons-fr"): drop it so the file gives nothing away.
  const svg = readFileSync(src, 'utf8').replace(/ id="flag-icons-[a-z-]+"/, '');
  writeFileSync(new URL(`${id}.svg`, OUT), svg);
  const twins = TWINS.flatMap((pair) => (pair.includes(code) ? pair.filter((c) => c !== code) : []));
  pool.push({ id, code, ...(twins.length && { twins }) });
}
pool.sort((a, b) => a.id - b.id);
writeFileSync(new URL('../public/data/flag_pool.json', import.meta.url), JSON.stringify(pool, null, 1) + '\n');
console.log(`${pool.length} flags; skipped ${[...SKIP].map((c) => names[codes.indexOf(c)]).join(', ')}`);
