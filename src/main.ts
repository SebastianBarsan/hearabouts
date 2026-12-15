import './style.css';
import type { Topology } from 'topojson-specification';
import { dailyIndex, dateKey, dayNumber, LANG_GAP, msUntilTomorrow, puzzleNumber } from './core/daily.ts';
import { compassPoint, Geo, type CountryData } from './core/geo.ts';
import { BANDS, bandInfo, evaluateGuess, isOver, MAX_GUESSES, type GuessResult } from './core/scoring.ts';
import { shareText } from './core/share.ts';
import { findLanguage, suggestLanguages } from './core/language.ts';
import { currentStreak, emptyStats, recordNamed, recordResult, type Stats } from './core/stats.ts';
import { load, save } from './core/storage.ts';
import { loadScriptFont } from './ui/fonts.ts';
import { WorldMap } from './ui/map.ts';
import { ClipPlayer, clipUrl } from './ui/player.ts';

interface Language { code: string; name: string; script: string; answers: string[]; aliases?: string[] }
/** Bonus round outcome: what the player typed ('' if skipped) and whether it named the language. */
interface Bonus { guess: string; right: boolean }
interface Progress { guesses: string[]; bonus?: Bonus }
interface ScriptPuzzle {
  id: number; lang: string; text: string; translation_en: string; translation_id: number;
  source: string; author: string; license: string;
}
interface AudioPuzzle {
  id: string; lang: string; duration: number; peaks: number[]; transcript: string; translation_en: string;
  fleurs: string; flores_id: number; source: string; license: string;
}

// 'read' is Script mode's storage key: saved progress and stats use it, so it keeps its old name.
type Mode = 'hear' | 'read';
const MODES: Record<Mode, { label: string; question: string }> = {
  hear: { label: 'Hear', question: 'Where is this spoken?' },
  read: { label: 'Script', question: 'Where is this written?' },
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

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z ]/g, '');

