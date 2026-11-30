"""Record labelled landmark sequences from your webcam.

Usage:
    python collect_data.py --labels A B J Z --samples 40 --person nagesh

Controls: SPACE = record one 1-second sequence, N = skip label, Q = quit.
For motion letters (J, Z) perform the full movement while the red REC shows.
Files are saved as data/<LABEL>/<person>_<n>.npy with shape (30, 126).
"""
import argparse
import os
import time

import cv2
import mediapipe as mp
import numpy as np

from features import SEQ_LEN, landmarks_to_frame

mp_hands = mp.solutions.hands
mp_draw = mp.solutions.drawing_utils


def extract_frame(results) -> np.ndarray:
    """Return a (126,) frame. Hands sorted left-to-right in the image so the
    slot order is stable between recording and live use."""
    if not results.multi_hand_landmarks:
        return landmarks_to_frame()
    hands = []
    for lm in results.multi_hand_landmarks[:2]:
        arr = np.array([[p.x, p.y, p.z] for p in lm.landmark], np.float32)
        hands.append(arr)
    hands.sort(key=lambda a: a[0, 0])  # by wrist x
    first = hands[0]
    second = hands[1] if len(hands) > 1 else None
    return landmarks_to_frame(first, second)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--labels", nargs="+", required=True)
    ap.add_argument("--samples", type=int, default=40)
    ap.add_argument("--person", default="p1", help="name used in the file name")
    ap.add_argument("--out", default="data")
    ap.add_argument("--camera", type=int, default=0)
    args = ap.parse_args()

    cap = cv2.VideoCapture(args.camera)
    if not cap.isOpened():
        raise SystemExit("Could not open the camera.")

    with mp_hands.Hands(max_num_hands=2, min_detection_confidence=0.6,
                        min_tracking_confidence=0.5) as hands:
        for label in args.labels:
            folder = os.path.join(args.out, label)
            os.makedirs(folder, exist_ok=True)
            existing = len([f for f in os.listdir(folder)
                            if f.startswith(args.person + "_")])
            n = existing
            target = existing + args.samples
            skip = False
            while n < target and not skip:
                ok, img = cap.read()
                if not ok:
                    continue
                img = cv2.flip(img, 1)
                res = hands.process(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
                if res.multi_hand_landmarks:
                    for lm in res.multi_hand_landmarks:
                        mp_draw.draw_landmarks(img, lm, mp_hands.HAND_CONNECTIONS)
                cv2.putText(img, f"{label}  {n - existing}/{args.samples}  "
                                 "SPACE=record N=skip Q=quit",
                            (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 0), 2)
                cv2.imshow("collect", img)
                key = cv2.waitKey(1) & 0xFF
                if key == ord("q"):
                    cap.release()
                    cv2.destroyAllWindows()
                    return
                if key == ord("n"):
                    skip = True
                if key == ord(" "):
                    frames = []
                    t0 = time.time()
                    while len(frames) < SEQ_LEN:
                        ok, img = cap.read()
                        if not ok:
                            continue
                        img = cv2.flip(img, 1)
                        res = hands.process(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
                        frames.append(extract_frame(res))
                        cv2.circle(img, (30, 70), 12, (0, 0, 255), -1)
                        cv2.putText(img, "REC", (50, 78),
                                    cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 0, 255), 2)
                        cv2.imshow("collect", img)
                        cv2.waitKey(1)
                    seq = np.stack(frames)
                    if np.count_nonzero(seq) < SEQ_LEN * 20:
                        print("Hand not visible enough, sequence discarded.")
                        continue
                    np.save(os.path.join(folder, f"{args.person}_{n}.npy"), seq)
                    n += 1
                    print(f"saved {label} #{n - existing} "
                          f"({time.time() - t0:.1f}s)")
    cap.release()
    cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
