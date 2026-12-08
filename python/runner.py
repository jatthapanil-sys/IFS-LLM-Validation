"""CLI quality gate for the WIS report produced by the Playwright workflow."""
from pathlib import Path
from python.validators.report_validator import validate_report_file

if __name__ == "__main__":
    report = Path("reports/wis-validation-report.json")
    payload = validate_report_file(report)
    print("WIS report structure: PASS")
    print(f"Activities: {payload['passed']}/{payload['total']} passed")
    print(f"Field accuracy: {payload.get('fieldAccuracyPercent', 'N/A')}%")
    if payload["failed"]:
        raise SystemExit("WIS report contains failed activities; CI quality gate failed.")
