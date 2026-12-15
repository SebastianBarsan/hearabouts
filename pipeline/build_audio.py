"""Hear-mode audio: shortlist clips from FLEURS-R, then publish the ones approved by hand.

  npm run audio:shortlist   download, filter, score, trim and normalise -> pipeline/.cache/audio/
  npm run audio:review      listen and keep/reject (pipeline/review_audio.py) -> pipeline/audio_approved.json
  npm run audio:publish     approved clips -> public/audio/ and public/data/audio_pool.json

Shortlist, for every language in FLEURS below:
  1. read the split's TSV and keep recordings of 4-10 s (before silence trimming, up to 11.5 s)
     whose English sentence (same FLoRes id in en_us) names no person, place, country or
     language: no capitalised word but the first, which must be an ordinary word too
  2. stream the split's audio tarball, keeping only those files (download stops once found)
  3. score every clip with DNSMOS P.835 (overall quality) and keep the best 10 sentences;
     publish later takes only the best 5 approved per language, or, for a language with no
     review decisions at all, its best 5 by DNSMOS (reviewing is optional)
  4. ffmpeg: trim silence at both ends, loudnorm to -16 LUFS (two passes), export mono
     Opus 48 kb/s and MP3 64 kb/s; re-measure and drop any clip not within 1 LU of -16

Needs the pipeline venv (numpy, onnxruntime, imageio-ffmpeg):
  py -m venv pipeline/.venv && pipeline/.venv/Scripts/python -m pip install numpy onnxruntime imageio-ffmpeg
"""
import concurrent.futures as cf
import csv
import io
import json
import pathlib
import random
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request
import wave

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from build_script_pool import GIVEAWAYS, NAMES  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / ".cache"
WORK = CACHE / "audio"
SHORTLIST = WORK / "shortlist.json"
APPROVED = ROOT / "pipeline" / "audio_approved.json"
PUBLIC_AUDIO = ROOT / "public" / "audio"
POOL = ROOT / "public" / "data" / "audio_pool.json"

HF = "https://huggingface.co/datasets/google/fleurs-r/resolve/main/data"
DNSMOS_URL = "https://github.com/microsoft/DNS-Challenge/raw/master/DNSMOS/DNSMOS/sig_bak_ovr.onnx"
SOURCE, LICENSE = "FLEURS-R", "CC BY 4.0"

MIN_S, MAX_S, MAX_RAW_S = 4.0, 10.0, 11.5
PER_LANG = 10          # shortlisted clips per language, for review
PUBLISH_PER_LANG = 5   # of those approved, the best (by DNSMOS) go into the game
CANDIDATES = 24        # sentences scored per language
SPLITS = ("dev", "test")
TARGET_LUFS = -16.0
PEAKS = 48             # waveform bars stored for the player
SEED = 20261214

# Hearabouts language code -> FLEURS-R config. Languages not in FLEURS-R have no audio yet.
# Left out on purpose (also in FLEURS-R): Occitan, Galician, Asturian, Luxembourgish, Maori, Cebuano, Javanese.
FLEURS = {
    "mon": "mn_mn", "amh": "am_et", "kat": "ka_ge", "hye": "hy_am", "ell": "el_gr", "heb": "he_il",
    "ara": "ar_eg", "pes": "fa_ir", "urd": "ur_pk", "pus": "ps_af", "hin": "hi_in", "mar": "mr_in",
    "npi": "ne_np", "ben": "bn_in", "guj": "gu_in", "pan": "pa_in", "tam": "ta_in", "tel": "te_in",
    "kan": "kn_in", "mal": "ml_in", "tha": "th_th", "lao": "lo_la", "khm": "km_kh", "mya": "my_mm",
    "kor": "ko_kr", "jpn": "ja_jp", "cmn": "cmn_hans_cn", "rus": "ru_ru", "ukr": "uk_ua", "bel": "be_by",
    "bul": "bg_bg", "mkd": "mk_mk", "srp": "sr_rs", "kaz": "kk_kz", "kir": "ky_kg", "tgk": "tg_tj",
    "uzb": "uz_uz", "tur": "tr_tr", "aze": "az_az", "hun": "hu_hu", "fin": "fi_fi", "est": "et_ee",
    "lit": "lt_lt", "lvs": "lv_lv", "pol": "pl_pl", "ces": "cs_cz", "slk": "sk_sk", "slv": "sl_si",
    "hrv": "hr_hr", "ron": "ro_ro", "isl": "is_is", "dan": "da_dk", "swe": "sv_se", "nob": "nb_no",
    "nld": "nl_nl", "deu": "de_de", "ita": "it_it", "por": "pt_br", "spa": "es_419", "fra": "fr_fr",
    "mlt": "mt_mt", "gle": "ga_ie", "vie": "vi_vn", "ind": "id_id", "zsm": "ms_my", "tgl": "fil_ph",
    "swh": "sw_ke", "som": "so_so", "hau": "ha_ng", "yor": "yo_ng", "ibo": "ig_ng", "afr": "af_za",
    "zul": "zu_za", "xho": "xh_za", "cym": "cy_gb", "cat": "ca_es",
}


