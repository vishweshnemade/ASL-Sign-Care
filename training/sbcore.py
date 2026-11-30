"""SignBridge core: dataset loading, normalisation, features, augmentation.  Pure numpy.

Input  : the merged dataset written by merge_check.py  (dataset/<LABEL>/<member>_<n>.npy + index.csv)
         every .npy is (frames, 358) float32, layout:
           col 0            t_ms
           col 1            hand slot 0 (signer's RIGHT hand) present flag, col 2 score,
                            cols 3..65  21x(x,y,z) image-normalised, cols 66..128 21x(x,y,z) world (metres)
           col 129          hand slot 1 (signer's LEFT hand), same inner layout
           col 257          pose present flag, cols 258..357 = 25 pose landmarks x (x,y,z,visibility)

Everything below is deliberately simple so it can be re-implemented in JavaScript for the browser app.
The golden file written by train_model.py lets you check a JS port number by number.
"""
import csv
import os

import numpy as np

D = 358
OFF = (1, 129)          # hand slot offsets
OFFP = 257              # pose offset
FEATURE_VERSION = "sbf-1"
T_MOTION = 16           # time steps every motion sign is resampled to
HAND_F = 80             # per-hand, per-frame feature size: 72 shape + 6 position + 1 hand scale + 1 present
MIRROR_LEFT = True      # left-dominant members are mirrored so every signer looks right-handed


# ------------------------------------------------------------------ loading
def load_index(root):
    """Returns a list of take dicts from <root>/index.csv (written by merge_check.py)."""
    takes = []
    with open(os.path.join(root, "index.csv"), newline="") as f:
        for r in csv.DictReader(f):
            takes.append(dict(path=os.path.join(root, r["file"]), member=r["member"], label=r["label"],
                              group=r["group"], mode=r["mode"], hands=int(r["hands"]),
                              dominant=(r.get("dominant") or "right"), idx=r["idx"]))
    return takes


def load_arr(take):
    a = np.load(take["path"])
    if a.ndim != 2 or a.shape[1] != D:
        raise ValueError(f"{take['path']}: bad shape {a.shape}")
    return a.astype(np.float32)


# ------------------------------------------------------------------ handedness
def mirror_take(a):
    """Mirror a take left<->right (image x -> 1-x, world x -> -x). Absent rows stay zero."""
    a = a.copy()
    for s in (0, 1):
        pres = a[:, OFF[s]] == 1
        if not pres.any():
            continue
        n = a[:, OFF[s] + 2:OFF[s] + 65].reshape(-1, 21, 3).copy()
        w = a[:, OFF[s] + 65:OFF[s] + 128].reshape(-1, 21, 3).copy()
        n[:, :, 0] = 1 - n[:, :, 0]
        w[:, :, 0] = -w[:, :, 0]
        n[~pres] = 0
        w[~pres] = 0
        a[:, OFF[s] + 2:OFF[s] + 65] = n.reshape(-1, 63)
        a[:, OFF[s] + 65:OFF[s] + 128] = w.reshape(-1, 63)
    pp = a[:, OFFP] == 1
    if pp.any():
        P = a[:, OFFP + 1:OFFP + 101].reshape(-1, 25, 4).copy()
        P[:, :, 0] = 1 - P[:, :, 0]
        P[~pp] = 0
        a[:, OFFP + 1:OFFP + 101] = P.reshape(-1, 100)
    return a


def orient(a, dominant):
    """Returns (take, dominant_slot, other_slot). Left-dominant signers are mirrored."""
    if dominant == "left":
        return (mirror_take(a) if MIRROR_LEFT else a), 1, 0
    return a, 0, 1


# ------------------------------------------------------------------ features
def body_frame(a):
    """Shoulder centre (2,), shoulder width (scalar) from the take's median. Image units. ok=False if no pose."""
    P = a[:, OFFP + 1:OFFP + 101].reshape(len(a), 25, 4)
    ok = (a[:, OFFP] == 1) & (P[:, 11, 3] > 0.5) & (P[:, 12, 3] > 0.5)
    if not ok.any():
        return np.array([0.5, 0.55], np.float32), 0.25, False
    c = np.median((P[ok][:, 11, :2] + P[ok][:, 12, :2]) / 2, axis=0)
    sw = float(np.median(np.linalg.norm(P[ok][:, 11, :2] - P[ok][:, 12, :2], axis=1)))
    return c.astype(np.float32), max(sw, 0.05), True


