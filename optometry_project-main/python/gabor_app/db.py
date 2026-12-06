from __future__ import annotations

import csv
import json
import sqlite3
from dataclasses import asdict, dataclass
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from .paths import default_db_path


SCHEMA_VERSION = 1


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def calculate_age(dob_iso: str, on_date: date | None = None) -> int:
    dob = date.fromisoformat(dob_iso)
    today = on_date or date.today()
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


@dataclass
class Patient:
    mrd_number: str
    name: str
    date_of_birth: str
    sex: str
    refractive_error_od: str = ""
    refractive_error_os: str = ""
    current_prescription: str = ""


@dataclass
class Calibration:
    device_name: str
    screen_width_cm: float
    viewing_distance_cm: float
    resolution_width_px: int
    resolution_height_px: int
    fullscreen: bool = True
    verified_frame_rate_hz: float | None = None


def connect(db_path: str | Path | None = None) -> sqlite3.Connection:
    path = Path(db_path) if db_path else default_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db(db_path: str | Path | None = None) -> None:
    with connect(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS schema_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS operators (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                display_name TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS patients (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                mrd_number TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                date_of_birth TEXT NOT NULL,
                sex TEXT NOT NULL,
                refractive_error_od TEXT NOT NULL DEFAULT '',
                refractive_error_os TEXT NOT NULL DEFAULT '',
                current_prescription TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS device_calibrations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                device_name TEXT NOT NULL UNIQUE,
                screen_width_cm REAL NOT NULL,
                viewing_distance_cm REAL NOT NULL,
                resolution_width_px INTEGER NOT NULL,
                resolution_height_px INTEGER NOT NULL,
                fullscreen INTEGER NOT NULL DEFAULT 1,
                verified_frame_rate_hz REAL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS parameter_presets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                module TEXT NOT NULL CHECK(module IN ('diagnostic','therapy')),
                config_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_id INTEGER NOT NULL REFERENCES patients(id),
                calibration_id INTEGER REFERENCES device_calibrations(id),
                module TEXT NOT NULL CHECK(module IN ('diagnostic','therapy')),
                eye TEXT NOT NULL CHECK(eye IN ('OD','OS','binocular')),
                protocol_name TEXT NOT NULL,
                config_json TEXT NOT NULL,
                started_at TEXT NOT NULL,
                ended_at TEXT,
                status TEXT NOT NULL DEFAULT 'created',
                summary_json TEXT NOT NULL DEFAULT '{}'
            );

            CREATE TABLE IF NOT EXISTS trials (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                trial_index INTEGER NOT NULL,
                block_name TEXT NOT NULL,
                stimulus_json TEXT NOT NULL,
                expected_response TEXT,
                actual_response TEXT,
                correct INTEGER,
                response_time_ms REAL,
                stimulus_onset_s REAL,
                frame_rate_hz REAL,
                dropped_frame_warning INTEGER NOT NULL DEFAULT 0,
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS clinician_adjustments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                adjusted_at TEXT NOT NULL,
                parameter TEXT NOT NULL,
                old_value TEXT,
                new_value TEXT,
                reason TEXT NOT NULL DEFAULT ''
            );
            """
        )
        conn.execute(
            "INSERT OR REPLACE INTO schema_meta(key, value) VALUES('schema_version', ?)",
            (str(SCHEMA_VERSION),),
        )
        conn.execute(
            """
            INSERT OR IGNORE INTO operators(username, display_name, created_at)
            VALUES('operator', 'Default Operator', ?)
            """,
            (utc_now_iso(),),
        )


def upsert_patient(patient: Patient, db_path: str | Path | None = None) -> int:
    now = utc_now_iso()
    with connect(db_path) as conn:
        conn.execute(
            """
            INSERT INTO patients(
                mrd_number, name, date_of_birth, sex,
                refractive_error_od, refractive_error_os, current_prescription,
                created_at, updated_at
            )
            VALUES(:mrd_number, :name, :date_of_birth, :sex,
                   :refractive_error_od, :refractive_error_os, :current_prescription,
                   :created_at, :updated_at)
            ON CONFLICT(mrd_number) DO UPDATE SET
                name=excluded.name,
                date_of_birth=excluded.date_of_birth,
                sex=excluded.sex,
                refractive_error_od=excluded.refractive_error_od,
                refractive_error_os=excluded.refractive_error_os,
                current_prescription=excluded.current_prescription,
                updated_at=excluded.updated_at
            """,
            {**asdict(patient), "created_at": now, "updated_at": now},
        )
        row = conn.execute(
            "SELECT id FROM patients WHERE mrd_number = ?", (patient.mrd_number,)
        ).fetchone()
        return int(row["id"])


def upsert_calibration(calibration: Calibration, db_path: str | Path | None = None) -> int:
    now = utc_now_iso()
    payload = asdict(calibration)
    payload["fullscreen"] = 1 if calibration.fullscreen else 0
    payload["created_at"] = now
    payload["updated_at"] = now
    with connect(db_path) as conn:
        conn.execute(
            """
            INSERT INTO device_calibrations(
                device_name, screen_width_cm, viewing_distance_cm,
                resolution_width_px, resolution_height_px, fullscreen,
                verified_frame_rate_hz, created_at, updated_at
            )
            VALUES(:device_name, :screen_width_cm, :viewing_distance_cm,
                   :resolution_width_px, :resolution_height_px, :fullscreen,
                   :verified_frame_rate_hz, :created_at, :updated_at)
            ON CONFLICT(device_name) DO UPDATE SET
                screen_width_cm=excluded.screen_width_cm,
                viewing_distance_cm=excluded.viewing_distance_cm,
                resolution_width_px=excluded.resolution_width_px,
                resolution_height_px=excluded.resolution_height_px,
                fullscreen=excluded.fullscreen,
                verified_frame_rate_hz=excluded.verified_frame_rate_hz,
                updated_at=excluded.updated_at
            """,
            payload,
        )
        row = conn.execute(
            "SELECT id FROM device_calibrations WHERE device_name = ?",
            (calibration.device_name,),
        ).fetchone()
        return int(row["id"])


def create_session(
    *,
    patient_id: int,
    calibration_id: int | None,
    module: str,
    eye: str,
    protocol_name: str,
    config: dict[str, Any],
    db_path: str | Path | None = None,
) -> int:
    with connect(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO sessions(
                patient_id, calibration_id, module, eye, protocol_name,
                config_json, started_at, status
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, 'running')
            """,
            (
                patient_id,
                calibration_id,
                module,
                eye,
                protocol_name,
                json.dumps(config, sort_keys=True),
                utc_now_iso(),
            ),
        )
        return int(cur.lastrowid)


def add_trials(
    session_id: int,
    trials: Iterable[dict[str, Any]],
    db_path: str | Path | None = None,
) -> None:
    now = utc_now_iso()
    with connect(db_path) as conn:
        conn.executemany(
            """
            INSERT INTO trials(
                session_id, trial_index, block_name, stimulus_json,
                expected_response, actual_response, correct, response_time_ms,
                stimulus_onset_s, frame_rate_hz, dropped_frame_warning, notes, created_at
            )
            VALUES(:session_id, :trial_index, :block_name, :stimulus_json,
                   :expected_response, :actual_response, :correct, :response_time_ms,
                   :stimulus_onset_s, :frame_rate_hz, :dropped_frame_warning,
                   :notes, :created_at)
            """,
            [
                {
                    "session_id": session_id,
                    "trial_index": t["trial_index"],
                    "block_name": t.get("block_name", ""),
                    "stimulus_json": json.dumps(t.get("stimulus", {}), sort_keys=True),
                    "expected_response": t.get("expected_response"),
                    "actual_response": t.get("actual_response"),
                    "correct": None
                    if t.get("correct") is None
                    else (1 if t.get("correct") else 0),
                    "response_time_ms": t.get("response_time_ms"),
                    "stimulus_onset_s": t.get("stimulus_onset_s"),
                    "frame_rate_hz": t.get("frame_rate_hz"),
                    "dropped_frame_warning": 1 if t.get("dropped_frame_warning") else 0,
                    "notes": t.get("notes", ""),
                    "created_at": now,
                }
                for t in trials
            ],
        )


def finish_session(
    session_id: int,
    *,
    status: str,
    summary: dict[str, Any],
    db_path: str | Path | None = None,
) -> None:
    with connect(db_path) as conn:
        conn.execute(
            """
            UPDATE sessions
            SET ended_at = ?, status = ?, summary_json = ?
            WHERE id = ?
            """,
            (utc_now_iso(), status, json.dumps(summary, sort_keys=True), session_id),
        )


def add_adjustments(
    session_id: int,
    adjustments: Iterable[dict[str, Any]],
    db_path: str | Path | None = None,
) -> None:
    rows = list(adjustments)
    if not rows:
        return
    with connect(db_path) as conn:
        conn.executemany(
            """
            INSERT INTO clinician_adjustments(
                session_id, adjusted_at, parameter, old_value, new_value, reason
            )
            VALUES(:session_id, :adjusted_at, :parameter, :old_value, :new_value, :reason)
            """,
            [
                {
                    "session_id": session_id,
                    "adjusted_at": row.get("adjusted_at") or utc_now_iso(),
                    "parameter": row.get("parameter", ""),
                    "old_value": None if row.get("old_value") is None else str(row.get("old_value")),
                    "new_value": None if row.get("new_value") is None else str(row.get("new_value")),
                    "reason": row.get("reason", ""),
                }
                for row in rows
            ],
        )


def list_patients(db_path: str | Path | None = None) -> list[dict[str, Any]]:
    init_db(db_path)
    with connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT *, 
                   CAST(strftime('%Y', 'now') - strftime('%Y', date_of_birth) -
                   (strftime('%m-%d', 'now') < strftime('%m-%d', date_of_birth)) AS INTEGER) AS age
            FROM patients
            ORDER BY updated_at DESC, name ASC
            """
        ).fetchall()
        return [dict(r) for r in rows]


def list_sessions(db_path: str | Path | None = None) -> list[dict[str, Any]]:
    init_db(db_path)
    with connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT s.*, p.mrd_number, p.name AS patient_name
            FROM sessions s
            JOIN patients p ON p.id = s.patient_id
            ORDER BY s.started_at DESC
            """
        ).fetchall()
        out = []
        for row in rows:
            d = dict(row)
            d["summary"] = json.loads(d.pop("summary_json") or "{}")
            d["config"] = json.loads(d.pop("config_json") or "{}")
            out.append(d)
        return out


