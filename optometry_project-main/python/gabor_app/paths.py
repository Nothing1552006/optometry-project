from __future__ import annotations

import os
from pathlib import Path


APP_NAME = "GaborTherapyApp"


def app_data_dir() -> Path:
    """Return a per-user writable data directory.

    Tests and development can override this with GABOR_APP_DATA_DIR.
    """

    override = os.environ.get("GABOR_APP_DATA_DIR")
    if override:
        path = Path(override)
    else:
        base = os.environ.get("LOCALAPPDATA") or os.environ.get("APPDATA")
        path = Path(base) / APP_NAME if base else Path.home() / f".{APP_NAME.lower()}"
    path.mkdir(parents=True, exist_ok=True)
    return path


def default_db_path() -> Path:
    return app_data_dir() / "gabor_therapy.sqlite3"


def exports_dir() -> Path:
    path = app_data_dir() / "exports"
    path.mkdir(parents=True, exist_ok=True)
    return path


def logs_dir() -> Path:
    path = app_data_dir() / "logs"
    path.mkdir(parents=True, exist_ok=True)
    return path
