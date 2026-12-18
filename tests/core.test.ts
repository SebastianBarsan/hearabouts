// Acceptance checks for the game logic. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dailyIndex, dayNumber, playOrder, puzzleNumber, EPOCH, LANG_GAP } from '../src/core/daily.ts';
import { Geo, bearing, compassPoint, type CountryData } from '../src/core/geo.ts';
import { bandFor, evaluateGuess } from '../src/core/scoring.ts';
import { shareText } from '../src/core/share.ts';
import { emptyStats, recordResult, recordNamed, currentStreak, emptyPracticeStats, recordPractice, recordPracticeNamed } from '../src/core/stats.ts';
import { pickPractice, upcomingDailies, DAILY_GUARD_DAYS } from '../src/core/practice.ts';
import { findLanguage, nameKeys, suggestLanguages, type NamedLanguage } from '../src/core/language.ts';
import { countryEntries, fold, searchCountries } from '../src/core/search.ts';

const read = (p: string) => JSON.parse(readFileSync(new URL(`../public/data/${p}`, import.meta.url), 'utf8'));
const geo = new Geo(read('countries.json') as CountryData);
const languages: (NamedLanguage & { answers: string[] })[] = read('languages.json');
const pool: { id: number; lang: string; text: string; translation_en: string }[] = read('script_pool.json');

const langs = pool.map((p) => p.lang);
const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

test('same date and mode always give the same puzzle', () => {
  for (const key of ['2026-12-12', '2027-01-01', '2030-06-15', '2020-01-01']) {
    const i = dailyIndex(key, 'read', langs);
    assert.equal(i, dailyIndex(key, 'read', langs));
    assert.ok(i >= 0 && i < pool.length);
  }
  assert.notDeepEqual(playOrder(langs, 'read:0').slice(0, 10), playOrder(langs, 'hear:0').slice(0, 10));
});

test('no puzzle repeats until the whole pool has been played', () => {
  for (const start of [0, pool.length]) {
    const seen = new Set<number>();
    for (let d = 0; d < pool.length; d++) seen.add(dailyIndex(addDays(EPOCH, start + d), 'read', langs));
    assert.equal(seen.size, pool.length);
  }
  const order = playOrder(langs, 'x');
  assert.deepEqual([...order].sort((a, b) => a - b), pool.map((_, i) => i));
});

test('the same language is never close to itself', () => {
  const order = playOrder(langs, 'read:0');
  const last = new Map<string, number>();
  order.forEach((idx, pos) => {
    const prev = last.get(langs[idx]);
    assert.ok(prev === undefined || pos - prev > LANG_GAP, `${langs[idx]} repeats after ${pos - prev!} days`);
    last.set(langs[idx], pos);
  });
});

test('puzzle numbers count from the epoch', () => {
  assert.equal(puzzleNumber(EPOCH), 1);
  assert.equal(puzzleNumber('2026-12-13'), 2);
  assert.equal(dayNumber('2027-03-28') - dayNumber('2027-03-27'), 1); // across a DST change
});

test('any listed country is correct; distance goes to the nearest answer', () => {
  const swahili = ['TZA', 'KEN', 'UGA', 'COD'];
  for (const a of swahili) assert.equal(evaluateGuess(geo, a, swahili).correct, true);
  const r = evaluateGuess(geo, 'RWA', swahili); // Rwanda touches Tanzania, Uganda, DR Congo
  assert.equal(r.correct, false);
  assert.equal(r.km, 0);
  assert.equal(r.band, 'touching');
  const far = evaluateGuess(geo, 'FRA', ['MNG']);
  assert.equal(far.km, geo.distance('FRA', 'MNG'));
  const multi = evaluateGuess(geo, 'IRL', ['ESP', 'MEX']);
  assert.equal(multi.nearest, 'ESP');
  assert.equal(multi.km, Math.min(geo.distance('IRL', 'ESP'), geo.distance('IRL', 'MEX')));
});

