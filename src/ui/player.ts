// Hear-mode clip player: play/pause/replay button, a waveform drawn from precomputed
// peaks that fills as the clip plays (click or arrow keys to seek), and the time.

const ICONS = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>',
  replay: '<svg viewBox="0 0 24 24" aria-hidden="true" class="stroke"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/></svg>',
};

/** The file to load: Ogg Opus where the browser plays it, MP3 otherwise (older Safari). */
export function clipUrl(base: string, id: string): string {
  const opus = new Audio().canPlayType('audio/ogg; codecs="opus"') !== '';
  return `${base}audio/${id}.${opus ? 'opus' : 'mp3'}`;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export class ClipPlayer {
  readonly audio: HTMLAudioElement;
  private bars: HTMLElement[];
  private raf = 0;
  private duration: number;

  constructor(root: HTMLElement, src: string, peaks: number[], duration: number, signal: AbortSignal) {
    this.duration = duration;
    this.audio = new Audio(src);
    this.audio.preload = 'auto';
    root.innerHTML = `
      <button type="button" class="play-btn" aria-label="Play">${ICONS.play}</button>
      <div class="wave" role="slider" tabindex="0" aria-label="Position" aria-valuemin="0"
        aria-valuemax="${Math.round(duration)}" aria-valuenow="0">
        ${peaks.map((p) => `<i style="--h:${Math.max(0.08, p).toFixed(2)}"></i>`).join('')}
      </div>
      <span class="time">${clock(duration)}</span>`;
    root.hidden = false;
    this.bars = [...root.querySelectorAll<HTMLElement>('.wave i')];
    const btn = root.querySelector<HTMLButtonElement>('.play-btn')!;
    const wave = root.querySelector<HTMLElement>('.wave')!;
    const time = root.querySelector<HTMLElement>('.time')!;
    const a = this.audio;

    const paint = () => {
      const d = a.duration || this.duration;
      const f = Math.min(1, a.currentTime / d);
      const lit = Math.round(f * this.bars.length);
      this.bars.forEach((b, i) => b.classList.toggle('on', i < lit));
      time.textContent = a.paused && a.currentTime === 0 ? clock(d) : clock(a.currentTime);
      wave.setAttribute('aria-valuenow', String(Math.round(a.currentTime)));
    };
    const loop = () => { paint(); this.raf = requestAnimationFrame(loop); };
    const setIcon = (k: keyof typeof ICONS, label: string) => { btn.innerHTML = ICONS[k]; btn.setAttribute('aria-label', label); };

    btn.addEventListener('click', () => this.toggle(), { signal });
    a.addEventListener('play', () => { setIcon('pause', 'Pause'); root.classList.add('playing'); cancelAnimationFrame(this.raf); loop(); }, { signal });
    a.addEventListener('pause', () => { setIcon('play', 'Play'); root.classList.remove('playing'); cancelAnimationFrame(this.raf); paint(); }, { signal });
    a.addEventListener('ended', () => { setIcon('replay', 'Play again'); a.currentTime = 0; paint(); time.textContent = clock(a.duration || this.duration); }, { signal });
    a.addEventListener('error', () => { root.classList.add('failed'); time.textContent = 'Could not load'; }, { signal });

    const seek = (f: number) => {
      a.currentTime = Math.max(0, Math.min(1, f)) * (a.duration || this.duration);
      paint();
    };
    wave.addEventListener('click', (e) => {
      const r = wave.getBoundingClientRect();
      seek((e.clientX - r.left) / r.width);
      if (a.paused) void a.play().catch(() => {});
    }, { signal });
    wave.addEventListener('keydown', (e) => {
      const d = a.duration || this.duration;
      if (e.key === 'ArrowRight') seek((a.currentTime + 1) / d);
      else if (e.key === 'ArrowLeft') seek((a.currentTime - 1) / d);
      else if (e.key === 'Home') seek(0);
      else return;
      e.preventDefault();
    }, { signal });
    signal.addEventListener('abort', () => {
      cancelAnimationFrame(this.raf);
      a.pause();
      a.removeAttribute('src');
      a.load();
      root.classList.remove('playing', 'failed');
    });
  }

  toggle() {
    if (this.audio.paused) void this.audio.play().catch(() => {});
    else this.audio.pause();
  }
}