# ---- helpers -------------------------------------------------------------------------

def ffmpeg_exe():
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def ff(*args, capture=False):
    r = subprocess.run([ffmpeg_exe(), "-hide_banner", "-nostdin", "-y", *args], capture_output=True)
    if r.returncode:
        raise RuntimeError(r.stderr.decode("utf-8", "replace")[-800:])
    return r.stdout if capture else r.stderr.decode("utf-8", "replace")


def fetch(url, dest):
    if not dest.exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(url, headers={"User-Agent": "hearabouts-pipeline"})
        with urllib.request.urlopen(req) as r:
            tmp = dest.with_suffix(dest.suffix + ".part")
            tmp.write_bytes(r.read())
            tmp.replace(dest)
    return dest


def tsv(config, split):
    path = fetch(f"{HF}/{config}/{split}.tsv", CACHE / "fleurs" / config / f"{split}.tsv")
    with open(path, encoding="utf-8", newline="") as f:
        # id, file, raw transcript, normalised transcript, phonemes, samples at 16 kHz, gender
        return [r for r in csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE) if len(r) >= 7]


WORD_RE = re.compile(r"[A-Za-z']+")


def clean(text):
    """FLEURS text sometimes starts with stray punctuation (". Scientists say...")."""
    return re.sub(r"^[\s.,;:]+", "", text).strip()


def english_sentences():
    """FLoRes id -> English sentence, from every en_us split."""
    en = {}
    for split in ("train", "dev", "test"):
        for r in tsv("en_us", split):
            en.setdefault(r[0], clean(r[2]))
    return en


def english_ok(en, vocab, banned):
    words = WORD_RE.findall(en)
    if not words:
        return False
    if any(w[0].isupper() and w not in ("I", "I'm", "I'll", "I've", "I'd") for w in words[1:]):
        return False
    if words[0].split("'")[0].lower() not in vocab:
        return False
    lowered = {w.lower().split("'")[0] for w in words}
    return not lowered & (GIVEAWAYS | NAMES | banned)


def banned_words(lang, countries):
    """Lowercase names that would give this language's answer away."""
    out = {lang["name"].split()[0].lower(), *(a.lower() for a in lang.get("aliases", []))}
    idx = {c: i for i, c in enumerate(countries["codes"])}
    for a in lang["answers"]:
        if a in idx:
            i = idx[a]
            out.update(w.lower() for n in [countries["names"][i], *countries["aliases"][i]] for w in WORD_RE.findall(n))
    return out - {"and", "of", "the", "republic", "islands", "island", "new", "south", "north", "east", "west"}


# ---- DNSMOS --------------------------------------------------------------------------

class Dnsmos:
    """DNSMOS P.835 overall-quality score (1-5), as in Microsoft's dnsmos_local.py."""
    LEN = 144160  # 9.01 s at 16 kHz

    def __init__(self):
        import onnxruntime as ort
        model = fetch(DNSMOS_URL, CACHE / "dnsmos" / "sig_bak_ovr.onnx")
        self.sess = ort.InferenceSession(str(model), providers=["CPUExecutionProvider"])
        self.poly = np.poly1d([-0.06766283, 1.11546468, 0.04602535])

    def __call__(self, wav_path):
        pcm = ff("-i", str(wav_path), "-ac", "1", "-ar", "16000", "-f", "f32le", "-", capture=True)
        audio = np.frombuffer(pcm, dtype=np.float32)
        while len(audio) < self.LEN:
            audio = np.concatenate([audio, audio])
        hops = int(len(audio) / 16000 - 9.01) + 1
        scores = []
        for h in range(hops):
            seg = audio[h * 16000: h * 16000 + self.LEN]
            if len(seg) < self.LEN:
                break
            _, _, ovr = self.sess.run(None, {"input_1": seg[np.newaxis, :].astype(np.float32)})[0][0]
            scores.append(self.poly(ovr))
        return float(np.mean(scores))


