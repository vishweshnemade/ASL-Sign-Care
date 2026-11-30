"""Train the SignBridge recognizer and export it for the browser.

Usage:
    python train.py --data data --epochs 60

Model: small 1D-CNN + GRU over a 30-frame window of landmark features, so
motion letters (J, Z) are learned from the movement itself.

Outputs in export/: model.onnx, labels.json, report.txt
"""
import argparse
import json
import os
import re

import numpy as np
import torch
import torch.nn as nn
from sklearn.metrics import classification_report, confusion_matrix
from sklearn.model_selection import train_test_split

from features import FEATURE_DIM, SEQ_LEN, sequence_features


def load_dataset(root):
    labels = sorted(d for d in os.listdir(root)
                    if os.path.isdir(os.path.join(root, d)))
    X, y, people = [], [], []
    for idx, label in enumerate(labels):
        folder = os.path.join(root, label)
        for fn in sorted(os.listdir(folder)):
            if not fn.endswith(".npy"):
                continue
            seq = np.load(os.path.join(folder, fn))
            X.append(sequence_features(seq))
            y.append(idx)
            m = re.match(r"(.+)_\d+\.npy$", fn)
            people.append(m.group(1) if m else "unknown")
    return np.stack(X), np.array(y), np.array(people), labels


def augment(x):
    """x: (B, T, F) tensor. Light noise + random scale on non-velocity part."""
    noise = torch.randn_like(x) * 0.01
    scale = 1 + (torch.rand(x.size(0), 1, 1) - 0.5) * 0.1
    return x * scale + noise


class SignNet(nn.Module):
    def __init__(self, n_classes, feat=FEATURE_DIM, hidden=96):
        super().__init__()
        self.conv = nn.Sequential(
            nn.Conv1d(feat, hidden, kernel_size=3, padding=1),
            nn.BatchNorm1d(hidden), nn.ReLU(),
            nn.Conv1d(hidden, hidden, kernel_size=3, padding=1),
            nn.BatchNorm1d(hidden), nn.ReLU(),
        )
        self.gru = nn.GRU(hidden, hidden, batch_first=True)
        self.drop = nn.Dropout(0.3)
        self.fc = nn.Linear(hidden, n_classes)

    def forward(self, x):                     # x: (B, T, F)
        h = self.conv(x.transpose(1, 2)).transpose(1, 2)
        _, last = self.gru(h)
        return self.fc(self.drop(last[-1]))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data")
    ap.add_argument("--epochs", type=int, default=60)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=2e-3)
    ap.add_argument("--out", default="export")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    torch.manual_seed(0)
    np.random.seed(0)

    X, y, people, labels = load_dataset(args.data)
    print(f"{len(X)} sequences, {len(labels)} classes, "
          f"{len(set(people))} people")

    # Prefer a person-held-out split: it measures generalization to new people.
    unique_people = sorted(set(people))
    if len(unique_people) >= 3:
        test_person = unique_people[-1]
        test_mask = people == test_person
        Xtr, ytr = X[~test_mask], y[~test_mask]
        Xte, yte = X[test_mask], y[test_mask]
        split_note = f"held-out person: {test_person}"
    else:
        Xtr, Xte, ytr, yte = train_test_split(
            X, y, test_size=0.2, stratify=y, random_state=0)
        split_note = ("random split (fewer than 3 people recorded, so accuracy "
                      "will look optimistic)")
    print("split:", split_note)

    mean = Xtr.reshape(-1, FEATURE_DIM).mean(0)
    std = Xtr.reshape(-1, FEATURE_DIM).std(0) + 1e-6
    norm = lambda a: (a - mean) / std
    Xtr_t = torch.tensor(norm(Xtr), dtype=torch.float32)
    Xte_t = torch.tensor(norm(Xte), dtype=torch.float32)
    ytr_t = torch.tensor(ytr, dtype=torch.long)

    model = SignNet(len(labels))
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-3)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, args.epochs)
    loss_fn = nn.CrossEntropyLoss(label_smoothing=0.05)

    for epoch in range(args.epochs):
        model.train()
        perm = torch.randperm(len(Xtr_t))
        total = 0.0
        for i in range(0, len(perm), args.batch):
            idx = perm[i:i + args.batch]
            xb, yb = augment(Xtr_t[idx]), ytr_t[idx]
            opt.zero_grad()
            loss = loss_fn(model(xb), yb)
            loss.backward()
            opt.step()
            total += loss.item() * len(idx)
        sched.step()
        if (epoch + 1) % 5 == 0 or epoch == 0:
            model.eval()
            with torch.no_grad():
                acc = (model(Xte_t).argmax(1).numpy() == yte).mean()
            print(f"epoch {epoch + 1:3d}  loss {total / len(perm):.4f}  "
                  f"test acc {acc:.3f}")

    model.eval()
    with torch.no_grad():
        pred = model(Xte_t).argmax(1).numpy()

    report = classification_report(
        yte, pred, labels=list(range(len(labels))), target_names=labels,
        zero_division=0)
    cm = confusion_matrix(yte, pred, labels=list(range(len(labels))))
    confusions = []
    for i in range(len(labels)):
        for j in range(len(labels)):
            if i != j and cm[i, j] > 0:
                confusions.append((cm[i, j], labels[i], labels[j]))
    confusions.sort(reverse=True)
    lines = [f"split: {split_note}", "", report, "",
             "Top confusions (true -> predicted, count):"]
    lines += [f"  {a} -> {b}: {c}" for c, a, b in confusions[:10]]
    text = "\n".join(lines)
    print(text)
    with open(os.path.join(args.out, "report.txt"), "w") as f:
        f.write(text)

    with open(os.path.join(args.out, "labels.json"), "w") as f:
        json.dump(labels, f)
    # The browser must apply the same normalization.
    with open(os.path.join(args.out, "norm.json"), "w") as f:
        json.dump({"mean": mean.tolist(), "std": std.tolist(),
                   "seq_len": SEQ_LEN}, f)

    dummy = torch.zeros(1, SEQ_LEN, FEATURE_DIM)
    torch.onnx.export(model, dummy, os.path.join(args.out, "model.onnx"),
                      input_names=["input"], output_names=["logits"],
                      dynamic_axes={"input": {0: "batch"}},
                      opset_version=17)
    print("exported to", args.out)


if __name__ == "__main__":
    main()