function listJoin(xs: string[]) {
  return xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

async function main() {
  const [topo, countryData, languages, scriptPool, audioPool] = await Promise.all([
    getJSON<Topology>('world.json'),
    getJSON<CountryData>('countries.json'),
    getJSON<Language[]>('languages.json'),
    getJSON<ScriptPuzzle[]>('script_pool.json'),
    // Hear mode turns on once an audio pool has been published.
    getJSON<AudioPuzzle[]>('audio_pool.json').catch(() => [] as AudioPuzzle[]),
  ]);
  const geo = new Geo(countryData);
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
    ? `Every day there are two puzzles: a voice to <strong>hear</strong> and a sentence to <strong>read</strong>. Find a country where the language is spoken. You get <strong>3 guesses</strong> for each.`
    : `Each day there's a sentence written in a language from somewhere in the world. Find a country where it's spoken. You get <strong>3 guesses</strong>.`;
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
  const tabs = { hear: $<HTMLButtonElement>('tab-hear'), read: $<HTMLButtonElement>('tab-read') };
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
      u.hash = m === 'hear' ? '' : 'script';
      u.searchParams.delete('puzzle'); // tester mode is per mode
      history.replaceState(null, '', u);
      save('mode', m);
      startMode(m);
    };
  }
  // Hear is the default; #script (or the old #read) opens Script mode.
  const asked = location.hash.slice(1) || load<string>('mode', 'hear');
  startMode(asked === 'script' || asked === 'read' || !hearReady ? 'read' : 'hear');

  if (!load('seenHelp', false)) {
    $<HTMLDialogElement>('help').showModal();
    save('seenHelp', true);
  }

  // ---- One mode's game --------------------------------------------------------------
  function play(m: Mode, signal: AbortSignal) {
    const { label, question } = MODES[m];
    const pool: (ScriptPuzzle | AudioPuzzle)[] = m === 'hear' ? audioPool : scriptPool;
    // Tester mode (dev server only): ?puzzle=N plays pool entry N without touching
    // the daily progress or stats, and offers Next / Skip to keep playing.
    const practiceParam = import.meta.env.DEV ? new URLSearchParams(location.search).get('puzzle') : null;
    const practice = practiceParam !== null && /^\d+$/.test(practiceParam);
    const index = practice ? Number(practiceParam) % pool.length : dailyIndex(key, m, pool.map((p) => p.lang));
    const puzzle = pool[index];
    const lang = languages.find((l) => l.code === puzzle.lang)!;
    const answers = lang.answers.filter((a) => geo.has(a));
    const on = { signal };

    // Clean slate from the other mode.
    map.clear();
    map.reset();
    $('guesses').innerHTML = '';
    $('result').hidden = true;
    $('result').innerHTML = '';
    document.querySelector('.skip')?.remove();

    // ---- Clue -------------------------------------------------------------------
    document.title = practice ? `Hearabouts practice ${index}` : `Hearabouts #${num} · ${label}`;
    $('puzzle-no').textContent = practice ? `practice ${index}` : `#${num}`;
    $('clue-q').textContent = question;
    $('stats-mode').textContent = label;
    // Practice remembers what it has shown, so it gets through the whole pool before
    // repeating a puzzle, and avoids languages from the last few puzzles.
    const seenKey = `practiceSeen:${m}`;
    if (practice) {
      const seen = load<number[]>(seenKey, []).filter((i) => i !== index);
      save(seenKey, [...seen, index]);
    }
    const nextPractice = () => {
      let seen = load<number[]>(seenKey, []);
      if (!seen.includes(index)) seen.push(index);
      let unseen = pool.map((_, i) => i).filter((i) => !seen.includes(i));
      if (!unseen.length) { seen = [index]; unseen = pool.map((_, i) => i).filter((i) => i !== index); }
      save(seenKey, seen);
      const recent = new Set(seen.slice(-LANG_GAP).map((i) => pool[i].lang));
      const fresh = unseen.filter((i) => !recent.has(pool[i].lang));
      const from = fresh.length ? fresh : unseen;
      const i = from[Math.floor(Math.random() * from.length)];
      const u = new URL(location.href);
      u.searchParams.set('puzzle', String(i));
      u.searchParams.delete('date');
      location.href = u.toString();
    };
    if (import.meta.env.DEV) {
      const skip = document.createElement('button');
      skip.className = 'skip';
      skip.textContent = practice ? 'Skip →' : 'Practice →';
      skip.title = 'Tester mode: play a random puzzle';
      skip.onclick = nextPractice;
      $('pips').before(skip);
    }

    const clue = $('clue-text');
    const playerEl = $('player');
    let player: ClipPlayer | null = null;
    let revealText: string;
    let revealFont: string;
    if ('text' in puzzle) {
      clue.hidden = false;
      playerEl.hidden = true;
      clue.textContent = puzzle.text;
      clue.style.fontFamily = loadScriptFont(lang.script, puzzle.text);
      revealText = puzzle.text;
      revealFont = clue.style.fontFamily;
    } else {
      clue.hidden = true;
      clue.textContent = '';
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
    const saved: Progress = practice ? { guesses: [] } : load<Progress>(progressKey, { guesses: [] });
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
      if (!practice) save(progressKey, { guesses: results.map((x) => x.code) } satisfies Progress);
      map.setSelected(null);
      selected = null;
      search.value = '';
      guessBtn.disabled = true;
      guessBtn.textContent = 'Guess';
      render(true);
      if (isOver(results)) finish(true);
    }

    // ---- Search -----------------------------------------------------------------
    const list = $<HTMLUListElement>('suggestions');
    const entries = geo.codes.map((c) => ({ code: c, name: geo.name(c), keys: [geo.name(c), ...geo.aliases(c)].map(norm) }));
    let active = 0;
    let shown: typeof entries = [];

    function suggest() {
      const q = norm(search.value.trim());
      if (!q) { closeList(); return; }
      const starts = entries.filter((e) => e.keys.some((k) => k.startsWith(q) || k.includes(` ${q}`)));
      const contains = entries.filter((e) => !starts.includes(e) && e.keys.some((k) => k.includes(q)));
      shown = [...starts, ...contains].slice(0, 6);
      active = 0;
      list.innerHTML = shown
        .map((e, i) => {
          const done = results.some((r) => r.code === e.code);
          return `<li role="option" id="opt-${i}" data-code="${e.code}" aria-selected="${i === active}" ${done ? 'aria-disabled="true"' : ''}>${esc(e.name)}${done ? ' <small>guessed</small>' : ''}</li>`;
        })
        .join('');
      list.hidden = !shown.length;
      search.setAttribute('aria-expanded', String(!list.hidden));
      search.setAttribute('aria-activedescendant', shown.length ? 'opt-0' : '');
    }
    function closeList() {
      list.hidden = true;
      shown = [];
      search.setAttribute('aria-expanded', 'false');
    }
    function highlight(i: number) {
      active = (i + shown.length) % shown.length;
      [...list.children].forEach((li, j) => li.setAttribute('aria-selected', String(j === active)));
      search.setAttribute('aria-activedescendant', `opt-${active}`);
    }
    function choose(i: number) {
      const e = shown[i];
      if (!e) return;
      search.value = e.name;
      closeList();
      select(e.code, true);
    }
    closeList();
    search.addEventListener('input', () => { select(null, true); suggest(); }, on);
    search.addEventListener('keydown', (ev) => {
      if (list.hidden) return;
      if (ev.key === 'ArrowDown') { ev.preventDefault(); highlight(active + 1); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); highlight(active - 1); }
      else if (ev.key === 'Enter') { ev.preventDefault(); choose(active); }
      else if (ev.key === 'Escape') closeList();
    }, on);
    search.addEventListener('blur', () => setTimeout(() => document.activeElement !== search && closeList(), 150), on);
    list.addEventListener('pointerdown', (ev) => {
      const li = (ev.target as Element).closest('li');
      if (li) { ev.preventDefault(); choose([...list.children].indexOf(li)); }
    }, on);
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
        const stats = recordResult(load<Stats>(`stats:${m}`, emptyStats()), day, won, results.length);
        save(`stats:${m}`, stats);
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

      if (won && !bonus) {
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
        const bl = $<HTMLUListElement>('bonus-list');
        let opts: ReturnType<typeof suggestLanguages<Language>> = [];
        let act = 0;
        const close = () => { bl.hidden = true; opts = []; input.setAttribute('aria-expanded', 'false'); };
        const mark = (i: number) => {
          act = (i + opts.length) % opts.length;
          [...bl.children].forEach((li, j) => li.setAttribute('aria-selected', String(j === act)));
          input.setAttribute('aria-activedescendant', `bopt-${act}`);
        };
        const pick = (i: number) => { const o = opts[i]; if (o) { input.value = o.lang.name; close(); } };
        input.addEventListener('input', () => {
          opts = suggestLanguages(input.value, languages);
          act = 0;
          bl.innerHTML = opts
            .map((o, i) => `<li role="option" id="bopt-${i}" aria-selected="${i === 0}">${esc(o.lang.name)}${o.via ? ` <small>${esc(o.via)}</small>` : ''}</li>`)
            .join('');
          bl.hidden = !opts.length;
          input.setAttribute('aria-expanded', String(!bl.hidden));
          input.setAttribute('aria-activedescendant', opts.length ? 'bopt-0' : '');
        });
        input.addEventListener('keydown', (ev) => {
          if (bl.hidden) return;
          if (ev.key === 'ArrowDown') { ev.preventDefault(); mark(act + 1); }
          else if (ev.key === 'ArrowUp') { ev.preventDefault(); mark(act - 1); }
          else if (ev.key === 'Enter') { ev.preventDefault(); pick(act); }
          else if (ev.key === 'Escape') close();
        });
        input.addEventListener('blur', () => setTimeout(() => document.activeElement !== input && close(), 150));
        bl.addEventListener('pointerdown', (ev) => {
          const li = (ev.target as Element).closest('li');
          if (li) { ev.preventDefault(); pick([...bl.children].indexOf(li)); }
        });
        $('bonus-form').addEventListener('submit', (ev) => {
          ev.preventDefault();
          if (!input.value.trim()) return;
          const named = findLanguage(input.value, languages);
          if (!named) { toast('Name a language from the list'); return; }
          answerBonus(named.name, named.code === lang.code);
        });
        $('bonus-skip').onclick = () => answerBonus('', false);
        if (matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
        return;
      }

      const names = answers.map((a) => geo.name(a));
      const where = names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : listJoin(names);
      const bonusLine = !won || !bonus ? ''
        : bonus.right ? `<p class="bonus-res right"><span class="badge">Bonus</span> You named the language!</p>`
        : bonus.guess ? `<p class="bonus-res"><span class="badge">Bonus</span> It wasn't ${esc(bonus.guess)}, but you found the country.</p>`
        : '';
      if (!revealFont) revealFont = loadScriptFont(lang.script, revealText);
      const source = 'text' in puzzle
        ? `Sentence <a href="https://tatoeba.org/en/sentences/show/${puzzle.id}" target="_blank" rel="noopener">#${puzzle.id}</a> by ${esc(puzzle.author)}, translation <a href="https://tatoeba.org/en/sentences/show/${puzzle.translation_id}" target="_blank" rel="noopener">#${puzzle.translation_id}</a>, from Tatoeba (${esc(puzzle.license)})`
        : `Recording of sentence #${puzzle.flores_id} from <a href="https://huggingface.co/datasets/google/fleurs-r" target="_blank" rel="noopener">FLEURS-R</a> by Google (${esc(puzzle.license)})`;
      $('result').innerHTML = `
        <h2>${title}</h2>
        ${bonusLine}
        <p class="reveal">${m === 'hear' ? 'You heard' : 'This is'} <strong>${esc(lang.name)}</strong>, spoken in ${esc(where)}.</p>
        ${names.length > 3 ? `<details><summary>All ${names.length} countries</summary><p>${esc(listJoin(names))}</p></details>` : ''}
        <blockquote>
          <p class="orig" dir="auto" style="font-family:${revealFont.replace(/"/g, "'")}">${esc(revealText)}</p>
          <p class="trans">“${esc(puzzle.translation_en)}”</p>
        </blockquote>
        <p class="source">${source}</p>
        <div class="actions">
          ${import.meta.env.DEV ? '<button class="primary" id="next-btn">Next puzzle →</button>' : ''}
          <button class="${import.meta.env.DEV ? 'ghost' : 'primary'}" id="share-btn">Share${import.meta.env.DEV ? '' : ' result'}</button>
          <button class="ghost" id="stats-inline">Stats</button>
        </div>
        ${practice ? '' : '<p class="next">Next puzzle in <span id="countdown"></span></p>'}`;
      $('result').hidden = false;
      $('share-btn').onclick = () => share();
      if (import.meta.env.DEV) $('next-btn').onclick = nextPractice;
      $('stats-inline').onclick = () => openStats();
      tick();
      if (justAnswered) $('result').querySelector('.bonus-res')?.classList.add('new');
    }

    function answerBonus(guess: string, right: boolean) {
      if (bonus) return;
      bonus = { guess, right };
      if (!practice) {
        save(progressKey, { guesses: results.map((x) => x.code), bonus } satisfies Progress);
        if (bonus.right) save(`stats:${m}`, recordNamed(load<Stats>(`stats:${m}`, emptyStats()), day));
      }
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
      const text = shareText(num, label, results, location.origin + location.pathname + (m === 'hear' ? '#hear' : '#script'), bonus?.right);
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
    function openStats() {
      const s = load<Stats>(`stats:${m}`, emptyStats());
      const max = Math.max(1, ...s.dist);
      const today = results.some((r) => r.correct) && isOver(results) ? results.length - 1 : -1;
      $('stats-body').innerHTML = `
        <div class="stat-row">
          <div><b>${s.played}</b><span>Played</span></div>
          <div><b>${s.played ? Math.round((100 * s.wins) / s.played) : 0}</b><span>Win %</span></div>
          <div><b>${currentStreak(s, day)}</b><span>Streak</span></div>
          <div><b>${s.maxStreak}</b><span>Best</span></div>
        </div>
        ${s.wins ? `<p class="muted named">Bonus: named the language in ${s.named ?? 0} of ${s.wins} win${s.wins === 1 ? '' : 's'}</p>` : ''}
        <h3>Guess distribution</h3>
        <div class="dist">
          ${s.dist.map((n, i) => `
            <div class="bar-row"><span>${i < MAX_GUESSES ? i + 1 : 'X'}</span>
              <div class="bar${i === today ? ' today' : ''}" style="--w:${Math.max(8, (100 * n) / max)}%">${n}</div></div>`).join('')}
        </div>`;
      $<HTMLDialogElement>('stats').showModal();
    }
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