# ---- shortlist -----------------------------------------------------------------------

def pick_candidates(code, config, en, vocab, banned):
    """[(split, file, flores_id, transcript, gender)] for up to CANDIDATES sentences, two speakers each."""
    rng = random.Random(f"{SEED}:{code}")
    out, seen = [], set()
    for split in SPLITS:
        by_sentence = {}
        for r in tsv(config, split):
            fid, file, raw, samples, gender = r[0], r[1], clean(r[2]), int(r[5]), r[6]
            if fid in seen or not (MIN_S <= samples / 16000 <= MAX_RAW_S):
                continue
            if fid not in en or not english_ok(en[fid], vocab, banned):
                continue
            if any(ch.isdigit() for ch in raw):
                continue  # numbers are often years and places in disguise
            by_sentence.setdefault(fid, []).append((split, file, fid, raw, gender))
        ids = sorted(by_sentence)
        rng.shuffle(ids)
        for fid in ids[: CANDIDATES - len({c[2] for c in out})]:
            seen.add(fid)
            out.extend(sorted(by_sentence[fid], key=lambda c: c[1])[:2])
        if len({c[2] for c in out}) >= CANDIDATES:
            break
    return out


def download(config, split, files, attempts=5):
    """Stream the split's tarball and keep the wanted files; stop as soon as all are found.
    A dropped connection is retried (files already saved are not fetched again); if it keeps
    failing, the language goes ahead with the clips it has."""
    dest = CACHE / "fleurs" / config / "wav"
    dest.mkdir(parents=True, exist_ok=True)
    url = f"{HF}/{config}/audio/{split}.tar.gz"
    for attempt in range(1, attempts + 1):
        want = {f for f in files if not (dest / f).exists()}
        if not want:
            return
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "hearabouts-pipeline"})
            with urllib.request.urlopen(req, timeout=60) as r, tarfile.open(fileobj=r, mode="r|gz") as tar:
                for m in tar:
                    name = m.name.rsplit("/", 1)[-1]
                    if m.isfile() and name in want:
                        tmp = dest / (name + ".part")
                        tmp.write_bytes(tar.extractfile(m).read())
                        tmp.replace(dest / name)
                        want.discard(name)
                        if not want:
                            return
            print(f"  {config}/{split}: {len(want)} files not in the tarball", flush=True)
            return
        except (OSError, EOFError, tarfile.TarError) as e:  # network drops, truncated streams
            print(f"  {config}/{split}: connection lost ({e}), attempt {attempt}/{attempts}", flush=True)
            time.sleep(min(60, 5 * attempt))
    print(f"  {config}/{split}: giving up, {len(want)} files missing", flush=True)


def loudness(path):
    """Integrated loudness (LUFS) as measured by ffmpeg's EBU R128 scanner."""
    err = ff("-i", str(path), "-af", "ebur128=framelog=quiet", "-f", "null", "-")
    m = re.findall(r"I:\s+(-?[\d.]+) LUFS", err)
    return float(m[-1])


