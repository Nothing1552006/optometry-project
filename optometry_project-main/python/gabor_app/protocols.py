from __future__ import annotations

import copy
import itertools
import random
from dataclasses import dataclass, field
from typing import Any


ORIENTATION_KEYS = {
    "right": "right",
    "left": "left",
    "up": "up",
    "down": "down",
}

ORIENTATION_DEGREES = {
    "right": 0,
    "up": 90,
    "left": 180,
    "down": 270,
}

POSITIONS_DEG = {
    "right": (6, 0),
    "left": (-6, 0),
    "up": (0, 6),
    "down": (0, -6),
}


DEFAULT_DIAGNOSTIC_CONFIG: dict[str, Any] = {
    "module": "diagnostic",
    "protocol_name": "Phase 1 Diagnostic Staircase",
    "stimulus": {
        "size_deg": 5.0,
        "spatial_frequencies_cpd": [1, 4, 8],
        "contrast_levels": [1.0, 0.5, 0.25, 0.12, 0.06, 0.03, 0.01],
        "flicker_frequency_hz": 8.0,
        "duration_s": 0.35,
        "eccentricity_deg": 6.0,
        "background_color": [0, 0, 0],
        "full_screen": True,
        "response_keys": ["left", "right", "up", "down", "escape"],
    },
    "staircase": {
        "rule": "2-down-1-up",
        "start_contrast_index": 1,
        "min_reversals": 6,
        "max_trials": 48,
    },
    "practice_trials": 4,
}


DEFAULT_THERAPY_CONFIG: dict[str, Any] = {
    "module": "therapy",
    "protocol_name": "Phase 1 Supervised Therapy",
    "stimulus": {
        "size_deg": 5.0,
        "spatial_frequencies_cpd": [1, 4, 8],
        "contrast_levels": [0.5, 0.25, 0.12],
        "flicker_frequency_hz": 6.0,
        "duration_s": 0.5,
        "eccentricity_deg": 5.0,
        "background_color": [0, 0, 0],
        "full_screen": True,
        "response_keys": ["left", "right", "up", "down", "space", "escape"],
    },
    "blocks": [
        {"name": "static-orientation", "trials": 12, "dynamic": False},
        {"name": "dynamic-flicker", "trials": 12, "dynamic": True},
        {"name": "near-threshold-adaptive", "trials": 16, "dynamic": True},
    ],
}


def _stimulus_base(config: dict[str, Any]) -> dict[str, Any]:
    stim = config["stimulus"]
    return {
        "size_deg": float(stim["size_deg"]),
        "flicker_frequency_hz": float(stim.get("flicker_frequency_hz", 0)),
        "duration_s": float(stim.get("duration_s", 0.35)),
        "eccentricity_deg": float(stim.get("eccentricity_deg", 0)),
    }


def make_practice_trials(config: dict[str, Any]) -> list[dict[str, Any]]:
    count = int(config.get("practice_trials", 0))
    if count <= 0:
        return []
    sf = config["stimulus"]["spatial_frequencies_cpd"][0]
    contrast = max(config["stimulus"]["contrast_levels"])
    directions = list(ORIENTATION_DEGREES)
    trials = []
    for i in range(count):
        direction = directions[i % len(directions)]
        trials.append(
            {
                "trial_index": i,
                "block_name": "practice",
                "expected_response": direction,
                "stimulus": {
                    **_stimulus_base(config),
                    "orientation_deg": ORIENTATION_DEGREES[direction],
                    "position_deg": POSITIONS_DEG[direction],
                    "spatial_frequency_cpd": sf,
                    "contrast": contrast,
                    "dynamic": True,
                    "direction": direction,
                },
            }
        )
    return trials


@dataclass
class StaircaseState:
    contrast_levels: list[float]
    index: int
    consecutive_correct: int = 0
    previous_direction: str | None = None
    reversals: list[float] = field(default_factory=list)
    direction_history: list[str] = field(default_factory=list)
    trials_done: int = 0

    @property
    def contrast(self) -> float:
        return self.contrast_levels[self.index]

    @property
    def at_floor(self) -> bool:
        return self.index >= len(self.contrast_levels) - 1

    def update(self, correct: bool) -> None:
        """Apply one 2-down-1-up step.

        ``contrast_levels`` must be sorted from easiest (high contrast) to
        hardest (low contrast). Two correct answers move one step harder (lower
        contrast); a single error moves one step easier (higher contrast).
        A reversal is recorded at the contrast level of the turnaround trial.
        """

        old_index = self.index
        if correct:
            self.consecutive_correct += 1
            if self.consecutive_correct >= 2:
                self.index = min(self.index + 1, len(self.contrast_levels) - 1)
                self.consecutive_correct = 0
        else:
            self.index = max(self.index - 1, 0)
            self.consecutive_correct = 0

        self.trials_done += 1
        if self.index != old_index:
            direction = "down" if self.index > old_index else "up"
            if self.previous_direction and direction != self.previous_direction:
                self.reversals.append(self.contrast_levels[old_index])
            self.previous_direction = direction
            self.direction_history.append(direction)


