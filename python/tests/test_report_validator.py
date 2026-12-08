from python.validators.report_validator import validate_report


def test_valid_report_has_no_errors():
    payload = {
        "total": 2, "passed": 2, "failed": 0, "accuracyPercent": 100,
        "fieldTotal": 5, "fieldPassed": 5, "fieldFailed": 0,
        "activityResults": [], "results": []
    }
    assert validate_report(payload) == []


def test_inconsistent_activity_totals_are_rejected():
    payload = {
        "total": 2, "passed": 1, "failed": 0, "accuracyPercent": 50,
        "fieldTotal": 1, "fieldPassed": 1, "fieldFailed": 0,
        "activityResults": [], "results": []
    }
    assert any("passed + failed" in error for error in validate_report(payload))
