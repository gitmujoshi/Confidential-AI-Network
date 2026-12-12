"""Modular task trainers extracted from train.py."""

from trainers.tabular import train_tabular_csv_dir, train_tabular_iris

__all__ = ["train_tabular_csv_dir", "train_tabular_iris"]
