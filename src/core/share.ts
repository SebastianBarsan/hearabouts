import { bandInfo, MAX_GUESSES, type GuessResult } from './scoring.ts';

/** Spoiler-free result, e.g. "Hearabouts #12 · Script 🟨🟩 2/3 +🗣️" (🗣️: language named in the bonus round). */
export function shareText(num: number, mode: string, results: GuessResult[], url?: string, named = false): string {
  const won = results.some((r) => r.correct);
  const grid = results.map((r) => bandInfo(r.band).emoji).join('');
  const score = `${won ? results.length : 'X'}/${MAX_GUESSES}`;
  const line = `Hearabouts #${num} · ${mode} ${grid} ${score}${won && named ? ' +🗣️' : ''}`;
  return url ? `${line}\n${url}` : line;
}
