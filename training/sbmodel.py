"""Small neural-net classifier (scikit-learn) with a plain-JSON export.

The exported file holds only weight matrices, so the browser can run it with a few lines of
JavaScript (matrix multiply, ReLU, softmax). No ONNX or TensorFlow needed on the web side.
"""
import json

import numpy as np
from sklearn.decomposition import PCA
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import StandardScaler


class Model:
    def __init__(self, kind, seed=0):
        self.kind, self.seed = kind, seed

    def fit(self, X, y):
        self.scaler = StandardScaler().fit(X)
        Z = self.scaler.transform(X)
        self.pca = None
        if self.kind == "motion":
            k = int(min(160, Z.shape[0] - 1, Z.shape[1]))
            self.pca = PCA(n_components=k, random_state=self.seed).fit(Z)
            Z = self.pca.transform(Z)
            hidden, alpha = (256, 128), 1e-2
        else:
            hidden, alpha = (128, 64), 1e-3
        self.mlp = MLPClassifier(hidden_layer_sizes=hidden, alpha=alpha, max_iter=200, early_stopping=True,
                                 n_iter_no_change=10, random_state=self.seed).fit(Z, y)
        self.labels = [str(c) for c in self.mlp.classes_]
        return self

    def proba(self, X):
        Z = self.scaler.transform(X)
        if self.pca is not None:
            Z = self.pca.transform(Z)
        return self.mlp.predict_proba(Z)

    def to_json(self):
        sc, mu = self.scaler.scale_, self.scaler.mean_
        Ws = [w.astype(np.float64) for w in self.mlp.coefs_]
        bs = [b.astype(np.float64) for b in self.mlp.intercepts_]
        pre = None
        if self.pca is not None:      # fold the scaler into the PCA:  z = x @ A + c
            C = self.pca.components_
            A = (C / sc).T
            c = -(mu / sc + 0) @ C.T - self.pca.mean_ @ C.T
            pre = dict(W=A, b=c)
        else:                         # fold the scaler into the first layer
            bs[0] = bs[0] - (mu / sc) @ Ws[0]
            Ws[0] = Ws[0] / sc[:, None]
        r = lambda m: np.round(m, 6).tolist()
        return dict(kind=self.kind, labels=self.labels,
                    pre=None if pre is None else dict(W=r(pre["W"]), b=r(pre["b"])),
                    layers=[dict(W=r(w), b=r(b)) for w, b in zip(Ws, bs)])


def forward(js, X):
    """Reference inference from the exported JSON (same maths the browser will do). Returns probabilities."""
    Z = np.asarray(X, np.float64)
    if js["pre"] is not None:
        Z = Z @ np.array(js["pre"]["W"]) + np.array(js["pre"]["b"])
    L = js["layers"]
    for i, l in enumerate(L):
        Z = Z @ np.array(l["W"]) + np.array(l["b"])
        if i < len(L) - 1:
            Z = np.maximum(Z, 0)
    Z = Z - Z.max(axis=1, keepdims=True)
    E = np.exp(Z)
    return E / E.sum(axis=1, keepdims=True)


def save(js, path):
    with open(path, "w") as f:
        json.dump(js, f, separators=(",", ":"))
