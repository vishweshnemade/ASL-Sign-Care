#!/usr/bin/env python3
"""Builds a FAKE team dataset (5 members + 1 extra test member) in the exact collector format.

    python make_synthetic.py --vocab ../collector/vocab.json --out fake_dataset --zip fake_newbie.zip

ONLY for testing the training pipeline end to end (file formats, left-handed mirroring, export).
Accuracy on this data says nothing about real signing. Never present it as a result.
Make vocab.json with:  node -e "global.window={};require('./vocab.js');console.log(JSON.stringify(window.VOCAB))" > vocab.json
"""
import argparse
import csv
import io
import json
import os
import zipfile

import numpy as np

D = 358
OFF = (1, 129)
OFFP = 257


def hand_world(curl, R):
    """Toy 21-point hand (metres, wrist at origin) with five curl values 0..1."""
    P = np.zeros((21, 3))
    mcp = {5: (-0.025, 0.09), 9: (0.0, 0.095), 13: (0.022, 0.09), 17: (0.042, 0.08)}
    seg = (0.04, 0.025, 0.02)
    for fi, (base, c) in enumerate(zip((5, 9, 13, 17), curl[1:])):
        x, y = mcp[base]
        p = np.array([x, y, 0.0]); P[base] = p
        ang = 0.0
        for j in range(3):
            ang += c * 1.4
            d = np.array([0.0, np.cos(ang), -np.sin(ang)])
            p = p + d * seg[j]
            P[base + 1 + j] = p
    p = np.array([-0.02, 0.02, 0.0]); P[1] = p
    for j in range(3):
        ang = np.radians(135) - curl[0] * 1.3 * (j + 1) / 2
        p = p + np.array([np.cos(ang), np.sin(ang), -0.2 * curl[0]]) * 0.03
        P[2 + j] = p
    return P @ R.T


def euler(a):
    ax, ay, az = a
    Rx = np.array([[1, 0, 0], [0, np.cos(ax), -np.sin(ax)], [0, np.sin(ax), np.cos(ax)]])
    Ry = np.array([[np.cos(ay), 0, np.sin(ay)], [0, 1, 0], [-np.sin(ay), 0, np.cos(ay)]])
    Rz = np.array([[np.cos(az), -np.sin(az), 0], [np.sin(az), np.cos(az), 0], [0, 0, 1]])
    return Rz @ Ry @ Rx


def traj(kind, p, t):
    """Wrist path in shoulder-width units, t in 0..1."""
    if kind == 0:
        return np.array([p[0] * t, p[1] * t])
    if kind == 1:
        return np.array([p[0] * np.sin(np.pi * t), p[1] * t])
    if kind == 2:
        return np.array([p[0] * np.cos(2 * np.pi * t) - p[0], p[1] * np.sin(2 * np.pi * t)])
    if kind == 3:
        return np.array([p[0] * t, p[1] * np.sign(np.sin(6 * np.pi * t)) * 0.5])
    return np.array([p[0] * (1 - t), p[1] * t * t])


def class_specs(labels, vocab_items, seed=7):
    rng = np.random.default_rng(seed)
    spec = {}
    for lab, mode, hands in vocab_items:
        spec[lab] = dict(mode=mode, hands=hands, curl=rng.uniform(0, 1, 5), curl2=rng.uniform(0, 1, 5),
                         eul=rng.uniform(-1.0, 1.0, 3), eul2=rng.uniform(-1.0, 1.0, 3),
                         start=rng.uniform([-0.8, -0.9], [0.8, 0.5]), tk=int(rng.integers(0, 5)),
                         tp=rng.uniform(0.3, 1.2, 2) * rng.choice([-1, 1], 2), start2=rng.uniform([-0.5, -0.3], [0.5, 0.6]))
    return spec


def make_take(spec, person, rng):
    sizeF, off, spd, jit = person["size"], person["off"], person["speed"], person["jit"]
    motion = spec["mode"] == "motion"
    n_active = int(rng.integers(40, 60) / spd) if motion else 10
    pad = int(rng.integers(6, 14)) if motion else 0
    N = n_active + 2 * pad
    a = np.zeros((N, D), np.float32)
    a[:, 0] = np.cumsum(np.full(N, 1000 / 25.0 * rng.uniform(0.9, 1.1)))
    sh = np.array([0.5, 0.55]) + off
    sw = 0.24 * sizeF
    a[:, OFFP] = 1
    P = np.zeros((25, 4)); P[:, 3] = 0.9
    P[0, :2] = sh + [0, -0.2]; P[11, :2] = sh + [sw / 2, 0]; P[12, :2] = sh - [sw / 2, 0]
    for i in range(N):
        a[i, OFFP + 1:OFFP + 101] = (P + np.c_[rng.normal(0, .002, (25, 2)), np.zeros((25, 2))]).reshape(-1)
    nh = 2 if spec["hands"] == 2 else 1
    for h in range(nh):
        curl = np.clip((spec["curl"] if h == 0 else spec["curl2"]) + rng.normal(0, jit, 5), 0, 1)
        R = euler((spec["eul"] if h == 0 else spec["eul2"]) + rng.normal(0, jit * 0.8, 3))
        W = hand_world(curl, R)
        st = (spec["start"] if h == 0 else spec["start2"]) + rng.normal(0, 0.05, 2)
        slot = 0 if h == 0 else 1
        for i in range(N):
            tt = 0.0 if i < pad else (1.0 if i >= pad + n_active else (i - pad) / max(n_active - 1, 1))
            if motion and h == 0:
                w2 = st + traj(spec["tk"], spec["tp"], tt)
            else:
                w2 = st
            wrist = sh + w2 * sw
            wn = W + rng.normal(0, 0.0012, W.shape)
            nrm = np.zeros((21, 3))
            nrm[:, 0] = wrist[0] + wn[:, 0] * 2.2 * sizeF
            nrm[:, 1] = wrist[1] - wn[:, 1] * 2.2 * sizeF
            nrm[:, 2] = wn[:, 2]
            o = OFF[slot]
            a[i, o] = 1; a[i, o + 1] = 0.97
            a[i, o + 2:o + 65] = nrm.reshape(-1)
            a[i, o + 65:o + 128] = wn.reshape(-1)
    return a