test('border distances are sane', () => {
  assert.equal(geo.distance('FRA', 'DEU'), 0);
  assert.ok(geo.distance('GBR', 'FRA') < 60);
  assert.ok(geo.distance('MLT', 'ITA') < 120);
  assert.ok(geo.distance('AUS', 'NZL') > 400 && geo.distance('AUS', 'NZL') < 1500);
  assert.equal(geo.distance('JPN', 'KOR'), geo.distance('KOR', 'JPN'));
});

test('arrow bearings point the right way', () => {
  assert.equal(compassPoint(bearing(geo.centroid('ESP'), geo.centroid('FRA'))), 'NE');
  assert.equal(compassPoint(bearing(geo.centroid('EGY'), geo.centroid('ZAF'))), 'S');
  assert.equal(compassPoint(bearing(geo.centroid('BRA'), geo.centroid('PER'))), 'W');
});

test('hot/cold bands', () => {
  assert.equal(bandFor(0, true), 'correct');
  assert.equal(bandFor(0, false), 'touching');
  assert.equal(bandFor(499, false), 'hot');
  assert.equal(bandFor(500, false), 'warm');
  assert.equal(bandFor(2999, false), 'mild');
  assert.equal(bandFor(5999, false), 'cool');
  assert.equal(bandFor(6000, false), 'cold');
});

test('share text has no spoilers', () => {
  const results = [evaluateGuess(geo, 'DEU', ['GEO']), evaluateGuess(geo, 'GEO', ['GEO'])];
  const text = shareText(12, 'Script', results);
  assert.match(text, /^Hearabouts #12 · Script \S+🟩 2\/3$/u);
  assert.ok(!/Georgia|Germany|GEO|DEU/.test(text));
  assert.match(shareText(12, 'Script', results, undefined, true), / 2\/3 \+🗣️$/u);
  assert.doesNotMatch(shareText(12, 'Script', results.slice(0, 1), undefined, true), /🗣️/u); // lost: no bonus
});

test('bonus round only accepts exact language names and aliases', () => {
  const named = (text: string) => findLanguage(text, languages)?.name ?? null;
  assert.equal(named('mongolian'), 'Mongolian');
  assert.equal(named('  The Mongolian language '), 'Mongolian');
  assert.equal(named('Farsi'), 'Persian');
  assert.equal(named('chinese'), 'Mandarin Chinese');
  assert.equal(named('Bangla'), 'Bengali');
  assert.equal(named('norwegian bokmal'), 'Norwegian Bokmål');
  assert.equal(named('Mongolain'), null); // typo
  assert.equal(named('Klingon'), null);
  assert.equal(named(''), null);
});

test('bonus suggestions put the closest names first', () => {
  const top = (text: string) => suggestLanguages(text, languages).map((s) => s.lang.name);
  assert.equal(top('mon')[0], 'Mongolian');
  assert.equal(top('Mongolain')[0], 'Mongolian'); // a typo still finds it
  assert.ok(top('Czehc').includes('Czech')); // swapped letters too
  assert.equal(top('fars')[0], 'Persian');
  assert.equal(suggestLanguages('fars', languages)[0].via, 'Farsi');
  assert.ok(top('malay').slice(0, 2).includes('Malayalam'));
  assert.deepEqual(top('zzzzz'), []);
  assert.ok(top('a').length <= 6);
});

test('no bonus-round name belongs to two languages', () => {
  const owner = new Map<string, string>();
  for (const l of languages) {
    for (const k of nameKeys(l)) {
      assert.ok(!owner.has(k) || owner.get(k) === l.name, `"${k}" names ${owner.get(k)} and ${l.name}`);
      owner.set(k, l.name);
    }
  }
});

test('streaks', () => {
  let s = emptyStats();
  s = recordResult(s, 100, true, 1);
  s = recordResult(s, 101, true, 2);
  s = recordResult(s, 101, false, 3); // same day again: ignored
  assert.equal(s.streak, 2);
  assert.equal(s.played, 2);
  assert.equal(currentStreak(s, 102), 2);
  assert.equal(currentStreak(s, 103), 0);
  s = recordResult(s, 102, false, 3);
  assert.deepEqual([s.streak, s.maxStreak, s.dist[3]], [0, 2, 1]);
  s = recordNamed(s, 101);
  s = recordNamed(s, 101); // same day again: ignored
  assert.equal(s.named, 1);
});

test('every puzzle has a language whose answers are on the map', () => {
  const byCode = new Map(languages.map((l) => [l.code, l]));
  for (const p of pool) {
    const lang = byCode.get(p.lang);
    assert.ok(lang, `puzzle ${p.id}: unknown language ${p.lang}`);
    assert.ok(lang.answers.length && lang.answers.every((a) => geo.has(a)), `${lang.name} answers`);
  }
});

test('no clue or translation names its answer country or language', () => {
  const byCode = new Map(languages.map((l) => [l.code, l]));
  for (const p of pool) {
    const lang = byCode.get(p.lang)!;
    const words = [lang.name.split(' ')[0], ...lang.answers.flatMap((a) => [geo.name(a), ...geo.aliases(a)])];
    for (const w of words) {
      const re = new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
      assert.ok(!re.test(p.translation_en), `puzzle ${p.id} (${lang.name}) mentions ${w}`);
      assert.ok(!re.test(p.text), `puzzle ${p.id} (${lang.name}) mentions ${w}`);
    }
    assert.ok(!/[0-9]/.test(p.text), `puzzle ${p.id} has digits`);
  }
});

// ---- Hear mode ------------------------------------------------------------------------
const audioPool: {
  id: string; lang: string; duration: number; lufs: number; peaks: number[]; transcript: string; translation_en: string;
}[] = read('audio_pool.json');
// Reviewing is optional (unreviewed languages publish their best clips by DNSMOS), but a clip
// rejected by hand must never reach the game.
const rejected: string[] = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../pipeline/audio_approved.json', import.meta.url), 'utf8')).rejected;
  } catch {
    return [];
  }
})();

