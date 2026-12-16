import { MAX_GUESSES } from './scoring.ts';

/** What daily and practice stats both keep. */
interface BaseStats {
  played: number;
  wins: number;
  streak: number;
  maxStreak: number;
  /** Wins in 1..MAX_GUESSES guesses, then losses. */
  dist: number[];
  /** Bonus round: languages named correctly. */
  named: number;
}

export interface Stats extends BaseStats {
  /** dayNumber of the last finished game, so a day is never counted twice. */
  lastDay: number | null;
  lastWonDay: number | null;
  /** The last day a named language was counted. */
  lastNamedDay: number | null;
}

/** Practice results, kept apart from the daily stats. The streak is wins in a row. */
export type PracticeStats = BaseStats;

const emptyBase = (): BaseStats => ({
  played: 0, wins: 0, streak: 0, maxStreak: 0, dist: new Array(MAX_GUESSES + 1).fill(0), named: 0,
});

export function emptyStats(): Stats {
  return { ...emptyBase(), lastDay: null, lastWonDay: null, lastNamedDay: null };
}

export function emptyPracticeStats(): PracticeStats {
  return emptyBase();
}

/** Count one finished game: played, wins and the guess distribution. The streak is up to the caller. */
function addGame<S extends BaseStats>(s: S, won: boolean, guesses: number): S {
  const dist = [...s.dist];
  dist[won ? guesses - 1 : MAX_GUESSES]++;
  return { ...s, played: s.played + 1, wins: s.wins + (won ? 1 : 0), dist };
}

export function recordResult(s: Stats, day: number, won: boolean, guesses: number): Stats {
  if (s.lastDay !== null && day <= s.lastDay) return s;
  const next = { ...addGame(s, won, guesses), lastDay: day };
  if (won) {
    next.streak = s.lastWonDay === day - 1 ? s.streak + 1 : 1;
    next.maxStreak = Math.max(s.maxStreak, next.streak);
    next.lastWonDay = day;
  } else {
    next.streak = 0;
  }
  return next;
}

/** The streak as of today: it lapses once a whole day goes by without a win. */
export function currentStreak(s: Stats, today: number): number {
  return s.lastWonDay !== null && s.lastWonDay >= today - 1 ? s.streak : 0;
}

export function recordPractice(s: PracticeStats, won: boolean, guesses: number): PracticeStats {
  const streak = won ? s.streak + 1 : 0;
  return { ...addGame(s, won, guesses), streak, maxStreak: Math.max(s.maxStreak, streak) };
}

/** Count a correctly named language once per day. */
export function recordNamed(s: Stats, day: number): Stats {
  if (s.lastNamedDay !== null && day <= s.lastNamedDay) return s;
  return { ...s, named: s.named + 1, lastNamedDay: day };
}

/** Count a correctly named language in practice (no day to dedupe on). */
export function recordPracticeNamed(s: PracticeStats): PracticeStats {
  return { ...s, named: s.named + 1 };
}