def compute_threshold(reversals: list[float], *, n_last: int = 6) -> float | None:
    """Estimate contrast threshold as the mean of the last ``n_last`` reversals.

    Returns ``None`` when there are not yet any reversals to average.
    """

    if not reversals:
        return None
    tail = reversals[-n_last:] if len(reversals) >= n_last else reversals
    return round(sum(tail) / len(tail), 4)


def build_staircases(config: dict[str, Any]) -> dict[float, StaircaseState]:
    """Create one independent staircase per spatial frequency.

    Contrast sensitivity is spatial-frequency specific, so each SF gets its own
    interleaved 2-down-1-up track rather than sharing a single contrast level.
    """

    stim = config["stimulus"]
    staircase = config.get("staircase", {})
    contrast_levels = sorted((float(c) for c in stim["contrast_levels"]), reverse=True)
    start_index = int(staircase.get("start_contrast_index", 1))
    start_index = max(0, min(start_index, len(contrast_levels) - 1))
    return {
        float(sf): StaircaseState(contrast_levels=list(contrast_levels), index=start_index)
        for sf in stim["spatial_frequencies_cpd"]
    }


def build_diagnostic_trial(
    config: dict[str, Any],
    *,
    trial_index: int,
    spatial_frequency_cpd: float,
    contrast: float,
    direction: str,
    staircase_index: int,
) -> dict[str, Any]:
    """Build a single diagnostic trial at a runtime-chosen contrast."""

    return {
        "trial_index": trial_index,
        "block_name": "diagnostic-staircase",
        "expected_response": direction,
        "spatial_frequency_cpd": spatial_frequency_cpd,
        "staircase_index": staircase_index,
        "stimulus": {
            **_stimulus_base(config),
            "orientation_deg": ORIENTATION_DEGREES[direction],
            "position_deg": POSITIONS_DEG[direction],
            "spatial_frequency_cpd": spatial_frequency_cpd,
            "contrast": contrast,
            "dynamic": True,
            "direction": direction,
        },
    }


def make_diagnostic_trials(config: dict[str, Any], *, seed: int | None = 10) -> list[dict[str, Any]]:
    """Static, non-adaptive preview of diagnostic trials (for GUI previews only).

    The real diagnostic run is adaptive; see ``build_staircases`` and the
    response-driven loop in ``stimulus_runner``. This helper keeps a
    deterministic fixed-length list for previews and does not update contrast.
    """

    rng = random.Random(seed)
    stim = config["stimulus"]
    staircase = config["staircase"]
    contrast_levels = [float(c) for c in stim["contrast_levels"]]
    state = StaircaseState(
        contrast_levels=contrast_levels,
        index=int(staircase["start_contrast_index"]),
    )
    spatial_frequencies = [float(v) for v in stim["spatial_frequencies_cpd"]]
    directions = list(ORIENTATION_DEGREES.keys())
    max_trials = int(staircase["max_trials"])
    trials = []
    for i in range(max_trials):
        direction = rng.choice(directions)
        sf = spatial_frequencies[i % len(spatial_frequencies)]
        trials.append(
            {
                "trial_index": i,
                "block_name": "diagnostic-staircase",
                "expected_response": direction,
                "staircase_index": state.index,
                "stimulus": {
                    **_stimulus_base(config),
                    "orientation_deg": ORIENTATION_DEGREES[direction],
                    "position_deg": POSITIONS_DEG[direction],
                    "spatial_frequency_cpd": sf,
                    "contrast": state.contrast,
                    "dynamic": True,
                    "direction": direction,
                },
            }
        )
    return trials


def make_therapy_trials(config: dict[str, Any], *, seed: int | None = 20) -> list[dict[str, Any]]:
    rng = random.Random(seed)
    stim = config["stimulus"]
    spatial_frequencies = [float(v) for v in stim["spatial_frequencies_cpd"]]
    contrasts = [float(v) for v in stim["contrast_levels"]]
    directions = list(ORIENTATION_DEGREES.keys())
    trials: list[dict[str, Any]] = []
    i = 0
    for block in config["blocks"]:
        pairs = itertools.cycle(itertools.product(spatial_frequencies, contrasts))
        for _ in range(int(block["trials"])):
            sf, contrast = next(pairs)
            direction = rng.choice(directions)
            trials.append(
                {
                    "trial_index": i,
                    "block_name": block["name"],
                    "expected_response": direction,
                    "stimulus": {
                        **_stimulus_base(config),
                        "orientation_deg": ORIENTATION_DEGREES[direction],
                        "position_deg": POSITIONS_DEG[direction],
                        "spatial_frequency_cpd": sf,
                        "contrast": contrast,
                        "dynamic": bool(block.get("dynamic", False)),
                        "direction": direction,
                    },
                }
            )
            i += 1
    return trials


def default_config(module: str) -> dict[str, Any]:
    if module == "diagnostic":
        return copy.deepcopy(DEFAULT_DIAGNOSTIC_CONFIG)
    if module == "therapy":
        return copy.deepcopy(DEFAULT_THERAPY_CONFIG)
    raise ValueError(f"Unknown module: {module}")
