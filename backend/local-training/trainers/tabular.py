"""Tabular trainers (CSV artifacts & scikit-learn Iris demo)."""

from __future__ import annotations

import csv
import pickle
from pathlib import Path

from ml_metadata import evaluation_summary
from trainer_helpers import TrainResult, _seed


def train_tabular_csv_dir(out_dir: Path, data_dir: Path, epochs: int, fast: bool) -> TrainResult:
    import numpy as np
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import accuracy_score, log_loss
    from sklearn.model_selection import train_test_split

    csv_files = sorted(data_dir.glob("*.csv"))
    if not csv_files:
        raise FileNotFoundError(f"No CSV files under {data_dir}")

    path = csv_files[0]
    rows_x = []
    rows_y = []
    with open(path, newline="") as f:
        reader = csv.reader(f)
        next(reader, None)
        for row in reader:
            if not row:
                continue
            feats = [float(x) for x in row[:-1]]
            label = int(float(row[-1]))
            rows_x.append(feats)
            rows_y.append(label)

    X = np.asarray(rows_x, dtype=np.float32)
    y = np.asarray(rows_y, dtype=np.int64)
    if len(X) < 4:
        raise ValueError("Need at least 4 rows in CSV for train/test split")

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.25, random_state=_seed(), stratify=y if len(set(y)) > 1 else None
    )

    max_iter = 120 if fast else 400
    clf = LogisticRegression(max_iter=max_iter, n_jobs=1)
    clf.fit(X_train, y_train)
    preds = clf.predict(X_test)
    probs = clf.predict_proba(X_test)

    acc = float(accuracy_score(y_test, preds))
    loss = float(log_loss(y_test, probs))
    evaluation = evaluation_summary(
        correct=int((preds == y_test).sum()),
        n=int(len(y_test)),
        split="held-out 25% stratified split of the first CSV file",
        split_seed=_seed(),
        loss=loss,
    )

    artifact_path = out_dir / "model.bin"
    artifact_path.write_bytes(pickle.dumps(clf))

    return TrainResult(
        accuracy=acc,
        loss=loss,
        epochsCompleted=max(1, int(epochs)),
        artifactUri=f"file://{artifact_path}",
        extra={
            "taskType": "tabular",
            "dataset": path.name,
            "model": "logistic_regression_csv",
            "source": "artifact_csv",
            "evaluation": evaluation,
        },
    )


def train_tabular_iris(
    out_dir: Path, epochs: int, fast: bool, architecture: str = "logistic-regression"
) -> TrainResult:
    from sklearn.datasets import load_iris
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import accuracy_score, log_loss
    from sklearn.model_selection import train_test_split

    data = load_iris()
    X_train, X_test, y_train, y_test = train_test_split(
        data.data, data.target, test_size=0.25, random_state=_seed(), stratify=data.target
    )

    max_iter = 80 if fast else 200
    max_iter = max_iter + max(0, epochs - 1) * (40 if fast else 80)

    clf = LogisticRegression(max_iter=max_iter, n_jobs=1)
    clf.fit(X_train, y_train)
    preds = clf.predict(X_test)
    probs = clf.predict_proba(X_test)

    acc = float(accuracy_score(y_test, preds))
    loss = float(log_loss(y_test, probs))
    evaluation = evaluation_summary(
        correct=int((preds == y_test).sum()),
        n=int(len(y_test)),
        split="held-out 25% stratified split of scikit-learn iris",
        split_seed=_seed(),
        loss=loss,
    )

    artifact_path = out_dir / "model.bin"
    artifact_path.write_bytes(pickle.dumps(clf))

    model_label = architecture or "logistic-regression"
    return TrainResult(
        accuracy=acc,
        loss=loss,
        epochsCompleted=epochs,
        artifactUri=f"file://{artifact_path}",
        extra={
            "taskType": "tabular",
            "dataset": "iris",
            "model": model_label,
            "source": "demo_iris",
            "evaluation": evaluation,
        },
    )
