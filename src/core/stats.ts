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

/** Count a correctly named language once per day. */
export function recordNamed(s: Stats, day: number): Stats {
  if (s.lastNamedDay != null && day <= s.lastNamedDay) return s;
  return { ...s, named: (s.named ?? 0) + 1, lastNamedDay: day };
}
