#!/usr/bin/env python3
"""Reclaimer CLI adapter for the published Py4CSR library."""

import argparse
import importlib.metadata
import json
from pathlib import Path

import numpy as np
import pandas as pd
from py4csr.clinical.statistical_engine import ClinicalStatisticalEngine


def summary(args):
    if args.value == args.group:
        raise ValueError("Choose different value and group columns")
    table = pd.read_csv(args.input, usecols=[args.value, args.group], dtype={args.group: "string"})
    if table.empty or table[args.group].isna().any():
        raise ValueError("Provide at least one row and a group for every row")
    values = pd.to_numeric(table[args.value], errors="raise")
    if not np.isfinite(values).all():
        raise ValueError("The value column must contain finite numbers")
    table[args.value] = values
    results = ClinicalStatisticalEngine().calculate_continuous_stats(
        table, args.value, args.group, "n mean median", base_decimals=args.decimals
    )
    report = {
        "provider": "py4csr",
        "provider_version": importlib.metadata.version("py4csr"),
        "rows": len(table),
        "group_column": args.group,
        "value_column": args.value,
        "statistics": json.loads(results.to_json(orient="records")),
    }
    encoded = json.dumps(report, allow_nan=False, indent=2) + "\n"
    if args.output is None:
        print(encoded, end="")
    else:
        with args.output.open("x", encoding="utf-8") as stream:
            stream.write(encoded)
        print(json.dumps({"output": str(args.output), "rows": len(table)}))


def main():
    parser = argparse.ArgumentParser(prog="tracecsr", description=__doc__)
    parser.add_argument("--version", action="version", version="Py4CSR " + importlib.metadata.version("py4csr"))
    commands = parser.add_subparsers(dest="operation", required=True)
    command = commands.add_parser("summary", help="Summarize a numeric CSV column by group")
    command.add_argument("--input", type=Path, required=True)
    command.add_argument("--value", required=True)
    command.add_argument("--group", required=True)
    command.add_argument("--decimals", type=int, choices=range(0, 7), default=2)
    command.add_argument("--output", type=Path)
    args = parser.parse_args()
    try:
        summary(args)
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