test('no audio clip was rejected by hand, and each is within 1 LU of -16 LUFS', () => {
  const bad = new Set(rejected);
  for (const c of audioPool) {
    assert.ok(!bad.has(c.id), `${c.id} was rejected in pipeline/audio_approved.json`);
    assert.ok(Math.abs(c.lufs + 16) <= 1, `${c.id} is ${c.lufs} LUFS`);
    assert.ok(c.duration >= 4 && c.duration <= 10, `${c.id} lasts ${c.duration}s`);
    for (const ext of ['opus', 'mp3']) {
      assert.ok(readFileSync(new URL(`../public/audio/${c.id}.${ext}`, import.meta.url)).length > 1000, `${c.id}.${ext}`);
    }
  }
  assert.equal(new Set(audioPool.map((c) => c.id)).size, audioPool.length);
});

test('every audio clip has a language whose answers are on the map, and gives nothing away', () => {
  const byCode = new Map(languages.map((l) => [l.code, l]));
  for (const c of audioPool) {
    const lang = byCode.get(c.lang);
    assert.ok(lang, `${c.id}: unknown language ${c.lang}`);
    assert.ok(lang.answers.length && lang.answers.every((a) => geo.has(a)), `${lang.name} answers`);
    const words = [lang.name.split(' ')[0], ...lang.answers.flatMap((a) => [geo.name(a), ...geo.aliases(a)])];
    for (const w of words) {
      const re = new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
      assert.ok(!re.test(c.translation_en), `${c.id} (${lang.name}) mentions ${w}`);
      assert.ok(!re.test(c.transcript), `${c.id} (${lang.name}) mentions ${w}`);
    }
  }
});

test('hear and read days are independent but repeat-free', () => {
  if (!audioPool.length) return;
  const hl = audioPool.map((c) => c.lang);
  const seen = new Set<number>();
  for (let d = 0; d < audioPool.length; d++) seen.add(dailyIndex(addDays(EPOCH, d), 'hear', hl));
  assert.equal(seen.size, audioPool.length);
});

// ---- Flag mode ------------------------------------------------------------------------
const flagPool: { id: number; code: string; twins?: string[] }[] = read('flag_pool.json');

