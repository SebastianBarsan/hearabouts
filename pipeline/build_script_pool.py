"""Build public/data/script_pool.json for Read mode from the Tatoeba exports (CC BY 2.0 FR).

For every language in public/data/languages.json:
  1. download <lang>_sentences_detailed.tsv.bz2 and <lang>-eng_links.tsv.bz2 (cached)
  2. keep sentences that have an English translation and pass the filters below
  3. sample a few per language (seeded, so the output is reproducible)

Filters (a sentence is dropped if any fails):
  - length: 6-20 words (fewer for MIN_WORDS_FOR languages); for scripts written without spaces, 6-20 words in the
    English translation and at most 60 characters in the original
  - no digits of any kind
  - every letter belongs to the language's script (no Latin names in Cyrillic, etc.)
  - the English translation has no capitalised word except "I" and a first word
    that also occurs in lowercase elsewhere in the English corpus, which removes
    people, places, countries and language names ("Tom", "Mary" at the start too)
  - the English translation names no country, nationality or language (lowercase too)

Run after build_languages.py:  npm run data:script
"""
import bz2
import csv
import json
import pathlib
import random
import re
import sys
import unicodedata
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / ".cache" / "tatoeba"
BASE = "https://downloads.tatoeba.org/exports/per_language"
POOL_SIZE = 365
SEED = 20261212
LICENSE = "CC BY 2.0 FR"

csv.field_size_limit(10**8)

# Letters must come from these Unicode blocks (matched against the character name).
SCRIPT_WORDS = {
    "Latn": ("LATIN",), "Cyrl": ("CYRILLIC",), "Grek": ("GREEK",), "Armn": ("ARMENIAN",),
    "Geor": ("GEORGIAN",), "Ethi": ("ETHIOPIC",), "Hebr": ("HEBREW",), "Arab": ("ARABIC",),
    "Thaa": ("THAANA",), "Deva": ("DEVANAGARI",), "Beng": ("BENGALI",), "Gujr": ("GUJARATI",),
    "Guru": ("GURMUKHI",), "Taml": ("TAMIL",), "Telu": ("TELUGU",), "Knda": ("KANNADA",),
    "Mlym": ("MALAYALAM",), "Sinh": ("SINHALA",), "Thai": ("THAI",), "Laoo": ("LAO",),
    "Khmr": ("KHMER",), "Mymr": ("MYANMAR",), "Kore": ("HANGUL",),
    "Jpan": ("HIRAGANA", "KATAKANA", "CJK"), "Hani": ("CJK",), "Tfng": ("TIFINAGH",),
}
NO_SPACES = {"Jpan", "Hani", "Thai", "Laoo", "Khmr", "Mymr"}
# Polysynthetic languages pack a whole sentence into a word or two, so they may be
# shorter than MIN_WORDS (the English translation must still be 6-20 words).
MIN_WORDS = 6
MIN_WORDS_FOR = {"crk": 2}

# Lowercase words that give the answer away even without a capital letter.
GIVEAWAYS = {
    "english", "french", "german", "spanish", "chinese", "japanese", "korean", "russian",
    "arabic", "hebrew", "greek", "hindi", "turkish", "persian", "dutch", "italian",
    "portuguese", "polish", "swedish", "danish", "norwegian", "finnish", "language",
    "languages", "country", "capital", "dollar", "dollars", "euro", "euros", "yen",
    "rupee", "rupees", "ruble", "rubles", "roubles", "won", "peso", "pesos", "lira",
}


def fetch(name):
    path = CACHE / name
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        lang = name.split("_")[0].split("-")[0]
        url = f"{BASE}/{lang}/{name}"
        print(f"  downloading {url}", flush=True)
        req = urllib.request.Request(url, headers={"User-Agent": "hearabouts-pipeline"})
        with urllib.request.urlopen(req) as r:
            tmp = path.with_suffix(".part")
            tmp.write_bytes(r.read())
            tmp.replace(path)
    return path


def rows(name):
    with bz2.open(fetch(name), "rt", encoding="utf-8", newline="") as f:
        yield from csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE)


def letters_ok(text, script):
    words = SCRIPT_WORDS[script]
    for ch in text:
        cat = unicodedata.category(ch)
        if cat == "Nd":
            return False
        if cat.startswith("L"):
            name = unicodedata.name(ch, "")
            if not any(w in name for w in words):
                return False
    return True


