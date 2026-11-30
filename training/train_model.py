#!/usr/bin/env python3
"""Train the SignBridge models from the merged team dataset.

    python train_model.py --data dataset --out model

Steps
  1. Check the dataset (members, takes per sign).
  2. Leave-one-person-out test: train on everybody except one member, test on that member, repeat for
     every member. This is the honest accuracy for "a person the model has never seen".
  3. Train the final models on everybody and export them as JSON.
  4. Write report.json / report.txt, golden.json (for the JavaScript port) and meta.json.

Two models, because the two kinds of signs need different information:
  static  : hand shape from ONE frame (letters A-Z except J and Z, plus any other 'static' sign)
  motion  : the whole movement over time, hands + body (J, Z and the words)
"""
import argparse
import json
import os
import sys
import time
from collections import Counter, defaultdict

import numpy as np

import sbcore
from sbcore import build, load_index, load_arr, motion_features, static_features
from sbmodel import Model, forward, save


def log(*a):
    print(*a, flush=True)


# ------------------------------------------------------------------ dataset checks
def check(takes, min_members, min_total, solo=False):
    ok = True
    members = sorted({t["member"] for t in takes})
    log(f"Members ({len(members)}): " + ", ".join(f"{m} [{next(t['dominant'] for t in takes if t['member'] == m)}-handed]" for m in members))
    per = defaultdict(lambda: defaultdict(int))
    for t in takes:
        per[t["label"]][t["member"]] += 1
    weak = []
    for lab, d in per.items():
        if len(d) < min_members or sum(d.values()) < min_total:
            weak.append(f"{lab} ({sum(d.values())} takes, {len(d)} members)")
    if weak:
        log(f"WARNING: {len(weak)} sign(s) have too little data (need >= {min_members} members and >= {min_total} takes):")
        log("         " + ", ".join(weak[:12]) + (f" ... and {len(weak)-12} more" if len(weak) > 12 else ""))
        ok = False
    if len(members) < 2 and not solo:
        log("ERROR: need at least 2 members to run a leave-one-person-out test. With one signer, add --solo.")
        ok = False
    if solo:
        log("SOLO MODE: one signer. Accuracy below is 'same signer, takes the model has not seen'. It does NOT show how it works for other people.")
    return ok, members


# ------------------------------------------------------------------ leave-one-person-out
def lopo(kind, takes, members, aug, seed):
    rows = []        # (member, true, pred, conf, take_id)
    kinds = [t for t in takes if t["mode"] == kind]
    if not kinds:
        return rows
    for m in members:
        tr = [t for t in kinds if t["member"] != m]
        te = [t for t in kinds if t["member"] == m]
        if not te or len({t["member"] for t in tr}) < 1:
            continue
        rng = np.random.default_rng(seed)
        Xtr, ytr, _, _ = build(kind, tr, aug, rng)
        Xte, yte, _, tid = build(kind, te, 0, None)
        if len(Xtr) == 0 or len(Xte) == 0:
            continue
        t0 = time.time()
        mdl = Model(kind, seed).fit(Xtr, ytr)
        P = mdl.proba(Xte)
        labs = np.array(mdl.labels)
        if kind == "static":      # average the frames of each held-out take
            for ti in np.unique(tid):
                p = P[tid == ti].mean(axis=0)
                rows.append((m, str(yte[tid == ti][0]), labs[p.argmax()], float(p.max()), int(ti)))
        else:
            for i in range(len(P)):
                rows.append((m, str(yte[i]), labs[P[i].argmax()], float(P[i].max()), int(tid[i])))
        acc = np.mean([r[1] == r[2] for r in rows if r[0] == m])
        log(f"   [{kind}] held out {m:<10} take accuracy {acc*100:5.1f}%   ({time.time()-t0:.0f}s)")
    return rows