test('every flag is a country on the map with its own SVG that names no country', () => {
  assert.ok(flagPool.length > 200, `only ${flagPool.length} flags`);
  assert.equal(new Set(flagPool.map((f) => f.id)).size, flagPool.length);
  assert.equal(new Set(flagPool.map((f) => f.code)).size, flagPool.length);
  for (const f of flagPool) {
    assert.ok(geo.has(f.code), `${f.code} is not on the map`);
    for (const t of f.twins ?? []) {
      assert.ok(geo.has(t), `twin ${t} is not on the map`);
      assert.ok(flagPool.find((g) => g.code === t)?.twins?.includes(f.code), `${f.code} and ${t} are not twinned both ways`);
    }
    assert.match(String(f.id), /^\d+$/);
    const svg = readFileSync(new URL(`../public/flags/${f.id}.svg`, import.meta.url), 'utf8');
    assert.ok(svg.startsWith('<svg'), `${f.id}.svg is not an SVG`);
    assert.ok(!/flag-icons|<title/i.test(svg), `${f.id}.svg (${f.code}) gives its country away`);
  }
});

test('flag days are repeat-free', () => {
  const codes = flagPool.map((f) => f.code);
  const seen = new Set<number>();
  for (let d = 0; d < flagPool.length; d++) seen.add(dailyIndex(addDays(EPOCH, d), 'flag', codes));
  assert.equal(seen.size, flagPool.length);
});

test('practice never serves an upcoming daily and goes through the pool before repeating', () => {
  const today = addDays(EPOCH, 40);
  const blocked = upcomingDailies(today, 'read', langs);
  for (let d = 0; d < DAILY_GUARD_DAYS; d++) assert.ok(blocked.has(dailyIndex(addDays(today, d), 'read', langs)));
  let seen: number[] = [];
  let current: number | null = null;
  const picked = new Set<number>();
  const open = pool.length - blocked.size;
  for (let n = 0; n < open; n++) {
    const r = pickPractice(langs, seen, blocked, current);
    assert.ok(!blocked.has(r.index), 'served an upcoming daily');
    assert.notEqual(r.index, current);
    picked.add(r.index);
    ({ seen } = r);
    current = r.index;
  }
  assert.equal(picked.size, open, 'repeated a puzzle before the pool ran out');
  const again = pickPractice(langs, seen, blocked, current); // pool used up: starts a new pass
  assert.equal(again.seen.length, 1);
});

test('practice stats are separate and count wins in a row', () => {
  let s = emptyPracticeStats();
  s = recordPractice(s, true, 2);
  s = recordPractice(s, true, 1);
  s = recordPractice(s, false, 3);
  s = recordPractice(s, true, 3);
  assert.deepEqual(
    { played: s.played, wins: s.wins, streak: s.streak, maxStreak: s.maxStreak, dist: s.dist },
    { played: 4, wins: 3, streak: 1, maxStreak: 2, dist: [1, 1, 1, 1] },
  );
  s = recordPracticeNamed(recordPracticeNamed(s)); // no day to dedupe on: each one counts
  assert.equal(s.named, 2);
});

test('country search finds names and aliases, starts of words first', () => {
  const entries = countryEntries(geo);
  const codes = (text: string) => searchCountries(text, entries).map((e) => e.code);
  assert.equal(codes('germ')[0], 'DEU');
  assert.equal(codes('  GERMANY ')[0], 'DEU');
  assert.ok(codes("cote d'iv").includes('CIV')); // accents and apostrophes optional
  assert.ok(codes('côte').includes('CIV'));
  assert.ok(codes('ivory').includes('CIV')); // alias
  assert.ok(codes('guinea bissau').includes('GNB')); // a space for the hyphen
  assert.ok(codes('kingdom').includes('GBR')); // a later word
  assert.ok(codes('usa').includes('USA'));
  const land = codes('land');
  assert.ok(land.length > 0 && land.length <= 6);
  assert.deepEqual(codes(''), []);
  assert.deepEqual(codes(' -- '), []);
  assert.equal(fold("  Côte d'Ivoire "), 'cote d ivoire');
});