WORD_RE = re.compile(r"[A-Za-z']+")
# Tatoeba's stock characters: caught by the vocabulary check, listed to be safe.
NAMES = {"tom", "mary", "john", "alice", "ken", "jack", "bill", "bob", "jane", "mike",
         "tony", "lucy", "emily", "betty", "taro", "hanako", "muiriel", "dan", "linda", "sami", "layla"}
I_FORMS = ("I", "I'm", "I'll", "I've", "I'd")


def lowercase_vocab(texts):
    """Words seen in lowercase somewhere: ordinary words, not names."""
    vocab = set()
    for t in texts:
        for w in WORD_RE.findall(t)[1:]:
            if w.islower():
                vocab.add(w.split("'")[0])
    return vocab


def english_ok(en, vocab):
    if any(c.isdigit() for c in en):
        return False
    words = WORD_RE.findall(en)
    if not 6 <= len(words) <= 20:
        return False
    for w in words[1:]:
        if w[0].isupper() and w not in I_FORMS:
            return False
    first = words[0].split("'")[0]
    if words[0] not in I_FORMS and first.lower() not in vocab:
        return False
    return not any(w.lower().split("'")[0] in GIVEAWAYS | NAMES for w in words)


def native_ok(text, script, min_words=MIN_WORDS):
    if not letters_ok(text, script):
        return False
    if script in NO_SPACES:
        return len(text) <= 60
    return min_words <= len(text.split()) <= 20


def main():
    languages = json.loads((ROOT / "public/data/languages.json").read_text("utf-8"))
    candidates = {}  # lang -> [(id, text, author, eng_id)]
    want_eng = set()
    for lang in languages:
        code, script = lang["code"], lang["script"]
        print(f"{lang['name']} ({code})", flush=True)
        links = {}
        for r in rows(f"{code}-eng_links.tsv.bz2"):
            links.setdefault(int(r[0]), int(r[1]))
        found = []
        for r in rows(f"{code}_sentences_detailed.tsv.bz2"):
            sid = int(r[0])
            if sid in links and r[3] and r[3] != "\\N" and native_ok(r[2], script, MIN_WORDS_FOR.get(code, MIN_WORDS)):
                found.append((sid, r[2], r[3], links[sid]))
        candidates[code] = found
        want_eng.update(f[3] for f in found)
        print(f"  {len(found)} candidates", flush=True)

    print("English translations", flush=True)
    eng = {}
    for r in rows("eng_sentences.tsv.bz2"):
        eid = int(r[0])
        if eid in want_eng:
            eng[eid] = r[2]

    vocab = lowercase_vocab(eng.values())
    rng = random.Random(SEED)
    per_lang = {}
    for lang in languages:
        code = lang["code"]
        ok = [c for c in candidates[code] if c[3] in eng and english_ok(eng[c[3]], vocab)]
        ok.sort()  # stable order before seeded shuffle
        rng.shuffle(ok)
        per_lang[code] = ok
        print(f"  {lang['name']:<18} {len(ok):>6} usable", flush=True)

    # Round-robin across languages until the pool is full, so every language shows up.
    pool, i = [], 0
    while len(pool) < POOL_SIZE:
        added = False
        for lang in languages:
            items = per_lang[lang["code"]]
            if i < len(items) and len(pool) < POOL_SIZE:
                sid, text, author, eid = items[i]
                pool.append({
                    "id": sid, "lang": lang["code"], "text": text,
                    "translation_en": eng[eid], "translation_id": eid,
                    "source": "Tatoeba", "author": author, "license": LICENSE,
                })
                added = True
        if not added:
            break
        i += 1
    rng.shuffle(pool)

    dest = ROOT / "public/data/script_pool.json"
    dest.write_text(json.dumps(pool, ensure_ascii=False, indent=1), "utf-8")
    missing = [l["name"] for l in languages if not per_lang[l["code"]]]
    print(f"wrote {len(pool)} puzzles -> {dest.relative_to(ROOT)}")
    if missing:
        print("no usable sentences:", ", ".join(missing), file=sys.stderr)


if __name__ == "__main__":
    main()