def mirror_left(a):
    """A left-handed signer = the right-handed recording mirrored, dominant hand in slot 1."""
    b = a.copy()
    for s in (0, 1):
        n = b[:, OFF[s] + 2:OFF[s] + 65].reshape(-1, 21, 3); w = b[:, OFF[s] + 65:OFF[s] + 128].reshape(-1, 21, 3)
        pres = b[:, OFF[s]] == 1
        n[pres, :, 0] = 1 - n[pres, :, 0]; w[pres, :, 0] = -w[pres, :, 0]
        b[:, OFF[s] + 2:OFF[s] + 65] = n.reshape(-1, 63); b[:, OFF[s] + 65:OFF[s] + 128] = w.reshape(-1, 63)
    P = b[:, OFFP + 1:OFFP + 101].reshape(-1, 25, 4).copy()
    P[:, :, 0] = 1 - P[:, :, 0]
    P[:, [11, 12]] = P[:, [12, 11]]
    b[:, OFFP + 1:OFFP + 101] = P.reshape(-1, 100)
    out = b.copy()                       # swap slots: dominant hand -> slot 1
    out[:, OFF[0]:OFF[0] + 128], out[:, OFF[1]:OFF[1] + 128] = b[:, OFF[1]:OFF[1] + 128], b[:, OFF[0]:OFF[0] + 128]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--vocab", default="vocab.json")
    ap.add_argument("--out", default="fake_dataset")
    ap.add_argument("--zip", default="fake_newbie.zip")
    ap.add_argument("--takes", type=int, default=8)
    a = ap.parse_args()
    V = json.load(open(a.vocab))
    items = [(x["label"], x["mode"], x.get("hands", 1)) for x in V["letters"] + V["words"]]
    spec = class_specs([i[0] for i in items], items)
    people = [
        dict(id="ali", size=1.0, off=np.array([0.0, 0.0]), speed=1.0, jit=0.10, hand="right"),
        dict(id="sara", size=0.85, off=np.array([0.04, 0.03]), speed=1.2, jit=0.12, hand="right"),
        dict(id="ravi", size=1.2, off=np.array([-0.05, -0.02]), speed=0.9, jit=0.10, hand="right"),
        dict(id="meena", size=0.95, off=np.array([0.02, 0.05]), speed=1.1, jit=0.12, hand="left"),
        dict(id="kabir", size=1.1, off=np.array([-0.02, 0.0]), speed=1.0, jit=0.11, hand="right"),
        dict(id="newbie", size=0.9, off=np.array([0.0, -0.04]), speed=1.05, jit=0.11, hand="right"),
    ]
    os.makedirs(a.out, exist_ok=True)
    rows, zbuf = [], {}
    for p in people:
        rng = np.random.default_rng(abs(hash(p["id"])) % 2**32 if False else sum(map(ord, p["id"])))
        for lab, mode, hands in items:
            for k in range(a.takes):
                arr = make_take(spec[lab], p, rng)
                if p["hand"] == "left":
                    arr = mirror_left(arr)
                arr = arr.astype(np.float32)
                if p["id"] == "newbie":
                    zbuf[(lab, k)] = (arr, mode, hands)
                    continue
                folder = "".join(c if c.isalnum() else "_" for c in lab)
                os.makedirs(os.path.join(a.out, folder), exist_ok=True)
                rel = f"{folder}/{p['id']}_{k+1}.npy"
                np.save(os.path.join(a.out, rel), arr)
                rows.append([rel, p["id"], lab, "letter" if len(lab) == 1 else "word", mode, hands, k + 1, "", len(arr), 25, p["hand"]])
    with open(os.path.join(a.out, "index.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["file", "member", "label", "group", "mode", "hands", "idx", "variation", "frames", "fps", "dominant"])
        w.writerows(rows)
    man = dict(format="signbridge-take-v1", mock=False, member=dict(name="Newbie", id="newbie", dominant="right"), takes=[])
    with zipfile.ZipFile(a.zip, "w") as z:
        for (lab, k), (arr, mode, hands) in zbuf.items():
            bio = io.BytesIO(); np.save(bio, arr)
            fn = f"takes/{lab}/newbie_{k+1}.npy"
            z.writestr(fn, bio.getvalue())
            man["takes"].append(dict(file=fn, label=lab, mode=mode, hands=hands, idx=k + 1, frames=len(arr)))
        z.writestr("manifest.json", json.dumps(man))
    print(f"wrote {len(rows)} takes for 5 fake members to {a.out}/ and a held-out zip {a.zip}")


if __name__ == "__main__":
    main()
