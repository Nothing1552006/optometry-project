from __future__ import annotations

from datetime import date

from gabor_app.db import (
    Patient,
    calculate_age,
    init_db,
    list_patients,
    upsert_patient,
)


def test_calculate_age_before_birthday() -> None:
    assert calculate_age("2010-07-02", date(2026, 7, 1)) == 15


def test_calculate_age_after_birthday() -> None:
    assert calculate_age("2010-06-30", date(2026, 7, 1)) == 16


def test_patient_upsert(tmp_path) -> None:
    db = tmp_path / "test.sqlite3"
    init_db(db)
    patient_id = upsert_patient(
        Patient(
            mrd_number="MRD001",
            name="Test Patient",
            date_of_birth="2012-01-01",
            sex="female",
            refractive_error_od="-1.00",
            refractive_error_os="-1.25",
            current_prescription="Specs",
        ),
        db,
    )
    assert patient_id > 0
    rows = list_patients(db)
    assert len(rows) == 1
    assert rows[0]["mrd_number"] == "MRD001"
