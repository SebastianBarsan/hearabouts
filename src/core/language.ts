// Bonus round: the player names the puzzle's language. Only exact names (or listed
// aliases such as Farsi) count; the suggestion list helps them find the spelling.

export interface NamedLanguage {
  code: string;
  name: string;
  aliases?: string[];
}

/** "  The Norwegian-Bokmål language " -> "norwegian bokmal" */
export function normName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .replace(/\b(the|language|lang)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function nameKeys(l: NamedLanguage): string[] {
  return [l.name, ...(l.aliases ?? [])].map(normName).filter(Boolean);
}

/** Edits to turn a into b, where a swapped pair of letters ("Czehc") counts as one. */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** The language this text names exactly (any case, accents optional, aliases allowed), or null. */
export function findLanguage<T extends NamedLanguage>(text: string, all: T[]): T | null {
  const q = normName(text);
  return (q && all.find((l) => nameKeys(l).includes(q))) || null;
}

/**
 * The languages closest to what has been typed so far, best first: names starting
 * with it, then names with a word starting with it, then names containing it, then
 * near misses (a typo or two). `via` is the alias that matched, if not the name.
 */
export function suggestLanguages<T extends NamedLanguage>(text: string, all: T[], limit = 6): { lang: T; via?: string }[] {
  const q = normName(text);
  if (!q) return [];
  const scored: { lang: T; via?: string; score: number }[] = [];
  for (const l of all) {
    let best = Infinity, via: string | undefined;
    [l.name, ...(l.aliases ?? [])].forEach((raw, i) => {
      const k = normName(raw);
      const score = k.startsWith(q) ? 0
        : k.includes(` ${q}`) ? 1
        : q.length >= 3 && k.includes(q) ? 2
        : q.length >= 3 && editDistance(q, k.slice(0, q.length)) <= (q.length >= 6 ? 2 : 1) ? 3 + editDistance(q, k.slice(0, q.length))
        : Infinity;
      if (score < best) { best = score; via = i ? raw : undefined; }
    });
    if (best < Infinity) scored.push({ lang: l, via, score: best });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.lang.name.localeCompare(b.lang.name))
    .slice(0, limit)
    .map(({ lang, via }) => ({ lang, via }));
}