def solo_cv(kind, takes, aug, seed, folds=4):
    """One signer: split each sign's takes into folds, train on the other folds, test on the held-out takes."""
    rows = []
    kinds = [t for t in takes if t["mode"] == kind]
    if not kinds:
        return rows
    seen = defaultdict(int)
    fold_of = {}
    for t in sorted(kinds, key=lambda t: (t["label"], str(t["idx"]))):
        fold_of[id(t)] = seen[t["label"]] % folds
        seen[t["label"]] += 1
    for k in range(folds):
        tr = [t for t in kinds if fold_of[id(t)] != k]
        te = [t for t in kinds if fold_of[id(t)] == k]
        if not te or not tr:
            continue
        rng = np.random.default_rng(seed)
        Xtr, ytr, _, _ = build(kind, tr, aug, rng)
        Xte, yte, _, tid = build(kind, te, 0, None)
        if len(Xtr) == 0 or len(Xte) == 0:
            continue
        t0 = time.time()
        mdl = Model(kind, seed).fit(Xtr, ytr)
        P = mdl.proba(Xte)
        labs = np.array(mdl.labels)
        name = f"fold{k+1}"
        if kind == "static":
            for ti in np.unique(tid):
                p = P[tid == ti].mean(axis=0)
                rows.append((name, str(yte[tid == ti][0]), labs[p.argmax()], float(p.max()), int(ti)))
        else:
            for i in range(len(P)):
                rows.append((name, str(yte[i]), labs[P[i].argmax()], float(P[i].max()), int(tid[i])))
        acc = np.mean([r[1] == r[2] for r in rows if r[0] == name])
        log(f"   [{kind}] {name}: held-out take accuracy {acc*100:5.1f}%   ({time.time()-t0:.0f}s)")
    return rows


def summarise(kind, rows):
    if not rows:
        return None
    true = np.array([r[1] for r in rows]); pred = np.array([r[2] for r in rows]); conf = np.array([r[3] for r in rows])
    mem = np.array([r[0] for r in rows])
    ok = true == pred
    rep = dict(kind=kind, takes_tested=len(rows), accuracy=round(float(ok.mean()), 4),
               per_member={m: round(float(ok[mem == m].mean()), 4) for m in sorted(set(mem))},
               per_sign={}, confusions=[])
    for lab in sorted(set(true)):
        rep["per_sign"][lab] = dict(n=int((true == lab).sum()), recall=round(float(ok[true == lab].mean()), 4))
    c = Counter((t, p) for t, p in zip(true, pred) if t != p)
    rep["confusions"] = [dict(true=t, predicted=p, count=n) for (t, p), n in c.most_common(12)]
    # rejection threshold: lowest confidence cut-off that keeps >= 95% of accepted answers correct
    best, curve = 0.6, []
    for th in np.arange(0.30, 0.96, 0.05):
        acc_mask = conf >= th
        if acc_mask.sum() == 0:
            continue
        prec, cov = float(ok[acc_mask].mean()), float(acc_mask.mean())
        curve.append(dict(threshold=round(float(th), 2), precision=round(prec, 4), coverage=round(cov, 4)))
    good = [c_ for c_ in curve if c_["precision"] >= 0.95]
    if good:
        best = good[0]["threshold"]
    rep["reject_below"] = best
    rep["threshold_curve"] = curve
    return rep


def report_text(reps, solo=False):
    L = []
    if solo:
        L.append("SOLO MODE: one signer. Numbers are for takes the model never saw, from the SAME person.")
        L.append("They say nothing about other people. Add members later and rerun without --solo.\n")
    for r in reps:
        if not r:
            continue
        L.append(f"=== {r['kind'].upper()} model: " + ("held-out takes, same signer" if solo else "leave-one-person-out") + " ===")
        L.append(f"take accuracy on " + ("unseen takes" if solo else "unseen people") + f": {r['accuracy']*100:.1f}%  ({r['takes_tested']} takes)")
        L.append(("per fold: " if solo else "per held-out member: ") + ", ".join(f"{m} {a*100:.0f}%" for m, a in r["per_member"].items()))
        worst = sorted(r["per_sign"].items(), key=lambda kv: kv[1]["recall"])[:8]
        L.append("weakest signs: " + ", ".join(f"{k} {v['recall']*100:.0f}%" for k, v in worst))
        if r["confusions"]:
            L.append("most confused: " + ", ".join(f"{c['true']}->{c['predicted']} x{c['count']}" for c in r["confusions"][:8]))
        L.append(f"suggested reject-below confidence: {r['reject_below']}")
        L.append("")
    return "\n".join(L)


