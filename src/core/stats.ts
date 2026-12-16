import { MAX_GUESSES } from './scoring.ts';

export interface Stats {
  played: number;
  wins: number;
  streak: number;
  maxStreak: number;
  /** dayNumber of the last finished game, so a day is never counted twice. */
  lastDay: number | null;
  lastWonDay: number | null;
  /** Wins in 1..MAX_GUESSES guesses, then losses. */
  dist: number[];
  /** Bonus round: languages named correctly, and the day that was last counted. */
  named?: number;
  lastNamedDay?: number | null;
}

export function emptyStats(): Stats {
  return {
    played: 0, wins: 0, streak: 0, maxStreak: 0,
    lastDay: null, lastWonDay: null, dist: new Array(MAX_GUESSES + 1).fill(0),
  };
}

export function recordResult(s: Stats, day: number, won: boolean, guesses: number): Stats {
  if (s.lastDay !== null && day <= s.lastDay) return s;
  const next: Stats = { ...s, dist: [...s.dist], played: s.played + 1, lastDay: day };
  if (won) {
    next.wins++;
    next.streak = s.lastWonDay === day - 1 ? s.streak + 1 : 1;
    next.maxStreak = Math.max(next.maxStreak, next.streak);
    next.lastWonDay = day;
    next.dist[guesses - 1]++;
  } else {
    next.streak = 0;
    next.dist[MAX_GUESSES]++;
  }
  return next;
}

/** The streak as of today: it lapses once a whole day goes by without a win. */
export function currentStreak(s: Stats, today: number): number {
  return s.lastWonDay !== null && s.lastWonDay >= today - 1 ? s.streak : 0;
}

/** Practice results, kept apart from the daily stats. The streak is wins in a row. */
export interface PracticeStats {
  played: number;
  wins: number;
  streak: number;
  maxStreak: number;
  dist: number[];
  named: number;
}

export function emptyPracticeStats(): PracticeStats {
  return { played: 0, wins: 0, streak: 0, maxStreak: 0, dist: new Array(MAX_GUESSES + 1).fill(0), named: 0 };
}

export function recordPractice(s: PracticeStats, won: boolean, guesses: number): PracticeStats {
  const next: PracticeStats = { ...s, dist: [...s.dist], played: s.played + 1 };
  next.streak = won ? s.streak + 1 : 0;
  next.maxStreak = Math.max(s.maxStreak, next.streak);
  if (won) next.wins++;
  next.dist[won ? guesses - 1 : MAX_GUESSES]++;
  return next;
}

/** Count a correctly named language once per day. */
export function recordNamed(s: Stats, day: number): Stats {
  if (s.lastNamedDay != null && day <= s.lastNamedDay) return s;
  return { ...s, named: (s.named ?? 0) + 1, lastNamedDay: day };
}

/** Count a correctly named language in practice (no day to dedupe on). */
export function recordPracticeNamed(s: PracticeStats): PracticeStats {
  return { ...s, named: s.named + 1 };
}
