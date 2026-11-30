#!/usr/bin/env python3
"""Run ONCE on a laptop that has internet. It saves the hand-tracking files into  collector/mediapipe/
so the recorder then works with NO internet (copy the whole collector folder to the other laptops).

    cd collector
    python download_offline.py
"""
import os
import sys
import urllib.request

VER = "0.10.14"
CDN = f"https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@{VER}/"
GCS = "https://storage.googleapis.com/mediapipe-models/"
FILES = [  # (url, local path, required)
    (CDN + "vision_bundle.mjs", "vision_bundle.mjs", True),
    (CDN + "wasm/vision_wasm_internal.js", "wasm/vision_wasm_internal.js", True),
    (CDN + "wasm/vision_wasm_internal.wasm", "wasm/vision_wasm_internal.wasm", True),
    (CDN + "wasm/vision_wasm_nosimd_internal.js", "wasm/vision_wasm_nosimd_internal.js", False),
    (CDN + "wasm/vision_wasm_nosimd_internal.wasm", "wasm/vision_wasm_nosimd_internal.wasm", False),
    (GCS + "hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task", "hand_landmarker.task", True),
    (GCS + "pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task", "pose_landmarker_lite.task", True),
]

here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "mediapipe")
bad = 0
for url, rel, req in FILES:
    dest = os.path.join(here, rel)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    if os.path.exists(dest) and os.path.getsize(dest) > 1000:
        print("already have", rel)
        continue
    try:
        print("downloading", rel, "...", flush=True)
        urllib.request.urlretrieve(url, dest)
        print("   ok", os.path.getsize(dest) // 1024, "KB")
    except Exception as e:
        print("   FAILED:", e)
        if os.path.exists(dest):
            os.remove(dest)
        if req:
            bad += 1
if bad:
    print(f"\n{bad} required file(s) failed. Check the internet connection (or try a phone hotspot) and run again.")
    sys.exit(1)
print("\nDone. The recorder now works offline. Copy the whole collector folder (including 'mediapipe') to the other laptops.")
