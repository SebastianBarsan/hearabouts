import './style.css';
import type { Topology } from 'topojson-specification';
import { dailyIndex, dateKey, dayNumber, msUntilTomorrow, puzzleNumber } from './core/daily.ts';
import { pickPractice, upcomingDailies } from './core/practice.ts';
import { compassPoint, Geo, type CountryData } from './core/geo.ts';
import { BANDS, bandInfo, evaluateGuess, isOver, MAX_GUESSES, type GuessResult } from './core/scoring.ts';
import { shareText } from './core/share.ts';
import { findLanguage, suggestLanguages } from './core/language.ts';
import { countryEntries, searchCountries } from './core/search.ts';
import {
  currentStreak, emptyPracticeStats, emptyStats, recordNamed, recordPractice, recordPracticeNamed, recordResult,
} from './core/stats.ts';
import { load, save, stored } from './core/storage.ts';
import { loadScriptFont } from './ui/fonts.ts';
import { WorldMap } from './ui/map.ts';
import { combobox } from './ui/combobox.ts';
import { ClipPlayer, clipUrl } from './ui/player.ts';

interface Language { code: string; name: string; script: string; answers: string[]; aliases?: string[] }
/** Bonus round outcome: what the player typed ('' if skipped) and whether it named the language. */
interface Bonus { guess: string; right: boolean }
interface Progress { guesses: string[]; bonus?: Bonus }
/** The practice puzzle in play: its pool index, its id (to notice a republished pool) and progress. */
interface PracticeState extends Progress { index: number; id: string }
// Only the fields the game reads. The pool files also carry source, author and licence
// for the credits page and the tests.
interface ScriptPuzzle { id: number; lang: string; text: string; translation_en: string }
interface AudioPuzzle {
  id: string; lang: string; duration: number; peaks: number[]; transcript: string; translation_en: string;
}
/** A flag to place. twins: countries whose flag is almost the same, which count as correct too. */
interface FlagPuzzle { id: number; code: string; twins?: string[] }

// 'read' is Script mode's storage key: saved progress and stats use it, so it keeps its old name.
type Mode = 'hear' | 'read' | 'flag';
const MODES: Record<Mode, { label: string; question: string; hash: string }> = {
  hear: { label: 'Hear', question: 'Where is this spoken?', hash: 'hear' },
  read: { label: 'Script', question: 'Where is this written?', hash: 'script' },
  flag: { label: 'Flag', question: 'Whose flag is this?', hash: 'flag' },
};

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function todayKey(): string {
  // ?date=YYYY-MM-DD lets you preview other days while developing.
  const q = new URLSearchParams(location.search).get('date');
  return import.meta.env.DEV && q && /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : dateKey();
}

async function getJSON<T>(name: string): Promise<T> {
  const r = await fetch(`${import.meta.env.BASE_URL}data/${name}`);
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return r.json() as Promise<T>;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(msg: string) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2200);
}