def export_trials_csv(output_path: str | Path, db_path: str | Path | None = None) -> Path:
    init_db(db_path)
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    with connect(db_path) as conn, out.open("w", newline="", encoding="utf-8") as f:
        rows = conn.execute(
            """
            SELECT
                s.id AS session_id, s.module, s.eye, s.protocol_name,
                p.mrd_number, p.name AS patient_name,
                t.trial_index, t.block_name, t.stimulus_json,
                t.expected_response, t.actual_response, t.correct,
                t.response_time_ms, t.frame_rate_hz, t.dropped_frame_warning,
                t.notes, t.created_at
            FROM trials t
            JOIN sessions s ON s.id = t.session_id
            JOIN patients p ON p.id = s.patient_id
            ORDER BY s.id, t.trial_index
            """
        ).fetchall()
        fieldnames = rows[0].keys() if rows else [
            "session_id",
            "module",
            "eye",
            "protocol_name",
            "mrd_number",
            "patient_name",
            "trial_index",
            "block_name",
            "stimulus_json",
            "expected_response",
            "actual_response",
            "correct",
            "response_time_ms",
            "frame_rate_hz",
            "dropped_frame_warning",
            "notes",
            "created_at",
        ]
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for row in rows:
            writer.writerow(dict(row))
    return out
