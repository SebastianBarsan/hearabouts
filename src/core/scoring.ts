import { bearing, haversine, type Geo } from './geo.ts';

export const MAX_GUESSES = 3;

export type Band = 'correct' | 'touching' | 'hot' | 'warm' | 'mild' | 'cool' | 'cold';

/** Hot/cold bands for a wrong guess, by border distance to the nearest answer. */
export const BANDS: { band: Band; below: number; label: string; emoji: string }[] = [
  { band: 'touching', below: 1, label: 'Touching', emoji: '🟥' },
  { band: 'hot', below: 500, label: 'Hot', emoji: '🟧' },
  { band: 'warm', below: 1500, label: 'Warm', emoji: '🟨' },
  { band: 'mild', below: 3000, label: 'Mild', emoji: '🟪' },
  { band: 'cool', below: 6000, label: 'Cool', emoji: '🟦' },
  { band: 'cold', below: Infinity, label: 'Cold', emoji: '⬛' },
];
export const CORRECT = { band: 'correct' as Band, label: 'Correct', emoji: '🟩' };

export function bandFor(km: number, correct: boolean): Band {
  if (correct) return 'correct';
  return BANDS.find((b) => km < b.below)!.band;
}

export function bandInfo(band: Band) {
  return band === 'correct' ? CORRECT : BANDS.find((b) => b.band === band)!;
}

export interface GuessResult {
  code: string;
  correct: boolean;
  /** Border-to-border km to the nearest answer (0 when correct or touching). */
  km: number;
  /** Bearing from the guess's centre to the nearest answer's centre; null when correct. */
  bearing: number | null;
  nearest: string;
  band: Band;
}

export function evaluateGuess(geo: Geo, guess: string, answers: string[]): GuessResult {
  if (answers.includes(guess)) {
    return { code: guess, correct: true, km: 0, bearing: null, nearest: guess, band: 'correct' };
  }
  // Nearest answer by border distance; break ties (e.g. several touching) by centre distance.
  const from = geo.centroid(guess);
  let nearest = answers[0], km = Infinity, tie = Infinity;
  for (const a of answers) {
    const d = geo.distance(guess, a);
    const c = haversine(from, geo.centroid(a));
    if (d < km || (d === km && c < tie)) {
      nearest = a; km = d; tie = c;
    }
  }
  return {
    code: guess,
    correct: false,
    km,
    bearing: bearing(from, geo.centroid(nearest)),
    nearest,
    band: bandFor(km, false),
  };
}

export function isOver(results: GuessResult[]): boolean {
  return results.some((r) => r.correct) || results.length >= MAX_GUESSES;
}