function listJoin(xs: string[]) {
  return xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

async function main() {
  const [topo, countryData, languages, scriptPool, flagPool, audioPool] = await Promise.all([
    getJSON<Topology>('world.json'),
    getJSON<CountryData>('countries.json'),
    getJSON<Language[]>('languages.json'),
    getJSON<ScriptPuzzle[]>('script_pool.json'),
    getJSON<FlagPuzzle[]>('flag_pool.json'),
    // Hear mode turns on once an audio pool has been published.
    getJSON<AudioPuzzle[]>('audio_pool.json').catch(() => [] as AudioPuzzle[]),
  ]);
  const geo = new Geo(countryData);
  const countries = countryEntries(geo);
  const key = todayKey();
  const day = dayNumber(key);
  const num = puzzleNumber(key);
  const hearReady = audioPool.length > 0;

  // ---- Shared, set up once --------------------------------------------------------
  let onMapSelect: (code: string) => void = () => {};
  const map = new WorldMap($('map'), {
    topo,
    centroids: new Map(geo.codes.map((c) => [c, geo.centroid(c)])),
    onSelect: (code) => onMapSelect(code),
  });
  $('zoom-in').onclick = () => map.zoomBy(1.8);
  $('zoom-out').onclick = () => map.zoomBy(1 / 1.8);
  $('zoom-reset').onclick = () => map.reset();

  $('legend').innerHTML = [
    `<li><i class="pip" data-band="correct"></i> Correct</li>`,
    ...BANDS.map((b, i) => {
      const lo = i === 0 ? '' : BANDS[i - 1].below;
      const range = i === 0 ? 'borders it' : b.below === Infinity ? `${lo.toLocaleString()}+ km` : `under ${b.below.toLocaleString()} km`;
      return `<li><i class="pip" data-band="${b.band}"></i> ${b.label} · ${range}</li>`;
    }),
  ].join('');
  $('help-intro').innerHTML = hearReady
    ? `Every day there are three puzzles: a voice to <strong>hear</strong>, a sentence to <strong>read</strong> and a <strong>flag</strong>. Find a country where the language is spoken, or whose flag it is. You get <strong>3 guesses</strong> for each.`
    : `Every day there are two puzzles: a sentence to <strong>read</strong> and a <strong>flag</strong>. Find a country where the language is spoken, or whose flag it is. You get <strong>3 guesses</strong> for each.`;
  $('help-btn').onclick = () => $<HTMLDialogElement>('help').showModal();
  for (const d of document.querySelectorAll('dialog')) {
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  }
  $('theme-btn').onclick = () => {
    const root = document.documentElement;
    const dark = root.dataset.theme
      ? root.dataset.theme === 'dark'
      : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    save('theme', root.dataset.theme);
  };

  // ---- Mode tabs ------------------------------------------------------------------
  const tabs: Record<Mode, HTMLButtonElement> = {
    hear: $<HTMLButtonElement>('tab-hear'), read: $<HTMLButtonElement>('tab-read'), flag: $<HTMLButtonElement>('tab-flag'),
  };
  if (!hearReady) {
    tabs.hear.disabled = true;
    tabs.hear.title = 'Coming soon';
    tabs.hear.innerHTML = 'Hear <small>soon</small>';
  }
  let game: AbortController | null = null;
  let mode: Mode = 'hear';
  function startMode(m: Mode) {
    mode = m;
    for (const [k, t] of Object.entries(tabs)) t.setAttribute('aria-selected', String(k === m));
    game?.abort();
    game = new AbortController();
    play(m, game.signal);
  }
  for (const m of Object.keys(tabs) as Mode[]) {
    tabs[m].onclick = () => {
      if (m === mode || tabs[m].disabled) return;
      const u = new URL(location.href);
      u.hash = m === 'hear' ? '' : MODES[m].hash;
      u.searchParams.delete('puzzle'); // tester mode is per mode
      history.replaceState(null, '', u);
      save('mode', m);
      startMode(m);
    };
  }
  // Hear is the default; #script (or the old #read) opens Script mode, #flag Flag mode.
  const asked = location.hash.slice(1) || load<string>('mode', 'hear');
  startMode(asked === 'flag' ? 'flag' : asked === 'script' || asked === 'read' || !hearReady ? 'read' : 'hear');

  if (!load('seenHelp', false)) {
    $<HTMLDialogElement>('help').showModal();
    save('seenHelp', true);
  }

  // ---- One mode's game --------------------------------------------------------------
  function play(m: Mode, signal: AbortSignal) {
    const { label, question } = MODES[m];
    const pool: (ScriptPuzzle | AudioPuzzle | FlagPuzzle)[] = m === 'hear' ? audioPool : m === 'read' ? scriptPool : flagPool;
    // What must not come round too often: a language, or in Flag mode the country itself.
    const langs = pool.map((p) => ('lang' in p ? p.lang : p.code));
    // Practice (?practice): unlimited extra puzzles with their own stats. The current
    // puzzle lives in storage, not the URL, so nothing on screen gives it away.
    // Testers on the dev server can also force a pool entry with ?puzzle=N.
    const params = new URLSearchParams(location.search);
    const tester = import.meta.env.DEV && /^\d+$/.test(params.get('puzzle') ?? '') ? Number(params.get('puzzle')) % pool.length : null;
    const practice = params.has('practice') || tester !== null;
    const practiceKey = `practice:${m}`;
    const seenKey = `practiceSeen:${m}`;
    const dailyStats = stored(`stats:${m}`, emptyStats);
    const practiceStats = stored(`practiceStats:${m}`, emptyPracticeStats);
    const pickNext = (current: number | null): PracticeState => {
      const r = pickPractice(langs, load<number[]>(seenKey, []), upcomingDailies(key, m, langs), current);
      save(seenKey, r.seen);
      return { index: r.index, id: String(pool[r.index].id), guesses: [] };
    };
    let state: PracticeState | null = null;
    if (practice) {
      state = load<PracticeState | null>(practiceKey, null);
      if (tester !== null && state?.index !== tester) state = { index: tester, id: String(pool[tester].id), guesses: [] };
      // A republished pool can move puzzles around: start a fresh one if it no longer matches.
      if (!state || String(pool[state.index]?.id) !== state.id) state = pickNext(null);
      save(practiceKey, state);
    }
    const index = state ? state.index : dailyIndex(key, m, langs);
    const puzzle = pool[index];
    const lang = 'lang' in puzzle ? languages.find((l) => l.code === puzzle.lang)! : null;
    const answers = (lang ? lang.answers : [(puzzle as FlagPuzzle).code, ...((puzzle as FlagPuzzle).twins ?? [])])
      .filter((a) => geo.has(a));
    const on = { signal };

    // Clean slate from the other mode.
    map.clear();
    map.reset();
    $('guesses').innerHTML = '';
    $('result').hidden = true;
    $('result').innerHTML = '';
    for (const b of document.querySelectorAll('.skip')) b.remove();

    // ---- Clue -------------------------------------------------------------------
    document.title = practice ? `Hearabouts practice · ${label}` : `Hearabouts #${num} · ${label}`;
    $('puzzle-no').textContent = practice ? 'practice' : `#${num}`;
    $('clue-q').textContent = question;
    $('stats-mode').textContent = label;
    document.body.classList.toggle('practicing', practice);

    /** Switch between practice and the daily in place, keeping the mode. */
    const goTo = (toPractice: boolean) => {
      const u = new URL(location.href);
      u.searchParams.delete('puzzle');
      if (toPractice) u.searchParams.set('practice', '');
      else u.searchParams.delete('practice');
      history.replaceState(null, '', u.toString().replace('practice=', 'practice'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
      startMode(m);
    };
    const nextPractice = () => {
      save(practiceKey, pickNext(index));
      goTo(true);
    };
    const headBtn = (text: string, title: string, onclick: () => void) => {
      const b = document.createElement('button');
      b.className = 'skip';
      b.textContent = text;
      b.title = title;
      b.onclick = onclick;
      $('pips').before(b);
    };
    if (practice) {
      headBtn('← Daily', "Back to today's puzzle", () => goTo(false));
      headBtn('Skip →', 'Skip this one (not counted)', nextPractice);
    } else if (import.meta.env.DEV) {
      headBtn('Practice →', 'Tester shortcut: go to practice', () => goTo(true));
    }

    const clue = $('clue-text');
    const playerEl = $('player');
    const flagEl = $<HTMLImageElement>('flag');
    flagEl.hidden = !('code' in puzzle);
    let player: ClipPlayer | null = null;
    let revealText = '';
    let revealFont = '';
    if ('code' in puzzle) {
      clue.hidden = true;
      clue.textContent = '';
      playerEl.hidden = true;
      flagEl.src = `${import.meta.env.BASE_URL}flags/${puzzle.id}.svg`;
    } else if ('text' in puzzle) {
      clue.hidden = false;
      playerEl.hidden = true;
      clue.textContent = puzzle.text;
      clue.style.fontFamily = loadScriptFont(lang!.script, puzzle.text);
      revealText = puzzle.text;
      revealFont = clue.style.fontFamily;
    } else {
      clue.hidden = true;
      clue.textContent = '';
      playerEl.hidden = false;
      player = new ClipPlayer(playerEl, clipUrl(import.meta.env.BASE_URL, puzzle.id), puzzle.peaks, puzzle.duration, signal);
      revealText = puzzle.transcript;
      revealFont = ''; // loaded at the reveal, so the transcript's characters aren't fetched up front
      // Space plays and pauses when the player isn't typing.
      document.addEventListener('keydown', (e) => {
        const t = e.target as HTMLElement;
        if (e.key !== ' ' || t.closest('input, button, textarea, [role="slider"], dialog')) return;
        e.preventDefault();
        player!.toggle();
      }, on);
    }

    // ---- State ------------------------------------------------------------------
    const progressKey = `${m}:${key}`;
    const saved: Progress = state ?? load<Progress>(progressKey, { guesses: [] });
    const saveProgress = () => {
      const p: Progress = { guesses: results.map((x) => x.code), ...(bonus && { bonus }) };
      if (state) save(practiceKey, (state = { ...state, ...p }));
      else save(progressKey, p);
    };
    let bonus: Bonus | undefined = saved.bonus;
    const results: GuessResult[] = saved.guesses
      .filter((g) => geo.has(g))
      .slice(0, MAX_GUESSES)
      .map((g) => evaluateGuess(geo, g, answers));
    let selected: string | null = null;

    const guessBtn = $<HTMLButtonElement>('guess-btn');
    const search = $<HTMLInputElement>('search');
    search.value = '';
    guessBtn.disabled = true;
    guessBtn.textContent = 'Guess';
    onMapSelect = (code) => select(code);

    function select(code: string | null, fromSearch = false) {
      if (isOver(results)) return;
      if (code && results.some((r) => r.code === code)) {
        toast(`Already guessed ${geo.name(code)}`);
        return;
      }
      selected = code;
      map.setSelected(code);
      guessBtn.disabled = !code;
      guessBtn.textContent = code ? `Guess ${geo.name(code)}` : 'Guess';
      if (!fromSearch) search.value = '';
      if (code && fromSearch) map.zoomTo([code], 6);
    }

    function submit() {
      if (!selected || isOver(results)) return;
      const r = evaluateGuess(geo, selected, answers);
      results.push(r);
      saveProgress();
      map.setSelected(null);
      selected = null;
      search.value = '';
      guessBtn.disabled = true;
      guessBtn.textContent = 'Guess';
      render(true);
      if (isOver(results)) finish(true);
    }

    // ---- Search -----------------------------------------------------------------
    const guessed = (code: string) => results.some((r) => r.code === code);
    combobox(search, $<HTMLUListElement>('suggestions'), {
      search: (text) => searchCountries(text, countries),
      render: (e) => `${esc(e.name)}${guessed(e.code) ? ' <small>guessed</small>' : ''}`,
      disabled: (e) => guessed(e.code),
      onInput: () => select(null, true),
      onChoose: (e) => { search.value = e.name; select(e.code, true); },
      signal,
    });
    $('guess-form').addEventListener('submit', (ev) => { ev.preventDefault(); submit(); }, on);

    // ---- Rendering --------------------------------------------------------------
    function render(animateLast = false) {
      $('pips').innerHTML = Array.from({ length: MAX_GUESSES }, (_, i) => {
        const r = results[i];
        return `<i class="pip" ${r ? `data-band="${r.band}"` : ''}></i>`;
      }).join('');
      $('pips').setAttribute('aria-label', `${MAX_GUESSES - results.length} guesses left`);

      $('guesses').innerHTML = results
        .map((r, i) => {
          const info = bandInfo(r.band);
          const anim = animateLast && i === results.length - 1 ? ' new' : '';
          const dir = r.bearing === null
            ? '<span class="arrow check" aria-label="Correct">✓</span>'
            : `<span class="arrow" style="--deg:${r.bearing.toFixed(0)}deg" aria-label="Answer is to the ${compassPoint(r.bearing)}"><svg viewBox="0 0 24 24"><path d="M12 2.5 19 10h-4.5v11h-5V10H5z"/></svg></span>`;
          const dist = r.correct ? 'Correct!' : r.km === 0 ? 'Borders it' : `${r.km.toLocaleString()} km`;
          return `<li class="guess${anim}" data-band="${r.band}">
            <span class="g-num">${i + 1}</span>
            <span class="g-name">${esc(geo.name(r.code))}</span>
            <span class="g-dist">${dist}</span>
            <span class="g-band">${info.label}</span>
            ${dir}
          </li>`;
        })
        .join('');
      for (const r of results) map.setBand(r.code, r.band);
      const over = isOver(results);
      $('guess-form').hidden = over;
      map.locked = over;
    }

    function finish(fresh: boolean) {
      const won = results.some((r) => r.correct);
      if (!practice) {
        dailyStats.update((s) => recordResult(s, day, won, results.length));
      } else if (fresh) {
        // Practice has no day to dedupe on, so count only the moment it ends, not on reload.
        practiceStats.update((s) => recordPractice(s, won, results.length));
      }

      for (const a of answers) if (!results.some((r) => r.code === a)) map.setBand(a, 'answer');
      const lastWrong = [...results].reverse().find((r) => !r.correct);
      if (fresh) map.zoomTo(won ? [results[results.length - 1].code] : [lastWrong?.nearest ?? answers[0]], 4);

      showResult();
      if (fresh) setTimeout(() => $('result').scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 300);
    }

    /** The end card. After a win it first asks the bonus question and holds back the reveal. */
    function showResult(justAnswered = false) {
      const won = results.some((r) => r.correct);
      const title = won
        ? ['Spot on!', 'Nicely found!', 'Got there!'][results.length - 1]
        : 'Not this time';

      if (won && !bonus && lang) {
        $('result').innerHTML = `
          <h2>${title}</h2>
          <div class="bonus">
            <p class="bonus-q"><span class="badge">Bonus</span> Can you name the language? One try.</p>
            <form class="bonus-form" id="bonus-form" autocomplete="off">
              <div class="search">
                <input id="bonus-input" type="text" placeholder="Type the language…" aria-label="Language name"
                  role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="bonus-list"
                  autocapitalize="off" autocorrect="off" spellcheck="false" />
                <ul id="bonus-list" class="bonus-list" role="listbox" hidden></ul>
              </div>
              <button type="submit" class="primary">Check</button>
            </form>
            <button type="button" class="link" id="bonus-skip">Skip and reveal the answer</button>
          </div>`;
        $('result').hidden = false;
        const input = $<HTMLInputElement>('bonus-input');
        combobox(input, $<HTMLUListElement>('bonus-list'), {
          search: (text) => suggestLanguages(text, languages),
          render: (o) => `${esc(o.lang.name)}${o.via ? ` <small>${esc(o.via)}</small>` : ''}`,
          onChoose: (o) => { input.value = o.lang.name; },
          signal,
        });
        $('bonus-form').addEventListener('submit', (ev) => {
          ev.preventDefault();
          if (!input.value.trim()) return;
          const named = findLanguage(input.value, languages);
          if (!named) { toast('Name a language from the list'); return; }
          answerBonus(named.name, named.code === lang!.code);
        });
        $('bonus-skip').onclick = () => answerBonus('', false);
        if (matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
        return;
      }

      const names = answers.map((a) => geo.name(a));
      let reveal: string;
      if (lang && 'translation_en' in puzzle) {
        const where = names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : listJoin(names);
        const bonusLine = !won || !bonus ? ''
          : bonus.right ? `<p class="bonus-res right"><span class="badge">Bonus</span> You named the language!</p>`
          : bonus.guess ? `<p class="bonus-res"><span class="badge">Bonus</span> It wasn't ${esc(bonus.guess)}, but you found the country.</p>`
          : '';
        if (!revealFont) revealFont = loadScriptFont(lang.script, revealText);
        reveal = `
        ${bonusLine}
        <p class="reveal">${m === 'hear' ? 'You heard' : 'This is'} <strong>${esc(lang.name)}</strong>, spoken in ${esc(where)}.</p>
        ${names.length > 3 ? `<details><summary>All ${names.length} countries</summary><p>${esc(listJoin(names))}</p></details>` : ''}
        <blockquote>
          <p class="orig" dir="auto" style="font-family:${revealFont.replace(/"/g, "'")}">${esc(revealText)}</p>
          <p class="trans">“${esc(puzzle.translation_en)}”</p>
        </blockquote>`;
      } else {
        const [own, ...twins] = names;
        reveal = `
        <p class="reveal">This is the flag of <strong>${esc(own)}</strong>.</p>
        ${twins.length ? `<p class="muted">${esc(listJoin(twins))}'s flag is almost the same, so ${twins.length > 1 ? 'they' : 'it'} counted too.</p>` : ''}`;
      }
      $('result').innerHTML = `
        <h2>${title}</h2>
        ${reveal}
        ${practice ? `
        <div class="actions">
          <button class="primary" id="next-btn">Next puzzle →</button>
          <button class="ghost" id="stats-inline">Stats</button>
        </div>
        <p class="next"><button type="button" class="link" id="daily-btn">Back to today's puzzle</button></p>` : `
        <div class="actions">
          <button class="primary" id="share-btn">Share result</button>
          <button class="ghost" id="practice-btn">Practice</button>
          <button class="ghost" id="stats-inline">Stats</button>
        </div>
        <p class="next">Next puzzle in <span id="countdown"></span></p>`}`;
      $('result').hidden = false;
      if (practice) {
        $('next-btn').onclick = nextPractice;
        $('daily-btn').onclick = () => goTo(false);
      } else {
        $('share-btn').onclick = () => share();
        $('practice-btn').onclick = () => goTo(true);
      }
      $('stats-inline').onclick = () => openStats();
      tick();
      if (justAnswered) $('result').querySelector('.bonus-res')?.classList.add('new');
    }

    function answerBonus(guess: string, right: boolean) {
      if (bonus) return;
      bonus = { guess, right };
      saveProgress();
      if (right && practice) practiceStats.update(recordPracticeNamed);
      else if (right) dailyStats.update((s) => recordNamed(s, day));
      showResult(true);
    }

    function tick() {
      const el = document.getElementById('countdown');
      if (!el || signal.aborted) return;
      const ms = msUntilTomorrow();
      if (ms < 1000 && dateKey() !== key) { location.reload(); return; }
      const s = Math.floor(ms / 1000);
      el.textContent = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
        .map((n) => String(n).padStart(2, '0')).join(':');
      setTimeout(tick, 1000 - (Date.now() % 1000));
    }

    async function share() {
      const text = shareText(num, label, results, location.origin + location.pathname + `#${MODES[m].hash}`, bonus?.right);
      try {
        if (navigator.share && matchMedia('(pointer: coarse)').matches) {
          await navigator.share({ text });
          return;
        }
        await navigator.clipboard.writeText(text);
        toast('Copied to clipboard');
      } catch (e) {
        if ((e as Error).name !== 'AbortError') toast('Could not copy. Try again.');
      }
    }

    // ---- Stats ------------------------------------------------------------------
    // Daily and practice stats are kept apart; the dialog switches between them.
    function renderStats(view: 'daily' | 'practice') {
      const daily = view === 'daily';
      const d = daily ? dailyStats.get() : null;
      const s = d ?? practiceStats.get();
      const streak = d ? currentStreak(d, day) : s.streak;
      const max = Math.max(1, ...s.dist);
      // Highlight the bar for the puzzle on screen, if it's finished and belongs to this view.
      const won = results.some((r) => r.correct);
      const mark = daily === !practice && isOver(results) ? (won ? results.length - 1 : MAX_GUESSES) : -1;
      $('stats-daily').setAttribute('aria-selected', String(daily));
      $('stats-practice').setAttribute('aria-selected', String(!daily));
      $('stats-body').innerHTML = `
        <div class="stat-row">
          <div><b>${s.played}</b><span>Played</span></div>
          <div><b>${s.played ? Math.round((100 * s.wins) / s.played) : 0}</b><span>Win %</span></div>
          <div><b>${streak}</b><span>${daily ? 'Streak' : 'Win run'}</span></div>
          <div><b>${s.maxStreak}</b><span>Best</span></div>
        </div>
        ${s.wins && m !== 'flag' ? `<p class="muted named">Bonus: named the language in ${s.named} of ${s.wins} win${s.wins === 1 ? '' : 's'}</p>` : ''}
        ${!daily && !s.played ? '<p class="muted named">No practice games yet. Finish a daily puzzle, then press Practice.</p>' : ''}
        <h3>Guess distribution</h3>
        <div class="dist">
          ${s.dist.map((n, i) => `
            <div class="bar-row"><span>${i < MAX_GUESSES ? i + 1 : 'X'}</span>
              <div class="bar${i === mark ? ' today' : ''}" style="--w:${Math.max(8, (100 * n) / max)}%">${n}</div></div>`).join('')}
        </div>`;
    }
    function openStats() {
      renderStats(practice ? 'practice' : 'daily');
      $<HTMLDialogElement>('stats').showModal();
    }
    $('stats-daily').onclick = () => renderStats('daily');
    $('stats-practice').onclick = () => renderStats('practice');
    $('stats-btn').onclick = openStats;

    render();
    if (isOver(results)) finish(false);
  }
}

main().catch((err) => {
  console.error(err);
  document.querySelector('main')!.innerHTML =
    `<p class="error">Couldn't load today's puzzle. Check your connection and reload.</p>`;
});