def process(src, out_stem):
    """Trim, normalise, encode. Returns (duration, lufs, peaks) or None if the clip fails a check."""
    tmp = out_stem.with_suffix(".trim.wav")
    trim = ("silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.15,areverse,"
            "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.3,areverse")
    ff("-i", str(src), "-af", trim, "-ac", "1", str(tmp))
    with wave.open(str(tmp)) as w:
        dur = w.getnframes() / w.getframerate()
    if not MIN_S <= dur <= MAX_S:
        tmp.unlink()
        return None
    err = ff("-i", str(tmp), "-af", f"loudnorm=I={TARGET_LUFS}:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-")
    st = json.loads(err[err.rindex("{"): err.rindex("}") + 1])
    norm = (f"loudnorm=I={TARGET_LUFS}:TP=-1.5:LRA=11:linear=true:measured_I={st['input_i']}:"
            f"measured_TP={st['input_tp']}:measured_LRA={st['input_lra']}:measured_thresh={st['input_thresh']}:"
            f"offset={st['target_offset']}")
    pcm = out_stem.with_suffix(".norm.wav")
    ff("-i", str(tmp), "-af", norm, "-ar", "48000", "-ac", "1", str(pcm))
    ff("-i", str(pcm), "-c:a", "libopus", "-b:a", "48k", "-vbr", "on", "-ac", "1", str(out_stem.with_suffix(".opus")))
    ff("-i", str(pcm), "-c:a", "libmp3lame", "-b:a", "64k", "-ac", "1", str(out_stem.with_suffix(".mp3")))
    with wave.open(str(pcm)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    tmp.unlink()
    pcm.unlink()
    measured = [loudness(out_stem.with_suffix(s)) for s in (".opus", ".mp3")]
    lufs = max(measured, key=lambda v: abs(v - TARGET_LUFS))  # the one furthest from target
    if abs(lufs - TARGET_LUFS) > 1.0:
        for s in (".opus", ".mp3"):
            out_stem.with_suffix(s).unlink()
        return None
    rms = np.array([np.sqrt(np.mean(c ** 2)) if len(c) else 0 for c in np.array_split(x, PEAKS)])
    peaks = [round(float(v), 2) for v in rms / (rms.max() or 1)]
    return round(dur, 2), round(lufs, 1), peaks


def write_rows(path, rows):
    """One JSON object per line: diffs stay readable and the peaks don't take 48 lines each."""
    path.write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n]\n", "utf-8")


def shortlist(only=None):
    languages = {l["code"]: l for l in json.loads((ROOT / "public/data/languages.json").read_text("utf-8"))}
    countries = json.loads((ROOT / "public/data/countries.json").read_text("utf-8"))
    missing = [c for c in FLEURS if c not in languages]
    assert not missing, f"not in languages.json: {missing}"
    codes = [c for c in FLEURS if not only or c in only]

    print("English sentences", flush=True)
    en = english_sentences()
    vocab = {w.split("'")[0] for t in en.values() for w in WORD_RE.findall(t)[1:] if w.islower()}

    plans = {}
    for code in codes:
        plans[code] = pick_candidates(code, FLEURS[code], en, vocab, banned_words(languages[code], countries))
        print(f"  {languages[code]['name']:<18} {len({c[2] for c in plans[code]}):>3} sentences", flush=True)

    def fetch_lang(code):
        by_split = {}
        for split, file, *_ in plans[code]:
            by_split.setdefault(split, []).append(file)
        for split, files in by_split.items():
            download(FLEURS[code], split, files)
        return code

    print("Downloading audio (streams each tarball until the wanted files are found)", flush=True)
    with cf.ThreadPoolExecutor(4) as ex:
        for code in ex.map(fetch_lang, codes):
            print(f"  {languages[code]['name']} done", flush=True)

    print("Scoring and processing", flush=True)
    dnsmos = Dnsmos()
    WORK.mkdir(parents=True, exist_ok=True)
    clips_dir = WORK / "clips"
    clips_dir.mkdir(exist_ok=True)
    old = {c["id"]: c for c in json.loads(SHORTLIST.read_text("utf-8"))} if SHORTLIST.exists() else {}
    result = [c for c in old.values() if c["lang"] not in codes]
    done = set()
    for code in codes:
        wav_dir = CACHE / "fleurs" / FLEURS[code] / "wav"
        scored = []
        for split, file, fid, raw, gender in plans[code]:
            if (wav_dir / file).exists():
                scored.append((dnsmos(wav_dir / file), split, file, fid, raw, gender))
        best, used = [], set()
        for score, split, file, fid, raw, gender in sorted(scored, reverse=True):
            if fid in used or len(best) >= PER_LANG:
                continue
            cid = f"{code}-{fid}"
            out = process(wav_dir / file, clips_dir / cid)
            if not out:
                continue
            used.add(fid)
            dur, lufs, peaks = out
            best.append({
                "id": cid, "lang": code, "fleurs": FLEURS[code], "split": split, "file": file,
                "flores_id": int(fid), "gender": gender.lower(), "duration": dur, "dnsmos": round(score, 2),
                "lufs": lufs, "peaks": peaks, "transcript": raw, "translation_en": en[fid],
            })
        result.extend(best)
        # The raw recordings are only needed for scoring; the clips are made now. (A re-run of this
        # language downloads the ones it needs again.)
        shutil.rmtree(wav_dir, ignore_errors=True)
        # Save after every language so an interrupted run keeps what it has done.
        write_rows(SHORTLIST, result + [c for c in old.values() if c["lang"] in codes and c["lang"] not in done | {code}])
        done.add(code)
        print(f"  {languages[code]['name']:<18} {len(best):>3} clips"
              + (f"  (DNSMOS {best[-1]['dnsmos']}-{best[0]['dnsmos']})" if best else ""), flush=True)
    write_rows(SHORTLIST, result)
    print(f"wrote {len(result)} clips -> {SHORTLIST.relative_to(ROOT)}. Next: npm run audio:review")


