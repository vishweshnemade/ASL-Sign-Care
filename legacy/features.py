"""Feature extraction for SignBridge.

A raw sequence is (T, 126): two hands x 21 landmarks x (x, y, z), zeros when a
hand is missing. This module turns it into (T, 260) features that are:

- position-invariant (landmarks are relative to the wrist)
- scale-invariant (divided by hand size)
- motion-aware (wrist path + frame-to-frame velocity), which is what lets the
  model tell J and Z (drawn in the air) from I and D/G (static look-alikes)
"""
import numpy as np

SEQ_LEN = 30          # frames per sequence (~1 second at 30 fps)
N_LANDMARKS = 21
RAW_DIM = 2 * N_LANDMARKS * 3   # 126
FEATURE_DIM = 260               # 126 normalized + 4 wrist pos, then velocity of all


def resample(seq: np.ndarray, length: int = SEQ_LEN) -> np.ndarray:
    """Linearly resample a (T, D) sequence to a fixed number of frames."""
    seq = np.asarray(seq, dtype=np.float32)
    t = seq.shape[0]
    if t == length:
        return seq
    src = np.linspace(0, t - 1, num=length)
    idx0 = np.floor(src).astype(int)
    idx1 = np.minimum(idx0 + 1, t - 1)
    frac = (src - idx0)[:, None]
    return seq[idx0] * (1 - frac) + seq[idx1] * frac


def _normalize_hand(hand: np.ndarray):
    """hand: (21, 3). Returns (normalized (21, 3), wrist_xy (2,))."""
    if not np.any(hand):
        return np.zeros((N_LANDMARKS, 3), np.float32), np.zeros(2, np.float32)
    wrist = hand[0].copy()
    rel = hand - wrist
    # hand size = wrist to middle-finger base distance (landmark 9)
    size = np.linalg.norm(rel[9]) + 1e-6
    return (rel / size).astype(np.float32), wrist[:2].astype(np.float32)


def sequence_features(seq: np.ndarray) -> np.ndarray:
    """(T, 126) raw landmarks -> (SEQ_LEN, 260) features."""
    seq = resample(seq, SEQ_LEN)
    frames = []
    for frame in seq:
        h1, h2 = frame[:63].reshape(21, 3), frame[63:].reshape(21, 3)
        n1, w1 = _normalize_hand(h1)
        n2, w2 = _normalize_hand(h2)
        frames.append(np.concatenate([n1.ravel(), n2.ravel(), w1, w2]))
    base = np.stack(frames)                       # (T, 130)
    vel = np.zeros_like(base)
    vel[1:] = base[1:] - base[:-1]                # (T, 130)
    return np.concatenate([base, vel], axis=1).astype(np.float32)  # (T, 260)


def landmarks_to_frame(left=None, right=None) -> np.ndarray:
    """Pack up to two hands (each (21, 3) or None) into a (126,) frame.
    Hands are ordered consistently: first slot = first hand passed in."""
    out = np.zeros(RAW_DIM, np.float32)
    if left is not None:
        out[:63] = np.asarray(left, np.float32).ravel()
    if right is not None:
        out[63:] = np.asarray(right, np.float32).ravel()
    return out