def hand_arrays(a, s):
    pres = a[:, OFF[s]] == 1
    nrm = a[:, OFF[s] + 2:OFF[s] + 65].reshape(-1, 21, 3)
    wld = a[:, OFF[s] + 65:OFF[s] + 128].reshape(-1, 21, 3)
    return pres, nrm, wld


def shape72(wld):
    """Hand shape from world landmarks: wrist-centred, divided by hand size (wrist -> middle knuckle).
    63 coordinates + 4 thumb-to-fingertip distances + 5 tip-to-wrist distances = 72.  Orientation is kept."""
    w = wld - wld[:, 0:1]
    sc = np.maximum(np.linalg.norm(w[:, 9], axis=1), 1e-4)[:, None, None]
    w = w / sc
    d1 = np.linalg.norm(w[:, [8, 12, 16, 20]] - w[:, 4:5], axis=2)
    d2 = np.linalg.norm(w[:, [4, 8, 12, 16, 20]], axis=2)
    return np.concatenate([w.reshape(len(w), 63), d1, d2], axis=1)


def pos7(nrm, c, sw):
    """Wrist, index tip, pinky tip relative to the shoulder centre, in shoulder-widths (6) + hand scale (1)."""
    pts = (nrm[:, [0, 8, 20], :2] - c) / sw
    hs = np.linalg.norm(nrm[:, 9, :2] - nrm[:, 0, :2], axis=1, keepdims=True) / sw
    return np.concatenate([pts.reshape(len(nrm), 6), hs], axis=1)


def hand80(a, s, c, sw):
    pres, nrm, wld = hand_arrays(a, s)
    f = np.concatenate([shape72(wld), pos7(nrm, c, sw), pres[:, None].astype(np.float32)], axis=1)
    return f.astype(np.float32), pres


def static_features(a, dominant):
    """One 72-vector per frame in which the dominant hand is visible."""
    a, ds, _ = orient(a, dominant)
    pres, _, wld = hand_arrays(a, ds)
    if not pres.any():
        return np.zeros((0, 72), np.float32)
    return shape72(wld[pres]).astype(np.float32)


def _fill(f, pres):
    """Fill frames where the hand was missing with the nearest earlier (else later) present frame."""
    if not pres.any():
        return np.zeros_like(f)
    idx = np.where(pres, np.arange(len(f)), -1)
    idx = np.maximum.accumulate(idx)
    idx[idx < 0] = int(np.argmax(pres))
    g = f[idx].copy()
    g[:, -1] = pres
    return g


def _active(g):
    """Trim idle frames at the start and end (speed below 12% of the peak). Returns (lo, hi)."""
    P = np.concatenate([g[:, 72:78], g[:, HAND_F + 72:HAND_F + 78]], axis=1)
    if len(P) < 4:
        return 0, len(g) - 1
    sp = np.linalg.norm(np.diff(P, axis=0), axis=1)
    sp = np.convolve(sp, np.ones(3) / 3, mode="same")
    if sp.max() < 1e-6:
        return 0, len(g) - 1
    idx = np.where(sp > 0.12 * sp.max())[0]
    lo, hi = max(int(idx[0]) - 2, 0), min(int(idx[-1]) + 3, len(g) - 1)
    return (lo, hi) if hi - lo >= 8 else (0, len(g) - 1)


def _resample(F, T, lo=0.0, hi=1.0, gamma=1.0):
    n = len(F)
    u = np.linspace(0, 1, T) ** gamma
    pos = (lo + (hi - lo) * u) * (n - 1)
    i0 = np.floor(pos).astype(int)
    i1 = np.minimum(i0 + 1, n - 1)
    w = (pos - i0)[:, None]
    out = F[i0] * (1 - w) + F[i1] * w
    near = np.rint(pos).astype(int)
    for col in (HAND_F - 1, 2 * HAND_F - 1):
        out[:, col] = F[near, col]
    return out