# ---- publish -------------------------------------------------------------------------

def publish():
    clips = {c["id"]: c for c in json.loads(SHORTLIST.read_text("utf-8"))}
    d = json.loads(APPROVED.read_text("utf-8")) if APPROVED.exists() else {"approved": [], "rejected": []}
    approved, rejected = d["approved"], d["rejected"]
    # Approved but not in the shortlist (e.g. a shortlist run still in progress): keep what was
    # published for them before, so a partial publish never drops a clip someone approved.
    old_pool = {p["id"]: p for p in json.loads(POOL.read_text("utf-8"))} if POOL.exists() else {}
    lost = [a for a in approved if a not in clips]
    carried = [old_pool[a] for a in lost if a in old_pool and all((PUBLIC_AUDIO / (a + e)).exists() for e in (".opus", ".mp3"))]
    if lost:
        print(f"approved but not in the shortlist yet, kept as published: {len(carried)}, "
              f"missing: {[a for a in lost if a not in old_pool]}")
    approved = [a for a in approved if a in clips]
    # Only the best PUBLISH_PER_LANG approved clips of each language go into the game.
    per_lang = {}
    for cid in sorted(approved, key=lambda a: -clips[a]["dnsmos"]):
        per_lang.setdefault(clips[cid]["lang"], []).append(cid)
    # A language nobody has reviewed takes its best PUBLISH_PER_LANG clips by DNSMOS score.
    reviewed = {clips[c]["lang"] for c in approved + rejected if c in clips}
    for c in sorted(clips.values(), key=lambda c: -c["dnsmos"]):
        if c["lang"] not in reviewed:
            per_lang.setdefault(c["lang"], []).append(c["id"])
    approved = [cid for ids in per_lang.values() for cid in ids[:PUBLISH_PER_LANG]]
    PUBLIC_AUDIO.mkdir(parents=True, exist_ok=True)
    keep = {p["id"] + e for p in carried for e in (".opus", ".mp3")}
    pool = list(carried)
    for cid in approved:
        c = clips[cid]
        for ext in (".opus", ".mp3"):
            shutil.copyfile(WORK / "clips" / (cid + ext), PUBLIC_AUDIO / (cid + ext))
            keep.add(cid + ext)
        pool.append({
            "id": cid, "lang": c["lang"], "duration": c["duration"], "lufs": c["lufs"], "peaks": c["peaks"],
            "transcript": clean(c["transcript"]), "translation_en": clean(c["translation_en"]),
            "fleurs": c["fleurs"], "flores_id": c["flores_id"], "gender": c["gender"],
            "source": SOURCE, "license": LICENSE,
        })
    for f in PUBLIC_AUDIO.iterdir():
        if f.name not in keep:
            f.unlink()
    pool.sort(key=lambda p: p["id"])
    write_rows(POOL, pool)
    langs = len({p["lang"] for p in pool})
    print(f"wrote {len(pool)} clips in {langs} languages -> {POOL.relative_to(ROOT)}")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "shortlist"
    if cmd == "shortlist":
        shortlist(set(sys.argv[2:]) or None)
    elif cmd == "publish":
        publish()
    else:
        sys.exit("usage: build_audio.py [shortlist [lang ...] | publish]")
