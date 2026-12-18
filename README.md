# Hearabouts

**Play now at [hearabouts.onrender.com](https://hearabouts.onrender.com/)**

A daily geography game. Hear someone speak, read a sentence or look at a flag, then click the country it comes from. Three guesses; each miss shows the border-to-border distance to the nearest correct country, a hot/cold colour and an arrow pointing toward it.

After a win in Hear or Script there is a one-try **bonus**: name the language.

Modes: **Hear** (a 4–10 s voice clip, the default), **Script** (a written sentence) and **Flag** (`#flag`: a country's flag, no bonus round). Until an audio pool has been published the Hear tab stays disabled and the game opens in Script.

**Practice** (`?practice`): after the daily puzzle, a Practice button gives unlimited extra puzzles in any mode. They have their own stats, never touch the daily streak, and never serve today's or the next 30 days' daily puzzles. It works through the whole pool before repeating, and a reload resumes the current puzzle.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173  (dev only: ?date=2027-01-05 previews another day, ?puzzle=12 opens pool puzzle 12 as practice)
npm test           # game-logic and data acceptance checks
npm run build      # static site in dist/
```

The generated data in `public/data/` is committed, so the site runs without the pipeline.

## Data pipeline

Needs Node and Python 3 (standard library only). The npm scripts use the project venv below if it exists, otherwise `py` on Windows or `python3` elsewhere.

```sh
npm run data:geo        # pipeline/build_geo.mjs: map, country names, border-distance matrix
npm run data:languages  # pipeline/build_languages.py: language → countries (CLDR + hand edits)
npm run data:script     # pipeline/build_script_pool.py: Script-mode sentences from Tatoeba
npm run data:flags      # pipeline/build_flags.mjs: Flag-mode pool from flag-icons
```

### Hear-mode audio

Needs a project venv with numpy, onnxruntime and imageio-ffmpeg (ffmpeg comes with it):

```sh
py -m venv pipeline/.venv          # macOS/Linux: python3 -m venv pipeline/.venv
pipeline/.venv/Scripts/python -m pip install numpy onnxruntime imageio-ffmpeg   # macOS/Linux: pipeline/.venv/bin/python

npm run audio:shortlist   # FLEURS-R: filter, DNSMOS-score, trim, loudnorm to -16 LUFS, Opus + MP3; best 10 per language
npm run audio:review      # http://localhost:8765: listen and keep/reject; saves pipeline/audio_approved.json as you go
npm run audio:publish     # best 5 per language -> public/audio/ + public/data/audio_pool.json
```

- Reviewing is optional. A language with no review decisions publishes its best 5 clips by DNSMOS score; a reviewed language uses only the clips approved for it. A rejected clip never goes into the game: `npm test` checks that, and that each clip is within 1 LU of −16 LUFS.
- `audio:shortlist` streams each language's FLEURS-R tarball and stops once it has the clips it wants, then deletes that language's raw recordings once its clips are made. It saves after every language, so an interrupted run keeps what it has done. Pass language codes to redo only some, e.g. `npm run audio:shortlist -- isl xho`.
- 76 languages come from FLEURS-R (7 more it has, such as Javanese, are left out on purpose; see `FLEURS` in the script). The other 35 in `languages.json` (e.g. Basque, Albanian, Tigrinya) have no audio yet; the plan's Common Voice fallback is not built.

- Hand corrections to which countries count for a language go in `pipeline/languages_seed.json` (`add` / `remove`).
- Flag mode: `build_flags.mjs` copies one SVG per map country into `public/flags/`, named by an opaque id so the file name gives nothing away. Places that fly another country's flag (e.g. Saint Martin) or have none (Antarctica) are in its `SKIP` list; near-identical flags (Chad/Romania, Monaco/Indonesia) are in `TWINS` and either guess counts.
- Downloads are cached in `pipeline/.cache/` (git-ignored, several hundred MB).

## Sources

Tatoeba (CC BY 2.0 FR), FLEURS-R (CC BY 4.0), Natural Earth via world-atlas (public domain / ISC), flag-icons (MIT), Unicode CLDR, Google Noto fonts (OFL). See the in-game credits page.
