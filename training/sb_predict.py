#!/usr/bin/env python3
"""Run the trained models on recordings. Use it to test a NEW person after training:

    python sb_predict.py model  new_member.zip

Prints, for every take in the collector export, what the model answered, and the overall accuracy.
It is also the reference implementation for the browser app (same features, same maths).
"""
import io
import json
import os
import sys
import zipfile

import numpy as np

import sbcore
from sbcore import motion_features, static_features
from sbmodel import forward


class Recognizer:
    def __init__(self, folder):
        self.m = {}
        for k in ("static", "motion"):
            p = os.path.join(folder, f"{k}_model.json")
            if os.path.exists(p):
                self.m[k] = json.load(open(p))
        meta = json.load(open(os.path.join(folder, "meta.json")))
        sbcore.MIRROR_LEFT = meta.get("mirror_left", True)

    def static(self, a, dominant="right"):
        """a: (frames,358) held-shape frames. Returns (label, confidence) averaged over the frames."""
        js = self.m["static"]
        f = static_features(a, dominant)
        if not len(f):
            return None, 0.0
        p = forward(js, f).mean(axis=0)
        i = int(p.argmax())
        return (js["labels"][i] if p[i] >= js["reject_below"] else None), float(p[i])

    def motion(self, a, dominant="right"):
        """a: (frames,358) one whole movement. Returns (label, confidence)."""
        js = self.m["motion"]
        p = forward(js, motion_features(a, dominant)[None])[0]
        i = int(p.argmax())
        return (js["labels"][i] if p[i] >= js["reject_below"] else None), float(p[i])


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        return 1
    rec = Recognizer(sys.argv[1])
    z = zipfile.ZipFile(sys.argv[2])
    man = json.loads(z.read("manifest.json"))
    dom = man["member"].get("dominant", "right")
    ok = n = 0
    for t in man["takes"]:
        a = np.load(io.BytesIO(z.read(t["file"])))
        kind = t["mode"]
        if kind not in rec.m:
            continue
        lab, conf = (rec.static if kind == "static" else rec.motion)(a, dom)
        n += 1
        ok += lab == t["label"]
        mark = "ok " if lab == t["label"] else "BAD"
        print(f"{mark} {t['label']:<10} -> {str(lab):<10} {conf:.2f}")
    print(f"\n{ok}/{n} correct ({100*ok/max(n,1):.1f}%) for member {man['member']['name']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
