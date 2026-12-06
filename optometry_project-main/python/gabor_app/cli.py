from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from . import __version__
from .db import (
    Calibration,
    Patient,
    add_adjustments,
    add_trials,
    create_session,
    export_trials_csv,
    finish_session,
    init_db,
    list_patients,
    list_sessions,
    upsert_calibration,
    upsert_patient,
)
from .paths import default_db_path, exports_dir
from .protocols import DEFAULT_DIAGNOSTIC_CONFIG, DEFAULT_THERAPY_CONFIG, default_config
from .stimulus_runner import run_session


def _print_json(payload: Any) -> None:
    print(json.dumps(payload, indent=2, sort_keys=True))


def cmd_init_db(args: argparse.Namespace) -> None:
    init_db(args.db)
    _print_json({"ok": True, "db": str(args.db or default_db_path())})


def cmd_default_config(args: argparse.Namespace) -> None:
    config = default_config(args.module)
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(config, indent=2, sort_keys=True), encoding="utf-8")
    _print_json({"ok": True, "output": str(out)})


def cmd_register_patient(args: argparse.Namespace) -> None:
    init_db(args.db)
    patient = Patient(
        mrd_number=args.mrd,
        name=args.name,
        date_of_birth=args.dob,
        sex=args.sex,
        refractive_error_od=args.od or "",
        refractive_error_os=args.os or "",
        current_prescription=args.prescription or "",
    )
    patient_id = upsert_patient(patient, args.db)
    _print_json({"ok": True, "patient_id": patient_id})


def cmd_save_calibration(args: argparse.Namespace) -> None:
    init_db(args.db)
    calibration = Calibration(
        device_name=args.device_name,
        screen_width_cm=args.screen_width_cm,
        viewing_distance_cm=args.viewing_distance_cm,
        resolution_width_px=args.resolution_width_px,
        resolution_height_px=args.resolution_height_px,
        fullscreen=not args.windowed,
        verified_frame_rate_hz=args.frame_rate,
    )
    calibration_id = upsert_calibration(calibration, args.db)
    _print_json({"ok": True, "calibration_id": calibration_id})


def cmd_list_patients(args: argparse.Namespace) -> None:
    _print_json({"patients": list_patients(args.db)})


def cmd_list_sessions(args: argparse.Namespace) -> None:
    _print_json({"sessions": list_sessions(args.db)})


def cmd_run_session(args: argparse.Namespace) -> None:
    init_db(args.db)
    output = Path(args.output)
    run_session(args.config, output, simulate=args.simulate)
    result = json.loads(output.read_text(encoding="utf-8"))

    session_id = None
    if args.patient_id:
        config = json.loads(Path(args.config).read_text(encoding="utf-8"))
        session_id = create_session(
            patient_id=args.patient_id,
            calibration_id=args.calibration_id,
            module=config.get("module", "diagnostic"),
            eye=args.eye,
            protocol_name=config.get("protocol_name", config.get("module", "session")),
            config=config,
            db_path=args.db,
        )
        add_trials(session_id, result.get("trials", []), args.db)
        add_adjustments(session_id, result.get("adjustments", []), args.db)
        finish_session(
            session_id,
            status=result.get("status", "completed"),
            summary=result.get("summary", {}),
            db_path=args.db,
        )

    _print_json(
        {
            "ok": True,
            "output": str(output),
            "status": result.get("status"),
            "summary": result.get("summary"),
            "session_id": session_id,
        }
    )


def cmd_export_csv(args: argparse.Namespace) -> None:
    out = Path(args.output) if args.output else exports_dir() / "trials_export.csv"
    path = export_trials_csv(out, args.db)
    _print_json({"ok": True, "output": str(path)})


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="gabor-app")
    parser.add_argument("--version", action="version", version=__version__)
    sub = parser.add_subparsers(required=True)

    init = sub.add_parser("init-db")
    init.add_argument("--db")
    init.set_defaults(func=cmd_init_db)

    default = sub.add_parser("default-config")
    default.add_argument("module", choices=["diagnostic", "therapy"])
    default.add_argument("output")
    default.set_defaults(func=cmd_default_config)

    patient = sub.add_parser("register-patient")
    patient.add_argument("--db")
    patient.add_argument("--mrd", required=True)
    patient.add_argument("--name", required=True)
    patient.add_argument("--dob", required=True)
    patient.add_argument("--sex", required=True)
    patient.add_argument("--od")
    patient.add_argument("--os")
    patient.add_argument("--prescription")
    patient.set_defaults(func=cmd_register_patient)

    cal = sub.add_parser("save-calibration")
    cal.add_argument("--db")
    cal.add_argument("--device-name", required=True)
    cal.add_argument("--screen-width-cm", type=float, required=True)
    cal.add_argument("--viewing-distance-cm", type=float, default=60)
    cal.add_argument("--resolution-width-px", type=int, required=True)
    cal.add_argument("--resolution-height-px", type=int, required=True)
    cal.add_argument("--frame-rate", type=float)
    cal.add_argument("--windowed", action="store_true")
    cal.set_defaults(func=cmd_save_calibration)

    lp = sub.add_parser("list-patients")
    lp.add_argument("--db")
    lp.set_defaults(func=cmd_list_patients)

    ls = sub.add_parser("list-sessions")
    ls.add_argument("--db")
    ls.set_defaults(func=cmd_list_sessions)

    run = sub.add_parser("run-session")
    run.add_argument("config")
    run.add_argument("output")
    run.add_argument("--db")
    run.add_argument("--patient-id", type=int)
    run.add_argument("--calibration-id", type=int)
    run.add_argument("--eye", choices=["OD", "OS", "binocular"], default="binocular")
    run.add_argument("--simulate", action="store_true")
    run.set_defaults(func=cmd_run_session)

    export = sub.add_parser("export-csv")
    export.add_argument("--db")
    export.add_argument("--output")
    export.set_defaults(func=cmd_export_csv)

    return parser


def main(argv: list[str] | None = None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
