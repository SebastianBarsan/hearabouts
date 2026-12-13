"""Build public/data/languages.json: which countries count as correct for each language.

A territory is an answer when CLDR marks the language official / de facto official
there, or when at least MAJOR_SHARE % of the population speaks it. A language with
no such territory falls back to where it is official at regional level. The seed file's
"add" / "remove" lists then apply hand corrections; "aliases" (other names the
bonus round accepts, e.g. Farsi for Persian) pass straight through.

Run after build_geo.mjs (needs pipeline/.cache/iso2to3.json):  npm run data:languages
Prints every language with its answers so the table can be reviewed by eye.
"""
import json
import pathlib
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / ".cache"
CLDR_URL = (
    "https://raw.githubusercontent.com/unicode-org/cldr-json/main/"
    "cldr-json/cldr-core/supplemental/territoryInfo.json"
)
OFFICIAL = {"official", "de_facto_official"}
MAJOR_SHARE = 50.0


def territory_info():
    path = CACHE / "territoryInfo.json"
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(CLDR_URL) as r:
            path.write_bytes(r.read())
    return json.loads(path.read_text("utf-8"))["supplemental"]["territoryInfo"]


def main():
    seed = json.loads((ROOT / "pipeline" / "languages_seed.json").read_text("utf-8"))["languages"]
    iso = json.loads((CACHE / "iso2to3.json").read_text("utf-8"))
    on_map = set(iso.values())
    info = territory_info()

    out = []
    for lang in seed:
        answers = set()
        for terr, data in info.items():
            entry = data.get("languagePopulation", {}).get(lang["cldr"])
            if not entry or terr not in iso:
                continue
            share = float(entry.get("_populationPercent", 0))
            if entry.get("_officialStatus") in OFFICIAL or share >= MAJOR_SHARE:
                answers.add(iso[terr])
        if not answers:
            # Languages official only at regional level (e.g. Marathi, Tamil in India).
            for terr, data in info.items():
                entry = data.get("languagePopulation", {}).get(lang["cldr"])
                if entry and terr in iso and entry.get("_officialStatus") == "official_regional":
                    answers.add(iso[terr])
        answers |= set(lang.get("add", []))
        answers -= set(lang.get("remove", []))
        unknown = answers - on_map
        if unknown:
            raise SystemExit(f"{lang['name']}: not on the map: {sorted(unknown)}")
        if not answers:
            raise SystemExit(f"{lang['name']}: no answers")
        out.append({
            "code": lang["tatoeba"],
            "name": lang["name"],
            "script": lang["script"],
            "answers": sorted(answers),
            "aliases": lang.get("aliases", []),
        })
        print(f"{lang['name']:<18} {' '.join(sorted(answers))}")

    dest = ROOT / "public" / "data" / "languages.json"
    dest.write_text(json.dumps(out, ensure_ascii=False, indent=1), "utf-8")
    print(f"wrote {len(out)} languages -> {dest.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
