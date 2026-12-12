# Hearabouts

A daily geography game. Read a sentence, click the country it comes from. Three guesses; each miss shows the border-to-border distance to the nearest correct country, a hot/cold colour and an arrow pointing toward it.

Currently built: **Read** mode. **Hear** (audio) is next.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173  (add ?date=2027-01-05 to preview another day)
npm test           # game-logic and data acceptance checks
npm run build      # static site in dist/
```

The generated data in `public/data/` is committed, so the site runs without the pipeline.

## Data pipeline

Needs Node and Python 3 (standard library only).

```sh
npm run data:geo        # pipeline/build_geo.mjs: map, country names, border-distance matrix
npm run data:languages  # pipeline/build_languages.py: language → countries (CLDR + hand edits)
npm run data:script     # pipeline/build_script_pool.py: Read-mode sentences from Tatoeba
```

- Hand corrections to which countries count for a language go in `pipeline/languages_seed.json` (`add` / `remove`).
- Downloads are cached in `pipeline/.cache/` (git-ignored, several hundred MB).

## Sources

Tatoeba (CC BY 2.0 FR), Natural Earth via world-atlas (public domain / ISC), Unicode CLDR, Google Noto fonts (OFL). See the in-game credits page.