def motion_features(a, dominant, rng=None, T=T_MOTION):
    """Fixed-length vector for a whole motion take.
    16 time steps x (dominant hand 80 + other hand 80)  +  16 x 12 position velocities  = 2752 numbers."""
    a, ds, os_ = orient(a, dominant)
    c, sw, _ = body_frame(a)
    fd, pd = hand80(a, ds, c, sw)
    fo, po = hand80(a, os_, c, sw)
    g = np.concatenate([_fill(fd, pd), _fill(fo, po)], axis=1)
    lo_i, hi_i = _active(g)
    g = g[lo_i:hi_i + 1]
    lo = hi = gamma = None
    if rng is not None:                       # augmentation: jitter the crop and the speed profile
        lo, hi = rng.uniform(0, 0.10), 1 - rng.uniform(0, 0.10)
        gamma = rng.uniform(0.85, 1.18)
    F = _resample(g, T, lo if lo is not None else 0.0, hi if hi is not None else 1.0, gamma if gamma else 1.0)
    pos = np.concatenate([F[:, 72:78], F[:, HAND_F + 72:HAND_F + 78]], axis=1)
    vel = np.vstack([np.zeros((1, 12), np.float32), np.diff(pos, axis=0)]) * 5.0
    return np.concatenate([F.reshape(-1), vel.reshape(-1)]).astype(np.float32)


MOTION_DIM = T_MOTION * 2 * HAND_F + T_MOTION * 12


# ------------------------------------------------------------------ augmentation (raw landmark space)
def _rot(rng, deg):
    ax, ay, az = np.radians(rng.normal(0, deg, 3))
    Rx = np.array([[1, 0, 0], [0, np.cos(ax), -np.sin(ax)], [0, np.sin(ax), np.cos(ax)]])
    Ry = np.array([[np.cos(ay), 0, np.sin(ay)], [0, 1, 0], [-np.sin(ay), 0, np.cos(ay)]])
    Rz = np.array([[np.cos(az), -np.sin(az), 0], [np.sin(az), np.cos(az), 0], [0, 0, 1]])
    return Rz @ Ry @ Rx


def augment_raw(a, rng, rot_deg=7.0, pos_sd=0.025, scale_sd=0.06, noise=0.0015):
    """Simulates a different camera angle, distance, hand position and tracker noise (same take length)."""
    a = a.copy()
    R = _rot(rng, rot_deg)
    c, _, _ = body_frame(a)
    s = float(np.clip(rng.normal(1.0, scale_sd), 0.8, 1.2))
    off = rng.normal(0, pos_sd, 2)
    for k in (0, 1):
        pres = a[:, OFF[k]] == 1
        if not pres.any():
            continue
        w = a[:, OFF[k] + 65:OFF[k] + 128].reshape(-1, 21, 3).copy()
        w[pres] = w[pres] @ R.T + rng.normal(0, noise, w[pres].shape)
        w[~pres] = 0
        n = a[:, OFF[k] + 2:OFF[k] + 65].reshape(-1, 21, 3).copy()
        xy = n[:, :, :2]
        xy[pres] = c + s * (xy[pres] - c) + off + rng.normal(0, noise * 2, xy[pres].shape)
        n[:, :, :2] = xy
        n[~pres] = 0
        a[:, OFF[k] + 65:OFF[k] + 128] = w.reshape(-1, 63)
        a[:, OFF[k] + 2:OFF[k] + 65] = n.reshape(-1, 63)
    return a


# ------------------------------------------------------------------ datasets
def build(kind, takes, aug, rng):
    """kind: 'static' or 'motion'. Returns X, y (labels), member, take_id.
    aug = number of augmented copies per take (0 for evaluation data)."""
    X, y, mem, tid = [], [], [], []
    for ti, t in enumerate(takes):
        if t["mode"] != kind:
            continue
        a = load_arr(t)
        versions = [None] + [True] * aug
        for v in versions:
            b = a if v is None else augment_raw(a, rng)
            if kind == "static":
                f = static_features(b, t["dominant"])
                if len(f):
                    X.append(f)
                    y += [t["label"]] * len(f)
                    mem += [t["member"]] * len(f)
                    tid += [ti] * len(f)
            else:
                X.append(motion_features(b, t["dominant"], rng if v else None)[None])
                y.append(t["label"])
                mem.append(t["member"])
                tid.append(ti)
    if not X:
        dim = 72 if kind == "static" else MOTION_DIM
        return np.zeros((0, dim), np.float32), np.array([]), np.array([]), np.array([], int)
    return np.vstack(X), np.array(y), np.array(mem), np.array(tid)
