// Text matching for the type-ahead boxes: the country search here, and the language
// bonus round in language.ts, which builds on fold().
import type { Geo } from './geo.ts';

/** "Côte d'Ivoire" -> "cote d ivoire": no accents, lower case, words of a-z split by single spaces. */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();
}

export interface CountryEntry {
  code: string;
  name: string;
  /** The folded name and aliases. */
  keys: string[];
}

export function countryEntries(geo: Geo): CountryEntry[] {
  return geo.codes.map((code) => ({ code, name: geo.name(code), keys: [geo.name(code), ...geo.aliases(code)].map(fold) }));
}

/**
 * The countries matching what has been typed so far: names or aliases that start with
 * it, or have a word that does, then those that contain it anywhere.
 */
export function searchCountries(text: string, entries: CountryEntry[], limit = 6): CountryEntry[] {
  const q = fold(text);
  if (!q) return [];
  const starts = entries.filter((e) => e.keys.some((k) => k.startsWith(q) || k.includes(` ${q}`)));
  const contains = entries.filter((e) => !starts.includes(e) && e.keys.some((k) => k.includes(q)));
  return [...starts, ...contains].slice(0, limit);
}
