// Practice mode: unlimited extra puzzles that never count toward the daily stats.
import { dailyIndex, dateKey, LANG_GAP } from './daily.ts';

/** How many upcoming days' puzzles practice holds back, so it never spoils a daily. */
export const DAILY_GUARD_DAYS = 31;

/** Pool indices of the daily puzzles from `key` (today) through the next days. */
export function upcomingDailies(key: string, mode: string, langs: string[], days = DAILY_GUARD_DAYS): Set<number> {
  const [y, m, d] = key.split('-').map(Number);
  return new Set(Array.from({ length: days }, (_, i) => dailyIndex(dateKey(new Date(y, m - 1, d + i)), mode, langs)));
}

/**
 * The next practice puzzle. It goes through the whole pool before repeating, skips
 * held-back dailies and the current puzzle, and avoids the last few languages played.
 * Returns the pick and the updated list of puzzles seen this pass.
 */
export function pickPractice(
  langs: string[], seen: number[], blocked: Set<number>, current: number | null, rand: () => number = Math.random,
): { index: number; seen: number[] } {
  const all = langs.map((_, i) => i).filter((i) => i !== current);
  const allowed = all.filter((i) => !blocked.has(i));
  const open = allowed.length ? allowed : all.length ? all : langs.map((_, i) => i);
  let unseen = open.filter((i) => !seen.includes(i));
  if (!unseen.length) { seen = []; unseen = open; }
  const recent = new Set(seen.slice(-LANG_GAP).map((i) => langs[i]));
  const fresh = unseen.filter((i) => !recent.has(langs[i]));
  const from = fresh.length ? fresh : unseen;
  const index = from[Math.floor(rand() * from.length)];
  return { index, seen: [...seen, index] };
}
