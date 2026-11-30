#!/usr/bin/env python3
"""Combine and check the .zip exports of every team member.

Usage:
    python merge_check.py ali.zip sara.zip ravi.zip ... [--out dataset] [--target 8] [--min-members 3] [--allow-mock]

What it does
  1. Opens each member's export and validates every take (shape, no NaN, same layout).
  2. Warns about mixed vocab versions, duplicate members and test (MOCK) data.
  3. Prints a coverage table: for every sign, how many takes each member recorded.
  4. Lists exactly what each member still has to record.
  5. Writes the merged dataset:  <out>/<LABEL>/<member>_<n>.npy  and  <out>/index.csv

Each .npy is (frames, 358). Column layout is described in manifest.json inside every zip.
"""
import argparse
import csv
import io
import json
import os
import sys
import zipfile

import numpy as np

D = 358
FORMAT = "signbridge-take-v1"


def load_export(path):
    """Returns (manifest, vocab, takes) where takes = [(meta, array)] or raises ValueError."""
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
        if "manifest.json" not in names:
            raise ValueError("manifest.json missing")
        man = json.loads(z.read("manifest.json"))
        if man.get("format") != FORMAT:
            raise ValueError(f"unknown format {man.get('format')!r}")
        vocab = json.loads(z.read("vocab_snapshot.json")) if "vocab_snapshot.json" in names else None
        takes, problems = [], []
        for meta in man["takes"]:
            fn = meta["file"]
            if fn not in names:
                problems.append(f"{fn}: file missing in zip")
                continue
            try:
                arr = np.load(io.BytesIO(z.read(fn)))
            except Exception as e:  # corrupt npy
                problems.append(f"{fn}: cannot read ({e})")
                continue
            if arr.ndim != 2 or arr.shape[1] != D:
                problems.append(f"{fn}: shape {arr.shape}, expected (frames, {D})")
            elif arr.dtype != np.float32:
                problems.append(f"{fn}: dtype {arr.dtype}, expected float32")
            elif not np.isfinite(arr).all():
                problems.append(f"{fn}: contains NaN or inf")
            elif arr.shape[0] != meta.get("frames", arr.shape[0]):
                problems.append(f"{fn}: frame count differs from manifest")
            else:
                takes.append((meta, arr))
    return man, vocab, takes, problems


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("zips", nargs="+")
    ap.add_argument("--out", default="dataset")
    ap.add_argument("--target", type=int, default=8, help="takes each member should have per sign")
    ap.add_argument("--min-members", type=int, default=3, help="members that must be complete for each sign")
    ap.add_argument("--allow-mock", action="store_true", help="accept test (MOCK) exports")
    a = ap.parse_args()

    exports, errors = {}, 0
    for path in a.zips:
        try:
            man, vocab, takes, problems = load_export(path)
        except Exception as e:
            print(f"ERROR  {path}: {e}")
            errors += 1
            continue
        mid = man["member"]["id"]
        if man.get("mock") and not a.allow_mock:
            print(f"SKIP   {path}: test (MOCK) data, not real recordings. Use --allow-mock only for testing.")
            continue
        for p in problems:
            print(f"WARN   {path}: {p}")
        prev = exports.get(mid)
        if prev:
            keep_new = len(takes) > len(prev["takes"])
            print(f"NOTE   member '{mid}' appears twice; keeping the export with more takes "
                  f"({'this one' if keep_new else os.path.basename(prev['path'])}).")
            if not keep_new:
                continue
        exports[mid] = dict(path=path, man=man, vocab=vocab, takes=takes)

    if not exports:
        print("No usable exports.")
        return 1

    members = sorted(exports)
    hashes = {m: exports[m]["man"].get("vocabHash") for m in members}
    if len(set(hashes.values())) > 1:
        print("WARN   members used DIFFERENT vocab.js versions: " + ", ".join(f"{m}={h}" for m, h in hashes.items()))
        print("       Labels or sign definitions may not match. Re-record or align vocab.js first.")
    langs = {exports[m]["man"].get("language") for m in members}
    if len(langs) > 1:
        print("WARN   members chose different languages/alphabets:", langs)

    # item order and metadata from the first member's vocab snapshot
    first_vocab = next((exports[m]["vocab"] for m in members if exports[m]["vocab"]), None)
    if first_vocab:
        items = [(x["label"], "letter", x["mode"], x.get("hands", 1)) for x in first_vocab["letters"]] + \
                [(x["label"], "word", x["mode"], x.get("hands", 1)) for x in first_vocab["words"]]
    else:
        seen = {}
        for m in members:
            for meta, _ in exports[m]["takes"]:
                seen.setdefault(meta["label"], (meta["label"], meta["group"], meta["mode"], meta["hands"]))
        items = list(seen.values())

    counts = {(m, lab): 0 for m in members for lab, *_ in items}
    for m in members:
        for meta, _ in exports[m]["takes"]:
            counts[(m, meta["label"])] = counts.get((m, meta["label"]), 0) + 1

    # ---- write merged dataset ----
    os.makedirs(a.out, exist_ok=True)
    rows = []
    known = {lab for lab, *_ in items} if first_vocab else None
    skipped = {}
    for m in members:
        dom = exports[m]["man"]["member"].get("dominant", "right")
        for meta, arr in exports[m]["takes"]:
            if known is not None and meta["label"] not in known:      # e.g. a sign that was later removed from vocab.js
                skipped[meta["label"]] = skipped.get(meta["label"], 0) + 1
                continue
            folder = "".join(c if c.isalnum() else "_" for c in meta["label"])
            os.makedirs(os.path.join(a.out, folder), exist_ok=True)
            rel = f"{folder}/{m}_{meta['idx']}.npy"
            np.save(os.path.join(a.out, rel), arr)
            rows.append([rel, m, meta["label"], meta["group"], meta["mode"], meta["hands"], meta["idx"],
                         meta.get("variation", ""), arr.shape[0], meta.get("qc", {}).get("fps", ""), dom])
    for lab, n in skipped.items():
        print(f"NOTE   {n} take(s) of '{lab}' skipped: it is not in the vocab list used for recording.")
    with open(os.path.join(a.out, "index.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["file", "member", "label", "group", "mode", "hands", "idx", "variation", "frames", "fps", "dominant"])
        w.writerows(rows)

    # ---- coverage table ----
    colw = max(7, max(len(m) for m in members) + 1)
    print("\nCOVERAGE (takes per member, target %d)" % a.target)
    print(f"{'sign':<12}{'type':<8}" + "".join(f"{m:>{colw}}" for m in members) + "   status")
    gaps, short_people = [], {m: [] for m in members}
    for lab, grp, mode, hands in items:
        full = [m for m in members if counts[(m, lab)] >= a.target]
        for m in members:
            if counts[(m, lab)] < a.target:
                short_people[m].append((lab, counts[(m, lab)]))
        ok = len(full) >= a.min_members
        status = "ok" if len(full) == len(members) else ("ok (some members short)" if ok else f"NEEDS MORE ({len(full)}/{a.min_members} members complete)")
        if not ok:
            gaps.append(lab)
        cells = "".join(f"{counts[(m, lab)]:>{colw}}" for m in members)
        print(f"{lab:<12}{mode:<8}{cells}   {status}")

    print("\nWHAT EACH MEMBER STILL NEEDS")
    for m in members:
        s = short_people[m]
        print(f"  {m}: " + ("complete" if not s else ", ".join(f"{l} ({n}/{a.target})" for l, n in s)))

    total = len(rows)
    print(f"\n{total} takes from {len(members)} member(s) written to '{a.out}/'  (index: {a.out}/index.csv)")
    if len(members) < a.min_members:
        print(f"NOT READY: only {len(members)} member(s); at least {a.min_members} are needed for a held-out-person test.")
    elif gaps:
        print("NOT READY: these signs lack enough members: " + ", ".join(gaps))
    else:
        print("READY for training.")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
