// Picks the day's puzzle without a server: everyone with the same date, mode and pool
// lands on the same puzzle.

/** Day 1 of Hearabouts. Puzzle numbers count from here. */
export const EPOCH = '2026-12-12';

/** The player's local calendar date as YYYY-MM-DD. */
export function dateKey(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Whole days since 1970-01-01 for a YYYY-MM-DD key (timezone-free). */
export function dayNumber(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function puzzleNumber(key: string): number {
  return dayNumber(key) - dayNumber(EPOCH) + 1;
}

/** cyrb53: a fast, well-mixed 53-bit string hash. */
export function hash(str: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Seeded PRNG (mulberry32), so every device builds the same order. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(xs: T[], rand: () => number): T[] {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
  return xs;
}

/** How recently seen a language must not be at the start of the next round. */
export const LANG_GAP = 10;

/**
 * An order to play the whole pool in, given each puzzle's language. It goes in rounds:
 * each round has one unused sentence from every language that has one left, so a
 * language comes back only after all the others have had a turn, and no sentence
 * repeats until the pool is used up. Languages from the end of one round are moved
 * to the back of the next, so the same language is never close to itself.
 */
export function playOrder(langs: string[], seed: string): number[] {
  const rand = rng(hash(seed));
  const byLang = new Map<string, number[]>();
  langs.forEach((l, i) => byLang.set(l, [...(byLang.get(l) ?? []), i]));
  for (const idx of byLang.values()) shuffle(idx, rand);
  const order: number[] = [];
  for (let r = 0; ; r++) {
    const round = shuffle([...byLang.values()].filter((idx) => r < idx.length).map((idx) => idx[r]), rand);
    if (!round.length) return order;
    const recent = new Set(order.slice(-LANG_GAP).map((i) => langs[i]));
    order.push(...round.filter((i) => !recent.has(langs[i])), ...round.filter((i) => recent.has(langs[i])));
  }
}

/**
 * The day's puzzle: day 1 is the first entry of a play order, day 2 the second, and
 * so on, so nothing repeats until the whole pool has been played. Each pass through
 * the pool gets a fresh order.
 */
export function dailyIndex(key: string, mode: string, langs: string[]): number {
  const n = puzzleNumber(key) - 1;
  const cycle = Math.floor(n / langs.length);
  const pos = n - cycle * langs.length;
  return playOrder(langs, `${mode}:${cycle}`)[pos];
}

export function msUntilTomorrow(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next.getTime() - now.getTime();
}