# ------------------------------------------------------------------ golden test vectors for the JS port
def golden(takes, out, seed):
    g = {}
    st = next((t for t in takes if t["mode"] == "static"), None)
    mo = next((t for t in takes if t["mode"] == "motion"), None)
    if st:
        a = load_arr(st)[:4]
        g["static"] = dict(dominant=st["dominant"], rows=np.round(a, 5).tolist(),
                           features=np.round(static_features(a, st["dominant"]), 5).tolist())
    if mo:
        a = load_arr(mo)
        g["motion"] = dict(dominant=mo["dominant"], rows=np.round(a, 5).tolist(),
                           features=np.round(motion_features(a, mo["dominant"]), 5).tolist())
    with open(os.path.join(out, "golden.json"), "w") as f:
        json.dump(g, f, separators=(",", ":"))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="dataset", help="folder written by merge_check.py")
    ap.add_argument("--out", default="model")
    ap.add_argument("--aug", type=int, default=4, help="augmented copies per training take")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--min-members", type=int, default=3)
    ap.add_argument("--min-total", type=int, default=None, help="default 12, or 6 with --solo")
    ap.add_argument("--solo", action="store_true", help="only ONE person recorded: test on held-out takes instead of held-out people")
    ap.add_argument("--no-lopo", action="store_true", help="skip the leave-one-person-out test (not recommended)")
    ap.add_argument("--no-mirror", action="store_true", help="debug: do not mirror left-handed members")
    ap.add_argument("--force", action="store_true", help="train even if the dataset check fails")
    a = ap.parse_args()
    if a.no_mirror:
        sbcore.MIRROR_LEFT = False

    takes = load_index(a.data)
    log(f"{len(takes)} takes loaded from {a.data}/")
    if a.min_total is None:
        a.min_total = 6 if a.solo else 12
    if a.solo:
        a.min_members = 1
    ok, members = check(takes, a.min_members, a.min_total, a.solo)
    if not ok and not a.force:
        log("Fix the data first (see merge_check.py), or run with --force to train anyway.")
        return 1
    os.makedirs(a.out, exist_ok=True)

    reps = []
    if not a.no_lopo:
        for kind in ("static", "motion"):
            log(f"\n{'Held-out takes (solo)' if a.solo else 'Leave-one-person-out'}: {kind} model")
            reps.append(summarise(kind, solo_cv(kind, takes, a.aug, a.seed) if a.solo else lopo(kind, takes, members, a.aug, a.seed)))
        txt = report_text(reps, a.solo)
        log("\n" + txt)
        with open(os.path.join(a.out, "report.txt"), "w") as f:
            f.write(txt)
    rep_by = {r["kind"]: r for r in reps if r}

    meta = dict(feature_version=sbcore.FEATURE_VERSION, t_motion=sbcore.T_MOTION, mirror_left=sbcore.MIRROR_LEFT,
                members=members, trained_on_takes=len(takes), models={})
    for kind in ("static", "motion"):
        if not any(t["mode"] == kind for t in takes):
            continue
        log(f"\nFinal {kind} model on all {len(members)} members ...")
        rng = np.random.default_rng(a.seed)
        X, y, _, _ = build(kind, takes, a.aug, rng)
        mdl = Model(kind, a.seed).fit(X, y)
        js = mdl.to_json()
        # the exported JSON must reproduce scikit-learn's answers exactly
        Xc = X[:: max(1, len(X) // 300)]
        err = float(np.abs(forward(js, Xc) - mdl.proba(Xc)).max())
        log(f"   export check: max difference to scikit-learn = {err:.2e}")
        if err > 1e-4:
            log("ERROR: exported model does not match. Not saved.")
            return 2
        js["reject_below"] = rep_by.get(kind, {}).get("reject_below", 0.6)
        js["feature_version"] = sbcore.FEATURE_VERSION
        save(js, os.path.join(a.out, f"{kind}_model.json"))
        meta["models"][kind] = dict(classes=js["labels"], reject_below=js["reject_below"],
                                    lopo_accuracy=rep_by.get(kind, {}).get("accuracy"), solo=a.solo)
    with open(os.path.join(a.out, "meta.json"), "w") as f:
        json.dump(meta, f, indent=1)
    if reps:
        with open(os.path.join(a.out, "report.json"), "w") as f:
            json.dump(rep_by, f, indent=1)
    golden(takes, a.out, a.seed)
    log(f"\nSaved to {a.out}/: static_model.json, motion_model.json, meta.json, report.json/txt, golden.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
