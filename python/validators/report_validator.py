"""Validate the structural integrity of the WIS JSON report."""
from __future__ import annotations
import json
from pathlib import Path
from typing import Any


def validate_report(payload: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    required = {"total", "passed", "failed", "accuracyPercent", "fieldTotal", "fieldPassed", "fieldFailed", "activityResults", "results"}
    missing = sorted(required - payload.keys())
    if missing:
        errors.append(f"Missing report keys: {', '.join(missing)}")
        return errors

    for key in ("total", "passed", "failed", "fieldTotal", "fieldPassed", "fieldFailed"):
        if not isinstance(payload[key], int) or payload[key] < 0:
            errors.append(f"{key} must be a non-negative integer")

    if payload["passed"] + payload["failed"] != payload["total"]:
        errors.append("Activity totals are inconsistent: passed + failed != total")
    if payload["fieldPassed"] + payload["fieldFailed"] != payload["fieldTotal"]:
        errors.append("Field totals are inconsistent: fieldPassed + fieldFailed != fieldTotal")
    if not isinstance(payload["activityResults"], list):
        errors.append("activityResults must be an array")
    if not isinstance(payload["results"], list):
        errors.append("results must be an array")
    return errors


def validate_report_file(path: str | Path) -> dict[str, Any]:
    report_path = Path(path)
    if not report_path.exists():
        raise FileNotFoundError(f"WIS report not found: {report_path}")
    payload = json.loads(report_path.read_text(encoding="utf-8"))
    errors = validate_report(payload)
    if errors:
        raise ValueError("Invalid WIS report:\n- " + "\n- ".join(errors))
    return payload
